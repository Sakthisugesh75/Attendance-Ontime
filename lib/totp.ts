import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Authenticator-app codes (TOTP, RFC 6238): the 6-digit codes Google Authenticator, Microsoft
 * Authenticator and similar apps show, new every 30 seconds. HMAC-SHA1, 6 digits and 30-second
 * steps are what every one of those apps expects. Pure: no database, no secrets of our own.
 */

export const STEP_SECONDS = 30;
const DIGITS = 6;
/** Codes from one step before or after are accepted too (phone clocks drift a little). */
const DRIFT_STEPS = 1;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 base32 without padding: how authenticator apps take the setup key. */
export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** Reads a setup key back (spaces, dashes, padding and lower case are ignored). Null if invalid. */
export function base32Decode(text: string): Buffer | null {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  if (!clean || /[^A-Z2-7]/.test(clean)) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new random secret: 20 bytes (160 bits), the size RFC 4226 recommends. */
export const newTotpSecret = () => randomBytes(20);

/** The 30-second step a moment falls in. */
export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

/** The code for one step (RFC 4226 HOTP with the step as the counter). */
export function totpCode(secret: Uint8Array, step: number, digits = DIGITS): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/**
 * Checks a typed code. Returns the step it matched, or null. A step at or before `lastStep` is
 * refused, so a code (or an older one) can't be used twice: store the returned step as the new
 * `lastStep`. Compared in constant time.
 */
export function verifyTotp(secret: Uint8Array, typed: string, nowMs: number, lastStep: number | null = null): number | null {
  const code = typed.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const now = stepAt(nowMs);
  let matched: number | null = null;
  for (let step = now - DRIFT_STEPS; step <= now + DRIFT_STEPS; step++) {
    // Every candidate is compared (no early exit), so timing doesn't hint at which step matched.
    const same = timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code));
    if (same && matched === null && (lastStep === null || step > lastStep)) matched = step;
  }
  return matched;
}

/** The setup key shown to people: groups of four, easier to type into an authenticator app. */
export const formatSetupKey = (base32: string) => base32.replace(/(.{4})/g, "$1 ").trim();

/**
 * The otpauth:// link authenticator apps open (tap it on the phone that has the app). The label
 * says whose account this is; the issuer names the app in the authenticator's list.
 */
export function otpauthUri(secretBase32: string, account: string, issuer: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const params = new URLSearchParams({ secret: secretBase32, issuer, algorithm: "SHA1", digits: String(DIGITS), period: String(STEP_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ---- Recovery codes ------------------------------------------------------------------------------

export const RECOVERY_CODE_COUNT = 8;
/** No 0/O, 1/I/L: easy to read off paper. */
const RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** One-time codes for a lost phone, e.g. "k7mq-xp4d". 8 random characters each (about 40 bits). */
export function newRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    const chars = Array.from({ length: 8 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join("");
    return `${chars.slice(0, 4)}-${chars.slice(4)}`;
  });
}

/** How a typed recovery code is compared: lower case, without spaces or dashes. */
export const normalizeRecoveryCode = (typed: string) => typed.toLowerCase().replace(/[\s-]/g, "");

/** Recovery codes are stored only as SHA-256 hashes (they are long and random, so no slow hash is needed). */
export const hashRecoveryCode = (typed: string) => createHash("sha256").update(`recovery:${normalizeRecoveryCode(typed)}`).digest("hex");

/** True if this looks like a recovery code rather than a 6-digit app code. */
export const looksLikeRecoveryCode = (typed: string) => /^[a-z0-9]{8}$/.test(normalizeRecoveryCode(typed)) && !/^\d+$/.test(normalizeRecoveryCode(typed));
