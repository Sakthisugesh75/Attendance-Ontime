import { beforeEach, describe, expect, it, vi } from "vitest";

const updateMany = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { updateMany: (...a: unknown[]) => updateMany(...a) } } }));
process.env.AUTH_SECRET ??= "a-test-secret-that-is-long-enough-for-hkdf";

import { canUseTwoStep } from "@/lib/access/permissions";
import {
  base32Decode,
  base32Encode,
  formatSetupKey,
  hashRecoveryCode,
  looksLikeRecoveryCode,
  newRecoveryCodes,
  newTotpSecret,
  otpauthUri,
  RECOVERY_CODE_COUNT,
  stepAt,
  totpCode,
  verifyTotp,
} from "@/lib/totp";
import { openSecret, recoveryLeft, sealSecret, spendSecondStep, type TwoStepUser } from "@/lib/two-step";

// RFC 6238 appendix B, SHA-1 secret
const RFC_SECRET = Buffer.from("12345678901234567890", "ascii");

describe("TOTP (RFC 6238)", () => {
  it("matches the RFC test vectors", () => {
    expect(totpCode(RFC_SECRET, stepAt(59_000), 8)).toBe("94287082");
    expect(totpCode(RFC_SECRET, stepAt(1_111_111_109_000), 8)).toBe("07081804");
    expect(totpCode(RFC_SECRET, stepAt(2_000_000_000_000), 8)).toBe("69279037");
    expect(totpCode(RFC_SECRET, stepAt(59_000))).toBe("287082");
  });

  it("accepts the code one step either side for clock drift, and nothing further", () => {
    const now = 1_765_000_000_000;
    const step = stepAt(now);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 2), now)).toBeNull();
  });

  it("refuses a code already used (or older) and anything that isn't 6 digits", () => {
    const now = 1_765_000_000_000;
    const step = stepAt(now);
    const code = totpCode(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, code, now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now, step - 1)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), now, step)).toBe(step + 1);
    // Spaces are fine: some apps show "287 082".
    expect(verifyTotp(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, `${code}x`, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code.slice(0, 5), now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "", now)).toBeNull();
  });
});

describe("setup key", () => {
  it("round-trips base32 and rejects bad characters", () => {
    const secret = newTotpSecret();
    expect(secret).toHaveLength(20);
    const text = base32Encode(secret);
    expect(text).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(text)?.equals(secret)).toBe(true);
    expect(base32Decode(formatSetupKey(text).toLowerCase())?.equals(secret)).toBe(true);
    expect(base32Decode("ABC1")).toBeNull();
  });

  it("builds an otpauth link the authenticator apps read", () => {
    const uri = otpauthUri("JBSWY3DPEHPK3PXP", "admin@example.com", "Attendance Desk");
    expect(uri.startsWith("otpauth://totp/Attendance%20Desk:admin%40example.com?")).toBe(true);
    const q = new URL(uri).searchParams;
    expect(q.get("secret")).toBe("JBSWY3DPEHPK3PXP");
    expect(q.get("issuer")).toBe("Attendance Desk");
    expect(q.get("digits")).toBe("6");
    expect(q.get("period")).toBe("30");
  });
});

describe("recovery codes", () => {
  it("makes unique, readable codes that never look like an app code", () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) {
      expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
      expect(looksLikeRecoveryCode(c)).toBe(true);
    }
    expect(looksLikeRecoveryCode("123456")).toBe(false);
    expect(looksLikeRecoveryCode("12345678")).toBe(false);
  });

  it("matches however it is typed", () => {
    expect(hashRecoveryCode("ABCD-2345")).toBe(hashRecoveryCode("abcd2345"));
    expect(hashRecoveryCode(" abcd 2345 ")).toBe(hashRecoveryCode("abcd-2345"));
    expect(hashRecoveryCode("abcd-2345")).not.toBe(hashRecoveryCode("abcd-2346"));
  });
});

