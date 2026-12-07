import * as Crypto from "expo-crypto";
import { DeviceKeyModule } from "../../modules/device-key";

/**
 * The phone's hardware key (server side: lib/mobile/device-key.ts). Made fresh at each sign-in
 * inside the phone's secure hardware; it signs every token refresh and every change the app sends,
 * so the app's tokens are useless anywhere but on this phone.
 */
export class DeviceKeyError extends Error {}

/** A new key for this sign-in, certified by the phone's hardware for the server's challenge. */
export async function createDeviceKey(challenge: string): Promise<{ publicKey: string; attestation: string[] }> {
  if (!DeviceKeyModule) throw new DeviceKeyError("This version of the app can't sign in securely. Update the app.");
  try {
    const made = JSON.parse(await DeviceKeyModule.createKeyAsync(challenge)) as { publicKey: string; chain: string[] };
    return { publicKey: made.publicKey, attestation: made.chain };
  } catch {
    throw new DeviceKeyError("This phone couldn't make a secure key for the app. Restart the phone and try again.");
  }
}

/**
 * Signing in again while this phone may still be signed in: the current key signs the new sign-in's
 * challenge, so the server knows it's this app and not another phone using this phone's id.
 * Null when there is no key (signed out, or a fresh install).
 */
export async function proveCurrentKey(challenge: string): Promise<string | null> {
  if (!DeviceKeyModule) return null;
  try {
    if (!(await DeviceKeyModule.hasKeyAsync())) return null;
    return (await DeviceKeyModule.signAsync(["attendance-desk/v1", "KEY-CHANGE", challenge].join("\n"))) || null;
  } catch {
    return null;
  }
}

export async function deleteDeviceKey() {
  try {
    await DeviceKeyModule?.deleteKeyAsync();
  } catch {
    // Nothing to delete
  }
}

const base64url = (b64: string) => b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The server's clock minus the phone's (from each response's Date header), so a wrong phone clock still signs. */
let clockOffset = 0;
export function noteServerTime(dateHeader: string | null) {
  const server = dateHeader ? Date.parse(dateHeader) : NaN;
  if (!Number.isNaN(server)) clockOffset = server - Date.now();
}

/**
 * Signature headers for one request (same format as the server's signedPayload):
 * attendance-desk/v1 · METHOD · /api/mobile/v1/path?query · time · nonce · sha256(body), body as sent;
 * a multipart upload signs "multipart" instead of its bytes.
 */
const sha256 = async (text: string) => base64url(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text, { encoding: Crypto.CryptoEncoding.BASE64 }));

export async function signatureHeaders(method: string, path: string, body: string | { multipart: string }): Promise<Record<string, string>> {
  if (!DeviceKeyModule) throw new DeviceKeyError("This version of the app can't sign in securely. Update the app.");
  const time = String(Date.now() + clockOffset);
  const nonce = Crypto.randomUUID().replace(/-/g, "");
  // An upload: the app can't see the bytes its HTTP client sends, so it signs its "payload" field.
  const payloadHash = typeof body === "string" ? null : await sha256(body.multipart);
  const bodyHash = payloadHash ? `multipart:${payloadHash}` : await sha256(body as string);
  const payload = ["attendance-desk/v1", method.toUpperCase(), `/api/mobile/v1${path}`, time, nonce, bodyHash].join("\n");
  let signature: string;
  try {
    signature = await DeviceKeyModule.signAsync(payload);
  } catch {
    // The key is gone (app data cleared): the server will ask to sign in again.
    signature = "";
  }
  return { "X-Device-Time": time, "X-Device-Nonce": nonce, "X-Device-Signature": signature, ...(payloadHash ? { "X-Device-Payload-Hash": payloadHash } : {}) };
}
