"use server";

import { createHash, randomBytes } from "node:crypto";
import { hashPassword, verifyPassword } from "@/lib/password";
import { AuthError } from "next-auth";
import { after } from "next/server";
import { loginSchema, type LoginInput } from "@/lib/auth-schemas";
import { keepThisSession, signIn, signOut, unstable_update } from "@/lib/auth";
import { writeAudit, requestIp } from "@/lib/audit";
import { sendMail } from "@/lib/mailer";
import { PHONE_BLOCKED_MESSAGE } from "@/lib/phone-browser";
import { prisma } from "@/lib/prisma";
import { hitRateLimit } from "@/lib/rate-limit";
import { actionUser, Forbidden } from "@/lib/session";
import { changePasswordSchema, forgotPasswordSchema, resetPasswordSchema } from "@/lib/validations/auth";

export type FormResult = { ok: true; message?: string } | { ok: false; error: string };
/** Sign-in: "twoStep" asks the form to show the authenticator-code step. */
export type LoginResult = { ok: true } | { ok: false; error: string; twoStep?: true };

const LOGIN_ERRORS: Record<string, string> = {
  invalid: "Wrong email/phone or password.",
  locked: "Too many wrong tries. Wait 15 minutes and try again, or ask HR to unlock your sign-in.",
  rate_limited: "Too many sign-in attempts from this network. Wait a few minutes and try again.",
  use_app: PHONE_BLOCKED_MESSAGE,
  two_step: "Enter the 6-digit code from your authenticator app.",
  bad_code: "That code didn't work. Type the newest code from your authenticator app (they change every 30 seconds), or a recovery code.",
};

export async function login(values: LoginInput): Promise<LoginResult> {
  const parsed = loginSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  try {
    await signIn("credentials", { ...parsed.data, remember: String(parsed.data.remember), redirect: false });
    return { ok: true };
  } catch (err) {
    if (err instanceof AuthError) {
      const code = (err as AuthError & { code?: string }).code ?? "invalid";
      const twoStep = code === "two_step" || code === "bad_code";
      return { ok: false, error: LOGIN_ERRORS[code] ?? LOGIN_ERRORS.invalid!, ...(twoStep && { twoStep: true as const }) };
    }
    throw err;
  }
}

export async function logout() {
  await signOut({ redirectTo: "/login" });
}

export async function changePassword(values: unknown): Promise<FormResult> {
  try {
    const user = await actionUser();
    const parsed = changePasswordSchema.safeParse(values);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
    // A taken-over session can't keep guessing the current password (the app has the same limit).
    if (hitRateLimit(`pw-change:${user.id}`, 10, 15 * 60 * 1000)) return { ok: false, error: "Too many tries. Wait 15 minutes and try again." };
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await verifyPassword(parsed.data.currentPassword, row.passwordHash))) return { ok: false, error: "Current password is wrong." };

    // Signs out every other device (a stolen session stops working); this one carries over below.
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(parsed.data.newPassword), mustChangePassword: false, sessionVersion: { increment: 1 } },
      select: { sessionVersion: true },
    });
    await expireResetLinks(user.id);
    await writeAudit({ actorId: user.id, action: "PASSWORD_CHANGED", entity: "User", entityId: user.id, after: { signedOutOtherDevices: true } });
    // Refresh the session: keeps this device signed in and lifts the "must change password" gate.
    keepThisSession(user.id, updated.sessionVersion);
    await unstable_update({});
    return { ok: true, message: "Password changed. Your other devices were signed out." };
  } catch (err) {
    if (err instanceof Forbidden) return { ok: false, error: err.message };
    throw err;
  }
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** A new password makes every reset link still waiting in the mailbox useless. */
async function expireResetLinks(userId: number) {
  await prisma.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
}
const RESET_TTL_MS = 60 * 60 * 1000;

/** Always answers the same way so the form can't be used to discover which emails exist. */
export async function requestPasswordReset(values: unknown): Promise<FormResult> {
  const parsed = forgotPasswordSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Enter a valid email" };
  const done: FormResult = { ok: true, message: "If that email has an account, a reset link is on its way. It works for 1 hour." };

  const ip = (await requestIp()) ?? "local";
  if (hitRateLimit(`reset:${ip}`, 5, 15 * 60 * 1000)) return done;
  // Per address too, so nobody can flood one inbox by changing networks.
  if (hitRateLimit(`reset-email:${parsed.data.email.toLowerCase()}`, 3, 60 * 60 * 1000)) return done;

  // The work happens after the answer is sent, so a real account and an unknown email answer
  // equally fast, and a mail server error can't tell them apart either.
  const email = parsed.data.email;
  after(async () => {
    try {
      const user = await prisma.user.findUnique({ where: { email } });
      if (!user || !user.isActive) return;
      const token = randomBytes(32).toString("base64url");
      await prisma.passwordResetToken.create({
        data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) },
      });
      const link = new URL(`/reset-password?token=${token}`, process.env.APP_URL ?? "http://localhost:6001").toString();
      await sendMail({
        to: user.email!,
        subject: "Reset your Attendance password",
        text: `Someone asked to reset the password for this account.\n\nOpen this link within 1 hour to choose a new password:\n${link}\n\nIf it wasn't you, ignore this email.`,
      });
      await writeAudit({ actorId: user.id, action: "PASSWORD_RESET_REQUESTED", entity: "User", entityId: user.id });
    } catch (err) {
      console.error("password reset email failed", err);
    }
  });
  return done;
}

export async function resetPassword(values: unknown): Promise<FormResult> {
  const parsed = resetPasswordSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };

  const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(parsed.data.token) } });
  if (!row || row.usedAt || row.expiresAt < new Date()) return { ok: false, error: "This reset link has expired or was already used. Ask for a new one." };

  const passwordHash = await hashPassword(parsed.data.newPassword);
  const used = await prisma.$transaction(async (tx) => {
    // Once only: two clicks at the same moment can't both use the link.
    const claimed = await tx.passwordResetToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (!claimed.count) return false;
    // Any other link still in the mailbox stops working too.
    await tx.passwordResetToken.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: new Date() } });
    await tx.user.update({
      where: { id: row.userId },
      // New sessionVersion: everyone signed in with the old password is signed out.
      data: { passwordHash, mustChangePassword: false, failedLoginCount: 0, lockedUntil: null, sessionVersion: { increment: 1 } },
    });
    return true;
  });
  if (!used) return { ok: false, error: "This reset link has expired or was already used. Ask for a new one." };
  await writeAudit({ actorId: row.userId, action: "PASSWORD_RESET", entity: "User", entityId: row.userId });
  return { ok: true, message: "Password updated and signed out on every device. Sign in with your new password." };
}
