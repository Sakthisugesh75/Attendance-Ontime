/**
 * The phone's hardware key (no database; unit-tested).
 *
 * Signing in, the app makes a P-256 key inside the phone's secure hardware and sends the public
 * half (see lib/mobile/attestation.ts). From then on the app signs every token refresh and every
 * change it makes (punch, request, approval, report…). A copied refresh or access token is
 * useless without the phone: the private key can't leave its chip.
 *
 * What the app signs (one line each):
 *   attendance-desk/v1 · METHOD · /api/mobile/v1/path?query · time (ms) · nonce · sha256(body)
 * sent as X-Device-Time, X-Device-Nonce and X-Device-Signature (base64 DER ECDSA). A multipart
 * body (file uploads) can't be hashed by the app (it can't see the bytes its HTTP client sends), so
 * the app signs "multipart:" + sha256 of its "payload" field and sends that hash as
 * X-Device-Payload-Hash; the server checks the field it received against it. Apps from before
 * this sign plain "multipart" (accepted until MOBILE_REQUIRE_PAYLOAD_HASH=on).
 */
import { createHash, createHmac, createPublicKey, hkdfSync, randomBytes, timingSafeEqual, verify } from "node:crypto";

export const CHALLENGE_TTL_MS = 5 * 60_000;
/** How far the phone's clock may differ from the server's (the app corrects itself from the Date header). */
export const SIGNATURE_SKEW_MS = 5 * 60_000;
const VERSION = "attendance-desk/v1";

export function challengeKey(secret: string): Buffer {
  if (!secret || secret.length < 16) throw new Error("AUTH_SECRET is missing or too short for mobile sign-in.");
  return Buffer.from(hkdfSync("sha256", secret, "attendance-mobile", "device-challenge v1", 32));
}

/** A one-time sign-in challenge: 16 random bytes, an expiry, and a MAC (so the server keeps no state). */
export function newChallenge(key: Buffer, now = Date.now()): string {
  const body = Buffer.concat([randomBytes(16), Buffer.alloc(8)]);
  body.writeBigUInt64BE(BigInt(now + CHALLENGE_TTL_MS), 16);
  const mac = createHmac("sha256", key).update(body).digest().subarray(0, 16);
  return Buffer.concat([body, mac]).toString("base64url");
}

/** The challenge's bytes (what the phone put into its key certificate) when it is ours and fresh, else null. */
export function challengeBytes(challenge: string, key: Buffer, now = Date.now()): Buffer | null {
  const raw = Buffer.from(challenge, "base64url");
  if (raw.length !== 40) return null;
  const mac = createHmac("sha256", key).update(raw.subarray(0, 24)).digest().subarray(0, 16);
  if (!timingSafeEqual(mac, raw.subarray(24))) return null;
  if (Number(raw.readBigUInt64BE(16)) < now) return null;
  return raw;
}

/** The app's public key as SPKI DER, when it is a P-256 key; else null. */
export function parseDevicePublicKey(base64: string): Buffer | null {
  try {
    const key = createPublicKey({ key: Buffer.from(base64, "base64"), format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return null;
    return key.export({ type: "spki", format: "der" }) as Buffer;
  } catch {
    return null;
  }
}

export const bodyHash = (raw: Buffer | string) => createHash("sha256").update(raw).digest("base64url");

export function signedPayload(p: { method: string; path: string; time: string; nonce: string; bodyHash: string }): string {
  return [VERSION, p.method.toUpperCase(), p.path, p.time, p.nonce, p.bodyHash].join("\n");
}

/**
 * What the previous hardware key signs when the app signs in again while still signed in: the new
 * sign-in's challenge, which works for one sign-in only, so the proof is good for this key change
 * only. (The new key can't be in it: the phone makes it under the same name, replacing the old one.)
 */
export function keyChangePayload(challenge: string): string {
  return [VERSION, "KEY-CHANGE", challenge].join("\n");
}

export function verifyDeviceSignature(publicKeyBase64: string, payload: string, signatureBase64: string): boolean {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKeyBase64, "base64"), format: "der", type: "spki" });
    return verify("sha256", Buffer.from(payload, "utf8"), { key, dsaEncoding: "der" }, Buffer.from(signatureBase64, "base64"));
  } catch {
    return false;
  }
}

/** Each nonce works once (within the clock window), so a captured request can't be sent again. */
const seen = new Map<string, number>();
let lastSweep = 0;
function firstUse(nonce: string, now: number): boolean {
  if (now - lastSweep > 60_000 || seen.size > 50_000) {
    lastSweep = now;
    for (const [n, until] of seen) if (until <= now) seen.delete(n);
  }
  if (seen.has(nonce)) return false;
  seen.set(nonce, now + 2 * SIGNATURE_SKEW_MS);
  return true;
}

export type SignatureCheck = { ok: true } | { ok: false; reason: "no-key" | "missing" | "clock" | "bad-signature" | "replayed" };

/** The path as the app signs it: from /api/mobile/v1 on, with the query string. */
export function signedPath(url: URL): string {
  const at = url.pathname.indexOf("/api/mobile/v1");
  return `${at >= 0 ? url.pathname.slice(at) : url.pathname}${url.search}`;
}

export function checkSignedRequest(input: {
  method: string;
  url: URL;
  headers: Pick<Headers, "get">;
  raw: Buffer;
  publicKey: string | null;
  /** For a multipart body: its "payload" field as received */
  form?: { payload: string | null } | null;
  /** Refuse multipart bodies signed without the payload hash (apps from before it) */
  requirePayloadHash?: boolean;
  now?: number;
}): SignatureCheck {
  if (!input.publicKey) return { ok: false, reason: "no-key" };
  const time = input.headers.get("x-device-time");
  const nonce = input.headers.get("x-device-nonce");
  const signature = input.headers.get("x-device-signature");
  if (!time || !nonce || !signature || !/^\d{10,16}$/.test(time) || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce) || signature.length > 200) return { ok: false, reason: "missing" };
  const now = input.now ?? Date.now();
  if (Math.abs(now - Number(time)) > SIGNATURE_SKEW_MS) return { ok: false, reason: "clock" };
  const multipart = (input.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data");
  let signedBody = bodyHash(input.raw);
  if (multipart) {
    const payloadHash = input.headers.get("x-device-payload-hash");
    if (payloadHash) {
      // The form's payload must be exactly what the phone signed.
      if (input.form?.payload == null || bodyHash(input.form.payload) !== payloadHash) return { ok: false, reason: "bad-signature" };
      signedBody = `multipart:${payloadHash}`;
    } else {
      if (input.requirePayloadHash ?? process.env.MOBILE_REQUIRE_PAYLOAD_HASH === "on") return { ok: false, reason: "bad-signature" };
      signedBody = "multipart";
    }
  }
  const payload = signedPayload({ method: input.method, path: signedPath(input.url), time, nonce, bodyHash: signedBody });
  if (!verifyDeviceSignature(input.publicKey, payload, signature)) return { ok: false, reason: "bad-signature" };
  if (!firstUse(nonce, now)) return { ok: false, reason: "replayed" };
  return { ok: true };
}
