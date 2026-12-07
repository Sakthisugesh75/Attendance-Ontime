/**
 * Mobile app tokens (no database; unit-tested).
 *
 * - Access token: a signed JWT (HS256) the app sends as `Authorization: Bearer …`. Lives 15 minutes,
 *   so a stolen one is useless soon; carries the user, their sessionVersion and the device row.
 * - Refresh token: 32 random bytes the app keeps in the phone's secure storage. Only its sha256 is
 *   stored. It is swapped for a new one on every refresh (see lib/mobile/devices.ts).
 *
 * The signing key is derived from AUTH_SECRET with a fixed label, so it differs from the website's
 * session key while needing no new setting.
 */
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_DAYS = 60;
const ISSUER = "attendance-desk";
const AUDIENCE = "mobile";

export interface AccessClaims {
  /** User id */
  uid: number;
  /** User.sessionVersion when issued */
  sv: number;
  /** MobileDevice.id */
  did: number;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** The access-token key for a secret (AUTH_SECRET). */
export function accessKey(secret: string): Buffer {
  if (!secret || secret.length < 16) throw new Error("AUTH_SECRET is missing or too short for mobile tokens.");
  return Buffer.from(hkdfSync("sha256", secret, "attendance-mobile", "access-token v1", 32));
}

export function signAccess(claims: AccessClaims, key: Buffer, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iss: ISSUER, aud: AUDIENCE, sub: String(claims.uid), sv: claims.sv, did: claims.did, iat, exp: iat + ACCESS_TTL_SECONDS }));
  const sig = createHmac("sha256", key).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${sig}`;
}

/** The claims of a valid, unexpired token, or null. Never throws. */
export function verifyAccess(token: string, key: Buffer, now = Date.now()): AccessClaims | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts as [string, string, string];
    const h = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
    if (h.alg !== "HS256") return null;
    const expected = createHmac("sha256", key).update(`${header}.${payload}`).digest();
    const given = Buffer.from(sig, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (p.iss !== ISSUER || p.aud !== AUDIENCE) return null;
    if (typeof p.exp !== "number" || p.exp * 1000 <= now) return null;
    const uid = Number(p.sub);
    if (!Number.isInteger(uid) || uid <= 0 || !Number.isInteger(p.sv) || !Number.isInteger(p.did)) return null;
    return { uid, sv: p.sv, did: p.did };
  } catch {
    return null;
  }
}

/** "Bearer abc" → "abc" (or null). */
export function bearerToken(authorization: string | null | undefined): string | null {
  const m = /^Bearer\s+([A-Za-z0-9_\-.]+)$/.exec(authorization?.trim() ?? "");
  return m ? m[1]! : null;
}

export const newRefreshToken = () => randomBytes(32).toString("base64url");
export const hashRefreshToken = (token: string) => createHash("sha256").update(token).digest("hex");
