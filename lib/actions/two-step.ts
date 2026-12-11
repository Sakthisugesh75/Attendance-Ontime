"use server";

import { z } from "zod";
import { canUseTwoStep } from "@/lib/access/permissions";
import { writeAudit } from "@/lib/audit";
import { verifyPassword } from "@/lib/password";
import { prisma } from "@/lib/prisma";
import { hitRateLimit } from "@/lib/rate-limit";
import { actionUser, Forbidden } from "@/lib/session";
import { base32Decode, base32Encode, formatSetupKey, hashRecoveryCode, newRecoveryCodes, newTotpSecret, otpauthUri, verifyTotp } from "@/lib/totp";
import { openSecret, sealSecret, TWO_STEP_OFF, spendSecondStep } from "@/lib/two-step";

/**
 * Two-step sign-in, turned on and off by each admin for their own account (Sign-in security page).
 * Nobody can turn it on for someone else; an admin with access.manage can only turn it off for
 * someone who lost their phone (lib/actions/access.ts resetUserTwoStep).
 */

export type TwoStepSetup = { ok: true; key: string; uri: string } | { ok: false; error: string };
export type TwoStepCodes = { ok: true; codes: string[]; message: string } | { ok: false; error: string };
export type TwoStepResult = { ok: true; message: string } | { ok: false; error: string };

const ISSUER = "Attendance Desk";
const TOO_MANY = "Too many tries. Wait 15 minutes and try again.";
const codeField = z.string({ error: "Enter the code" }).trim().min(1, "Enter the code").max(20, "That code is too long");
const confirmSchema = z.object({ code: codeField });
const offSchema = z.object({ password: z.string({ error: "Enter your password" }).min(1, "Enter your password").max(200), code: codeField });

const failed = (err: unknown) => {
  if (err instanceof Forbidden) return { ok: false as const, error: err.message };
  throw err;
};
/** A taken-over session can't keep guessing codes or the password. */
const limited = (userId: number) => hitRateLimit(`two-step:${userId}`, 10, 15 * 60 * 1000);
const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? "Check the form";

/** Step 1: a new secret for the authenticator app. Nothing changes at sign-in until it's confirmed. */
export async function startTwoStepSetup(): Promise<TwoStepSetup> {
  try {
    const user = await actionUser();
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { email: true, username: true, phone: true, twoStepEnabledAt: true } });
    if (row.twoStepEnabledAt) return { ok: false, error: "Two-step sign-in is already on." };
    if (!canUseTwoStep(user)) return { ok: false, error: "Two-step sign-in is for admin accounts." };
    if (limited(user.id)) return { ok: false, error: TOO_MANY };

    const secret = base32Encode(newTotpSecret());
    await prisma.user.update({ where: { id: user.id }, data: { ...TWO_STEP_OFF, twoStepSecret: sealSecret(secret) } });
    const account = row.email ?? row.username ?? row.phone ?? user.name;
    return { ok: true, key: formatSetupKey(secret), uri: otpauthUri(secret, account, ISSUER) };
  } catch (err) {
    return failed(err);
  }
}

/** Step 2: the first code from the app proves it's set up; two-step goes on and the recovery codes are shown once. */
export async function confirmTwoStepSetup(values: unknown): Promise<TwoStepCodes> {
  try {
    const user = await actionUser();
    const parsed = confirmSchema.safeParse(values);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
    if (limited(user.id)) return { ok: false, error: TOO_MANY };

    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { twoStepSecret: true, twoStepEnabledAt: true } });
    if (row.twoStepEnabledAt) return { ok: false, error: "Two-step sign-in is already on." };
    const secret = base32Decode(openSecret(row.twoStepSecret) ?? "");
    if (!secret) return { ok: false, error: "Start the setup again." };
    const step = verifyTotp(secret, parsed.data.code, Date.now());
    if (step === null) return { ok: false, error: "That code didn't work. Check the phone's time is set automatically, then type the newest code." };

    const codes = newRecoveryCodes();
    const turnedOn = await prisma.user.updateMany({
      where: { id: user.id, twoStepEnabledAt: null, twoStepSecret: row.twoStepSecret },
      data: { twoStepEnabledAt: new Date(), twoStepLastStep: step, twoStepRecovery: codes.map(hashRecoveryCode) },
    });
    if (!turnedOn.count) return { ok: false, error: "Start the setup again." };
    await writeAudit({ actorId: user.id, action: "TWO_STEP_ON", entity: "User", entityId: user.id, after: { recoveryCodes: codes.length } });
    return { ok: true, codes, message: "Two-step sign-in is on. Next time you sign in, you'll also need a code from the app." };
  } catch (err) {
    return failed(err);
  }
}

/** Turning it off needs the password and a code (or a recovery code), so an open laptop isn't enough. */
export async function turnOffTwoStep(values: unknown): Promise<TwoStepResult> {
  try {
    const user = await actionUser();
    const parsed = offSchema.safeParse(values);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
    if (limited(user.id)) return { ok: false, error: TOO_MANY };

    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!row.twoStepEnabledAt) return { ok: false, error: "Two-step sign-in is already off." };
    if (!(await verifyPassword(parsed.data.password, row.passwordHash))) return { ok: false, error: "Your password is wrong." };
    const second = await spendSecondStep(row, parsed.data.code);
    if (!second.ok) return { ok: false, error: "That code didn't work. Type the newest code from your authenticator app, or a recovery code." };

    await prisma.user.update({ where: { id: user.id }, data: TWO_STEP_OFF });
    await writeAudit({ actorId: user.id, action: "TWO_STEP_OFF", entity: "User", entityId: user.id, after: { confirmedWith: second.via === "app" ? "authenticator code" : "recovery code" } });
    return { ok: true, message: "Two-step sign-in is off. Your password alone signs you in again." };
  } catch (err) {
    return failed(err);
  }
}

/** New recovery codes (the old ones stop working), after a code from the app. */
export async function makeNewRecoveryCodes(values: unknown): Promise<TwoStepCodes> {
  try {
    const user = await actionUser();
    const parsed = confirmSchema.safeParse(values);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
    if (limited(user.id)) return { ok: false, error: TOO_MANY };

    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!row.twoStepEnabledAt) return { ok: false, error: "Turn on two-step sign-in first." };
    const second = await spendSecondStep(row, parsed.data.code);
    if (!second.ok) return { ok: false, error: "That code didn't work. Type the newest code from your authenticator app, or a recovery code." };

    const codes = newRecoveryCodes();
    await prisma.user.update({ where: { id: user.id }, data: { twoStepRecovery: codes.map(hashRecoveryCode) } });
    await writeAudit({ actorId: user.id, action: "TWO_STEP_RECOVERY_CODES", entity: "User", entityId: user.id, after: { recoveryCodes: codes.length } });
    return { ok: true, codes, message: "New recovery codes are ready. The old ones no longer work." };
  } catch (err) {
    return failed(err);
  }
}
