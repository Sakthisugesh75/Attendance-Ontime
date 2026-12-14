import "server-only";
import { DUMMY_HASH, hashPassword, needsRehash, verifyPassword } from "@/lib/password";
import type { AccessRole, Employee, User } from "@prisma/client";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { clearRateLimits, hitRateLimit, isRateLimited } from "@/lib/rate-limit";
import { spendSecondStep } from "@/lib/two-step";

/**
 * Checking a sign-in, shared by the website (Auth.js) and the mobile app's API, so both follow the
 * same rules, and every attempt is in the activity log.
 *
 * Wrong passwords block that sign-in name **from that network** (5 in 15 minutes), not the
 * account: someone guessing elsewhere can't lock the real person out of their office or phone.
 * The answers never tell whether an account exists: an unknown name is blocked the same way.
 * Only when the wrong passwords come from several networks (20 in 15 minutes) does the account
 * itself lock for 15 minutes. While locked, every password gets the same "locked" answer and none
 * is checked, so the lock can't be used to test guesses.
 *
 * Two-step sign-in: after the right password, someone with it on must also give a 6-digit app code
 * or a recovery code. Without one the answer is "two_step" (nothing is recorded as a sign-in);
 * a wrong code counts exactly like a wrong password towards every limit above.
 */
const PAIR_MAX = 5;
const ACCOUNT_MAX = 20;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
/** Failed sign-ins allowed per network address per window, across all names. */
const FAILED_PER_IP = 30;

export type SignInUser = User & { employee: Employee | null; accessRole: AccessRole | null };
export type CredentialCheck =
  | { ok: true; user: SignInUser; twoStep: { via: "app" | "recovery"; recoveryLeft: number } | null }
  | { ok: false; code: "invalid" | "locked" | "rate_limited" | "two_step" | "bad_code" };

/** Email (case-insensitive), a 10-digit Indian mobile (optional +91 / spaces), or a username. */
export function identifierWhere(identifier: string) {
  if (identifier.includes("@")) return { email: identifier.toLowerCase() };
  // Only digits, spaces, + and -: a phone number. Anything else is a username.
  if (/^[\d\s+-]+$/.test(identifier)) return { phone: identifier.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "") };
  return { username: identifier.toLowerCase() };
}

/**
 * The network a sign-in comes from, for the limits. An IPv6 home or phone connection owns a whole
 * /64 (billions of addresses), so IPv6 counts by its first four groups.
 */
