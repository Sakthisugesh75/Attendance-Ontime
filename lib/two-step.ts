import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { base32Decode, hashRecoveryCode, looksLikeRecoveryCode, verifyTotp } from "@/lib/totp";

/**
 * Two-step sign-in on the server: the authenticator secret is stored encrypted (AES-256-GCM, key
 * derived from AUTH_SECRET), each app code works once, and recovery codes are used up.
 *
 * If AUTH_SECRET ever changes, stored secrets can't be read any more: those people sign in with a
 * recovery code, or a Super Admin turns two-step off for them (Access → ⋯ → Turn off two-step).
 */

const VERSION = "v1";

let key: Buffer | null = null;
function secretKey(): Buffer {
  if (key) return key;
  const secret = process.env.AUTH_SECRET ?? "";
  if (secret.length < 16) throw new Error("AUTH_SECRET is missing or too short for two-step sign-in.");
  // A separate key for this one job, so it never equals the session or mobile token keys.
  key = Buffer.from(hkdfSync("sha256", secret, "attendance-desk", "two-step-secret v1", 32));
  return key;
}

/** Encrypts a base32 setup key for the database: "v1.<iv|tag|ciphertext, base64url>". */
export function sealSecret(base32: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secretKey(), iv);
  const body = Buffer.concat([cipher.update(base32, "utf8"), cipher.final()]);
  return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
}

/** The base32 setup key back, or null if it was tampered with or sealed under another AUTH_SECRET. */
export function openSecret(sealed: string | null): string | null {
  if (!sealed?.startsWith(`${VERSION}.`)) return null;
  try {
    const raw = Buffer.from(sealed.slice(VERSION.length + 1), "base64url");
    const decipher = createDecipheriv("aes-256-gcm", secretKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export type TwoStepUser = {
  id: number;
  twoStepSecret: string | null;
  twoStepEnabledAt: Date | null;
  twoStepLastStep: number | null;
  twoStepRecovery: unknown;
  updatedAt: Date;
};

const recoveryHashes = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

/** How many unused recovery codes someone has left. */
export const recoveryLeft = (value: unknown) => recoveryHashes(value).length;

export type SecondStepResult = { ok: true; via: "app" | "recovery"; recoveryLeft: number } | { ok: false };

/**
 * Checks a 6-digit app code or a recovery code for someone with two-step on, and records it so it
 * can't be used again (two requests racing with the same code: only one wins).
 */
export async function spendSecondStep(user: TwoStepUser, typed: string, now = new Date()): Promise<SecondStepResult> {
  if (!user.twoStepEnabledAt) return { ok: false };

  if (looksLikeRecoveryCode(typed)) {
    const hashes = recoveryHashes(user.twoStepRecovery);
    const hash = hashRecoveryCode(typed);
    if (!hashes.includes(hash)) return { ok: false };
    const left = hashes.filter((h) => h !== hash);
    // Only if the row hasn't changed since it was read: a code can't be spent twice at once.
    const claimed = await prisma.user.updateMany({ where: { id: user.id, updatedAt: user.updatedAt }, data: { twoStepRecovery: left } });
    return claimed.count ? { ok: true, via: "recovery", recoveryLeft: left.length } : { ok: false };
  }

  const secret = base32Decode(openSecret(user.twoStepSecret) ?? "");
  if (!secret) return { ok: false };
  const step = verifyTotp(secret, typed, now.getTime(), user.twoStepLastStep);
  if (step === null) return { ok: false };
  const claimed = await prisma.user.updateMany({
    where: { id: user.id, OR: [{ twoStepLastStep: null }, { twoStepLastStep: { lt: step } }] },
    data: { twoStepLastStep: step },
  });
  return claimed.count ? { ok: true, via: "app", recoveryLeft: recoveryLeft(user.twoStepRecovery) } : { ok: false };
}

/**
 * The sign-in failed after the recovery code was accepted (phone refused, phone browser blocked):
 * the code is given back, so it isn't lost on a sign-in that never happened.
 */
export async function refundRecoveryCode(userId: number, typed: string) {
  const row = await prisma.user.findUnique({ where: { id: userId }, select: { twoStepEnabledAt: true, twoStepRecovery: true } });
  if (!row?.twoStepEnabledAt) return;
  const hashes = recoveryHashes(row.twoStepRecovery);
  const hash = hashRecoveryCode(typed);
  if (!hashes.includes(hash)) await prisma.user.update({ where: { id: userId }, data: { twoStepRecovery: [...hashes, hash] } });
}

/** After a sign-in with a recovery code went all the way through: tell the person how many are left. */
export async function noticeRecoveryUse(userId: number, left: number) {
  await prisma.notification.create({
    data: {
      userId,
      title: "You signed in with a recovery code",
      body: left ? `Each code works once: ${left} left. If your phone is lost, set up two-step sign-in again on your new phone.` : "That was your last recovery code. Make new ones now in Sign-in security.",
      link: "/security",
    },
  });
}

/** Clears everything two-step for an account (turned off by the person or by an admin). */
export const TWO_STEP_OFF = { twoStepSecret: null, twoStepEnabledAt: null, twoStepLastStep: null, twoStepRecovery: Prisma.DbNull };