describe("who can use it", () => {
  it("is for Super Admins and roles with at least one permission", () => {
    expect(canUseTwoStep({ isSuperAdmin: true, permissions: [] })).toBe(true);
    expect(canUseTwoStep({ isSuperAdmin: false, permissions: ["attendance.view"] as never })).toBe(true);
    expect(canUseTwoStep({ isSuperAdmin: false, permissions: [] })).toBe(false);
  });
});

describe("stored secret", () => {
  it("round-trips and is different every time", () => {
    const a = sealSecret("JBSWY3DPEHPK3PXP");
    const b = sealSecret("JBSWY3DPEHPK3PXP");
    expect(a).not.toBe(b);
    expect(a.startsWith("v1.")).toBe(true);
    expect(a).not.toContain("JBSWY3DPEHPK3PXP");
    expect(openSecret(a)).toBe("JBSWY3DPEHPK3PXP");
  });

  it("refuses a changed or broken value", () => {
    const sealed = sealSecret("JBSWY3DPEHPK3PXP");
    const raw = Buffer.from(sealed.slice(3), "base64url");
    raw[raw.length - 1] ^= 1;
    expect(openSecret(`v1.${raw.toString("base64url")}`)).toBeNull();
    expect(openSecret("v2.abc")).toBeNull();
    expect(openSecret("")).toBeNull();
    expect(openSecret(null)).toBeNull();
  });
});

describe("spending the second step", () => {
  const secret = base32Encode(RFC_SECRET);
  const now = new Date(1_765_000_000_000);
  const codes = ["abcd-2345", "efgh-6789"];
  const user = (over: Partial<TwoStepUser> = {}): TwoStepUser => ({
    id: 5,
    twoStepSecret: sealSecret(secret),
    twoStepEnabledAt: new Date(0),
    twoStepLastStep: null,
    twoStepRecovery: codes.map(hashRecoveryCode),
    updatedAt: new Date(1),
    ...over,
  });
  beforeEach(() => updateMany.mockReset().mockResolvedValue({ count: 1 }));

  it("accepts the app code and records its step", async () => {
    const r = await spendSecondStep(user(), totpCode(RFC_SECRET, stepAt(now.getTime())), now);
    expect(r).toEqual({ ok: true, via: "app", recoveryLeft: 2 });
    expect(updateMany.mock.calls[0][0].data).toEqual({ twoStepLastStep: stepAt(now.getTime()) });
  });

  it("refuses the same app code twice (database said someone else used it)", async () => {
    updateMany.mockResolvedValue({ count: 0 });
    expect(await spendSecondStep(user(), totpCode(RFC_SECRET, stepAt(now.getTime())), now)).toEqual({ ok: false });
    expect(await spendSecondStep(user({ twoStepLastStep: stepAt(now.getTime()) }), totpCode(RFC_SECRET, stepAt(now.getTime())), now)).toEqual({ ok: false });
  });

  it("uses up a recovery code", async () => {
    const r = await spendSecondStep(user(), "ABCD 2345", now);
    expect(r).toEqual({ ok: true, via: "recovery", recoveryLeft: 1 });
    expect(updateMany.mock.calls[0][0]).toEqual({ where: { id: 5, updatedAt: new Date(1) }, data: { twoStepRecovery: [hashRecoveryCode("efgh-6789")] } });
    expect(await spendSecondStep(user({ twoStepRecovery: [hashRecoveryCode("efgh-6789")] }), "abcd-2345", now)).toEqual({ ok: false });
  });

  it("refuses everything when it's off, and wrong codes", async () => {
    expect(await spendSecondStep(user({ twoStepEnabledAt: null }), totpCode(RFC_SECRET, stepAt(now.getTime())), now)).toEqual({ ok: false });
    expect(await spendSecondStep(user(), "000000", now)).toEqual({ ok: false });
    expect(await spendSecondStep(user(), "zzzz-zzzz", now)).toEqual({ ok: false });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("counts what's left", () => {
    expect(recoveryLeft(["a", "b"])).toBe(2);
    expect(recoveryLeft(null)).toBe(0);
    expect(recoveryLeft({})).toBe(0);
  });
});
