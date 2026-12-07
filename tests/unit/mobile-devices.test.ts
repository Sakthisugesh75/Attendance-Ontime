import { describe, expect, it } from "vitest";
import { deviceLabel, refreshDecision, REUSE_GRACE_MS, signInDecision } from "@/lib/mobile/device-rules";

describe("signing in on a phone", () => {
  const phone = { id: 4, installId: "install-a", name: "Pixel 7 · Android 15" };

  it("registers the first phone", () => {
    expect(signInDecision([], "install-a", true)).toEqual({ kind: "new" });
  });

  it("lets the same phone sign in again", () => {
    expect(signInDecision([phone], "install-a", true)).toEqual({ kind: "same", deviceId: 4 });
  });

  it("refuses a second phone for an employee", () => {
    expect(signInDecision([phone], "install-b", true)).toEqual({ kind: "blocked", deviceName: "Pixel 7 · Android 15" });
  });

  it("lets an account without an employee record use several phones", () => {
    expect(signInDecision([phone], "install-b", false)).toEqual({ kind: "new" });
  });
});

describe("refreshing a phone's sign-in", () => {
  const now = new Date("2026-12-04T05:00:00Z");
  const base = {
    matched: "current" as const,
    revoked: false,
    keyCheck: "ok" as const,
    installMatches: true,
    expiresAt: new Date("2027-01-01T00:00:00Z"),
    rotatedAt: null,
    deviceSessionVersion: 2,
    userSessionVersion: 2,
    userActive: true,
    now,
  };

  it("swaps a valid token", () => {
    expect(refreshDecision(base)).toEqual({ kind: "ok" });
  });

  it("treats the old token right after a swap as a retry", () => {
    expect(refreshDecision({ ...base, matched: "previous", rotatedAt: new Date(now.getTime() - 5_000) })).toEqual({ kind: "retry" });
  });

  it("asks this phone to sign in again when its old token comes later (its key proves it is the phone)", () => {
    expect(refreshDecision({ ...base, matched: "previous", rotatedAt: new Date(now.getTime() - REUSE_GRACE_MS - 1) })).toEqual({ kind: "signed-out", reason: "unknown" });
  });

  it("treats a working token without the phone's signature as stolen, even within the grace period", () => {
    for (const keyCheck of ["missing", "bad-signature", "replayed"] as const) {
      expect(refreshDecision({ ...base, keyCheck })).toEqual({ kind: "stolen" });
      expect(refreshDecision({ ...base, keyCheck, matched: "previous", rotatedAt: new Date(now.getTime() - 5_000) })).toEqual({ kind: "stolen" });
    }
  });

  it("checks for theft before the install id", () => {
    expect(refreshDecision({ ...base, keyCheck: "bad-signature", installMatches: false })).toEqual({ kind: "stolen" });
    expect(refreshDecision({ ...base, installMatches: false })).toEqual({ kind: "stolen" });
  });

  it("keeps the sign-in when only the phone's clock is wrong", () => {
    expect(refreshDecision({ ...base, keyCheck: "clock" })).toEqual({ kind: "clock" });
  });

  it("signs out on a password change, a turned-off account, expiry, revocation or a sign-in from before phone keys", () => {
    expect(refreshDecision({ ...base, userSessionVersion: 3 })).toMatchObject({ kind: "signed-out", reason: "account-changed" });
    expect(refreshDecision({ ...base, userActive: false })).toMatchObject({ reason: "account-off" });
    expect(refreshDecision({ ...base, expiresAt: now })).toMatchObject({ reason: "expired" });
    expect(refreshDecision({ ...base, revoked: true })).toMatchObject({ reason: "revoked" });
    expect(refreshDecision({ ...base, keyCheck: "no-key" })).toMatchObject({ reason: "no-key" });
    expect(refreshDecision({ ...base, matched: null })).toMatchObject({ reason: "unknown" });
  });

  it("labels phones", () => {
    expect(deviceLabel("Pixel 7", "Android 15")).toBe("Pixel 7 · Android 15");
    expect(deviceLabel("", null)).toBe("Phone");
  });
});
