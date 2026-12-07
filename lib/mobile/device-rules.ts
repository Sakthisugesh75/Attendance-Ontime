/**
 * Mobile device rules (no database; unit-tested).
 *
 * One phone per employee: someone with an employee record (they punch) can have one active phone.
 * Signing in on another phone is refused until HR taps "Reset phone" on their record, so a
 * colleague who knows the password still can't punch for them from their own phone.
 * Accounts without an employee record (an admin who never punches) may use several phones.
 */

/** A refresh token seen again this soon after it was swapped, signed by the phone, is a retry (the reply was lost). */
export const REUSE_GRACE_MS = 60_000;

export type SignInDecision =
  /** No active phone yet (or none needed): register this one */
  | { kind: "new" }
  /** The same phone signing in again: refresh its tokens */
  | { kind: "same"; deviceId: number }
  /** Another phone is registered: refuse */
  | { kind: "blocked"; deviceName: string };

export function signInDecision(active: { id: number; installId: string; name: string }[], installId: string, hasEmployee: boolean): SignInDecision {
  const same = active.find((d) => d.installId === installId);
  if (same) return { kind: "same", deviceId: same.id };
  if (hasEmployee && active.length) return { kind: "blocked", deviceName: active[0]!.name };
  return { kind: "new" };
}

export type RefreshDecision =
  | { kind: "ok" }
  /** The old token within the grace period, from this phone (its key signed it): swap again */
  | { kind: "retry" }
  /** Unknown, expired, revoked, signed in before phone keys, or the account changed: sign in again */
  | { kind: "signed-out"; reason: "unknown" | "expired" | "revoked" | "no-key" | "account-changed" | "account-off" }
  /** The phone's clock is too far off to trust its signature: say so, keep the sign-in */
  | { kind: "clock" }
  /** A real token without the phone's signature, or from another install: someone copied it. Sign the phone out. */
  | { kind: "stolen" };

/** The phone's signature on this refresh (lib/mobile/device-key.ts checkSignedRequest). */
export type KeyCheck = "ok" | "no-key" | "missing" | "clock" | "bad-signature" | "replayed";

export function refreshDecision(input: {
  matched: "current" | "previous" | null;
  revoked: boolean;
  keyCheck: KeyCheck;
  installMatches: boolean;
  expiresAt: Date;
  rotatedAt: Date | null;
  deviceSessionVersion: number;
  userSessionVersion: number;
  userActive: boolean;
  now: Date;
}): RefreshDecision {
  if (!input.matched) return { kind: "signed-out", reason: "unknown" };
  if (input.revoked) return { kind: "signed-out", reason: "revoked" };
  if (input.keyCheck === "no-key") return { kind: "signed-out", reason: "no-key" };
  if (input.keyCheck === "clock") return { kind: "clock" };
  // Theft first: a token that works but comes without this phone's key, or from another install.
  if (input.keyCheck !== "ok" || !input.installMatches) return { kind: "stolen" };
  if (input.matched === "previous") {
    const recent = !!input.rotatedAt && input.now.getTime() - input.rotatedAt.getTime() <= REUSE_GRACE_MS;
    // Later than that it is still this phone (its key signed it), just out of step: sign in again.
    if (!recent) return { kind: "signed-out", reason: "unknown" };
  }
  if (input.expiresAt <= input.now) return { kind: "signed-out", reason: "expired" };
  if (!input.userActive) return { kind: "signed-out", reason: "account-off" };
  if (input.deviceSessionVersion !== input.userSessionVersion) return { kind: "signed-out", reason: "account-changed" };
  return input.matched === "previous" ? { kind: "retry" } : { kind: "ok" };
}

/** "Pixel 7 · Android 15", trimmed to the column size; never empty. */
export function deviceLabel(model: string | null | undefined, os: string | null | undefined): string {
  const parts = [model?.trim(), os?.trim()].filter(Boolean) as string[];
  return (parts.join(" · ") || "Phone").slice(0, 100);
}