export function networkOf(ip: string | null): string {
  if (!ip) return "local";
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

const pairPrefix = (where: ReturnType<typeof identifierWhere>) => `login-pair:${JSON.stringify(where)}:`;
const accountKey = (userId: number) => `login-account:${userId}`;

/**
 * Checks a password. On success the failed attempts are cleared and LOGIN is audited
 * (`via` says where: the website or the app). Never says whether an account exists.
 */
export async function checkCredentials(identifier: string, password: string, ip: string | null, via: "web" | "app" = "web", secondStep?: string): Promise<CredentialCheck> {
  const net = networkOf(ip);
  const ipKey = `login-failed:${net}`;
  // Only failed attempts count, so a whole office signing in from one IP is never blocked.
  if (isRateLimited(ipKey, FAILED_PER_IP, WINDOW_MS)) return { ok: false, code: "rate_limited" };

  const where = identifierWhere(identifier);
  const pairKey = `${pairPrefix(where)}${net}`;
  const user = await prisma.user.findFirst({ where, include: { employee: true, accessRole: true } });
  const now = new Date();
  const appNote = via === "app" ? { via: "mobile app" } : {};
  const audit = (reason: string, extra: Record<string, unknown> = {}) =>
    writeAudit({
      actorId: user?.id ?? null,
      action: "LOGIN_FAILED",
      entity: "User",
      entityId: user?.id ?? null,
      after: { ...(user ? {} : { identifier: identifier.slice(0, 100) }), reason, ...extra, ...appNote },
      ip,
    });

  // This network already got this name wrong 5 times: the same answer whether the account exists or not.
  if (isRateLimited(pairKey, PAIR_MAX, WINDOW_MS)) {
    await verifyPassword(password, DUMMY_HASH);
    await audit("too many wrong passwords from this network");
    return { ok: false, code: "locked" };
  }

  /** A wrong answer: counted per network (and per name from this network). */
  const wrong = () => {
    hitRateLimit(ipKey, FAILED_PER_IP, WINDOW_MS);
    hitRateLimit(pairKey, PAIR_MAX, WINDOW_MS);
    return { ok: false as const, code: isRateLimited(pairKey, PAIR_MAX, WINDOW_MS) ? ("locked" as const) : ("invalid" as const) };
  };

  if (!user || !user.isActive) {
    // Compare anyway so response time doesn't reveal whether the account exists.
    await verifyPassword(password, DUMMY_HASH);
    await audit(user ? "sign-in disabled" : "no such account");
    return wrong();
  }

  // Locked: the same answer for every password, and nothing is counted or checked.
  if (user.lockedUntil && user.lockedUntil > now) {
    await verifyPassword(password, DUMMY_HASH);
    hitRateLimit(ipKey, FAILED_PER_IP, WINDOW_MS);
    await audit("account locked");
    return { ok: false, code: "locked" };
  }

  /** A wrong password or code for a real account: also counts towards locking the account itself. */
  const wrongSecret = async (reason: string) => {
    // The account's own failure count lives in the database (an atomic increment), so the lock
    // threshold is shared across every worker process. Counting it in memory would give each of N
    // processes its own budget, so a multi-process deploy would allow N times as many guesses before
    // the account locked. A successful sign-in, an unlock or a password change resets it to 0.
    const { failedLoginCount: failed } = await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    const lock = failed >= ACCOUNT_MAX;
    if (lock) {
      await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: new Date(now.getTime() + LOCK_MS) } });
      await writeAudit({ actorId: user.id, action: "LOCKED", entity: "User", entityId: user.id, after: { reason: `${reason}s from several networks` }, ip });
    } else {
      await audit(reason, { attempt: failed });
    }
    return wrong();
  };

  if (!(await verifyPassword(password, user.passwordHash))) return wrongSecret("wrong password");

  // Two-step sign-in: the right password alone isn't enough.
  let twoStep: { via: "app" | "recovery"; recoveryLeft: number } | null = null;
  if (user.twoStepEnabledAt) {
    if (!secondStep?.trim()) return { ok: false, code: "two_step" };
    const second = await spendSecondStep(user, secondStep, now);
    if (!second.ok) {
      const result = await wrongSecret("wrong two-step code");
      return result.code === "locked" ? result : { ok: false, code: "bad_code" };
    }
    twoStep = { via: second.via, recoveryLeft: second.recoveryLeft };
  }

  clearRateLimits(pairKey);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: now,
      lastSeenAt: now,
      // Hashes from before the cost went up are redone now, while the password is at hand.
      ...(needsRehash(user.passwordHash) && { passwordHash: await hashPassword(password) }),
    },
  });
  const twoStepNote = twoStep ? { twoStep: twoStep.via === "app" ? "authenticator code" : "recovery code", ...(twoStep.via === "recovery" && { recoveryCodesLeft: twoStep.recoveryLeft }) } : {};
  const after = { ...appNote, ...twoStepNote };
  await writeAudit({ actorId: user.id, action: "LOGIN", entity: "User", entityId: user.id, ...(Object.keys(after).length ? { after } : {}), ip });
  return { ok: true, user, twoStep };
}

/** HR "Unlock": clears the account lock's in-memory counters and every per-network block of its names. */
export function clearLoginBlocks(user: { id: number; email: string | null; phone: string | null; username: string | null }) {
  clearRateLimits(accountKey(user.id));
  if (user.email) clearRateLimits(pairPrefix({ email: user.email.toLowerCase() }));
  if (user.phone) clearRateLimits(pairPrefix({ phone: user.phone }));
  if (user.username) clearRateLimits(pairPrefix({ username: user.username.toLowerCase() }));
}
