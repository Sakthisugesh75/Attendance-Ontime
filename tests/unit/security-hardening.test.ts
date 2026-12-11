import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, newNonce } from "@/lib/csp";
import { BCRYPT_COST, DUMMY_HASH, needsRehash } from "@/lib/password";
import { newPasswordSchema } from "@/lib/validations/auth";

describe("content security policy", () => {
  it("allows only this site and the request's nonce in production", () => {
    const csp = contentSecurityPolicy("abc123", false);
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    for (const d of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "frame-src 'none'", "connect-src 'self'"]) expect(csp).toContain(d);
  });

  it("lets the dev server's hot reload work", () => {
    const csp = contentSecurityPolicy("n", true);
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("connect-src 'self' ws: wss:");
  });

  it("makes a fresh 128-bit nonce each time", () => {
    const a = newNonce();
    expect(Buffer.from(a, "base64")).toHaveLength(16);
    expect(newNonce()).not.toBe(a);
  });
});

describe("passwords", () => {
  it("hashes with cost 12 and asks to redo older hashes", () => {
    expect(BCRYPT_COST).toBe(12);
    expect(bcrypt.getRounds(DUMMY_HASH)).toBe(BCRYPT_COST);
    expect(needsRehash(bcrypt.hashSync("x", 4))).toBe(true);
    expect(needsRehash(DUMMY_HASH)).toBe(false);
    expect(needsRehash("not a hash")).toBe(false);
  });

  it("refuses new passwords longer than the 72 bytes bcrypt reads", () => {
    expect(newPasswordSchema.safeParse("a1".repeat(36)).success).toBe(true);
    expect(newPasswordSchema.safeParse("a1".repeat(36) + "x").success).toBe(false);
    // 30 three-byte characters + "a1" = 92 bytes, though only 32 characters.
    expect(newPasswordSchema.safeParse("€".repeat(30) + "a1").success).toBe(false);
  });
});
