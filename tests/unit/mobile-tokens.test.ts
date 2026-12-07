import { describe, expect, it } from "vitest";
import { accessKey, ACCESS_TTL_SECONDS, bearerToken, hashRefreshToken, newRefreshToken, signAccess, verifyAccess } from "@/lib/mobile/tokens";

const key = accessKey("a-test-secret-that-is-long-enough");
const claims = { uid: 7, sv: 3, did: 12 };
const now = Date.UTC(2026, 11, 4, 5, 0, 0);

describe("mobile access tokens", () => {
  it("round-trips the claims", () => {
    expect(verifyAccess(signAccess(claims, key, now), key, now + 1000)).toEqual(claims);
  });

  it("expires after 15 minutes", () => {
    const t = signAccess(claims, key, now);
    expect(verifyAccess(t, key, now + (ACCESS_TTL_SECONDS - 1) * 1000)).not.toBeNull();
    expect(verifyAccess(t, key, now + ACCESS_TTL_SECONDS * 1000)).toBeNull();
  });

  it("rejects another key, a changed payload and alg tricks", () => {
    const t = signAccess(claims, key, now);
    expect(verifyAccess(t, accessKey("some-other-secret-long-enough"), now)).toBeNull();
    const [h, , s] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ iss: "attendance-desk", aud: "mobile", sub: "1", sv: 0, did: 12, exp: 9e9 })).toString("base64url");
    expect(verifyAccess(`${h}.${forged}.${s}`, key, now)).toBeNull();
    const none = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
    expect(verifyAccess(`${none}.${t.split(".")[1]}.`, key, now)).toBeNull();
    expect(verifyAccess("garbage", key, now)).toBeNull();
  });

  it("refuses a weak secret", () => {
    expect(() => accessKey("short")).toThrow();
  });

  it("reads the bearer header", () => {
    expect(bearerToken("Bearer abc.def-g_h")).toBe("abc.def-g_h");
    expect(bearerToken("Basic abc")).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });

  it("makes unguessable refresh tokens and stores only a hash", () => {
    const a = newRefreshToken();
    expect(a).not.toBe(newRefreshToken());
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(hashRefreshToken(a)).toMatch(/^[0-9a-f]{64}$/);
  });
});
