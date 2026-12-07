import "server-only";
import { X509Certificate } from "node:crypto";

/**
 * Google's list of revoked attestation certificates (leaked or compromised phone keys). A chain
 * that leads to Google's root can still be forged with a leaked key, so every certificate in the
 * chain is looked up here. The list is public and the same for everyone: it is fetched at most
 * once a day and kept in memory. Nothing about the phone or the person is sent.
 */
const STATUS_URL = "https://android.googleapis.com/attestation/status";
const TTL_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;

let revoked: Set<string> | null = null;
let fetchedAt = 0;
let failedAt = 0;
let loading: Promise<void> | null = null;

/** Serial numbers as Google writes them: lowercase hex without leading zeros. */
export const normalSerial = (hex: string) => hex.toLowerCase().replace(/^0+(?=.)/, "");

async function load(): Promise<void> {
  try {
    const res = await fetch(STATUS_URL, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const body = (await res.json()) as { entries?: Record<string, unknown> };
    revoked = new Set(Object.keys(body.entries ?? {}).map(normalSerial));
    fetchedAt = Date.now();
  } catch (err) {
    failedAt = Date.now();
    console.warn("[attestation] Google's revocation list couldn't be fetched", err instanceof Error ? err.message : err);
  }
}

/** The list, refreshed when older than a day (a failed fetch keeps the last list and retries in 10 minutes). */
async function revokedSerials(): Promise<Set<string> | null> {
  const stale = Date.now() - fetchedAt > TTL_MS && Date.now() - failedAt > RETRY_MS;
  if (stale) {
    loading ??= load().finally(() => (loading = null));
    // Wait only when there is no list yet; otherwise answer from the last one while it refreshes.
    if (!revoked) await loading;
  }
  return revoked;
}

/**
 * A reason when a certificate of the chain is on Google's revoked list; null when none is, or
 * when the list isn't available (then the rest of the checks still apply, and it is said so).
 */
export async function revocationProblem(chainBase64: string[]): Promise<{ problem: string | null; checked: boolean }> {
  if (!chainBase64.length) return { problem: null, checked: false };
  const list = await revokedSerials();
  if (!list) return { problem: null, checked: false };
  try {
    for (const b of chainBase64) {
      const serial = normalSerial(new X509Certificate(Buffer.from(b, "base64")).serialNumber);
      if (list.has(serial)) return { problem: "Google has revoked this phone's hardware certificate (a leaked or compromised key).", checked: true };
    }
  } catch {
    return { problem: null, checked: false };
  }
  return { problem: null, checked: true };
}

/** For tests: replace the list. */
export function setRevokedForTests(serials: string[] | null) {
  revoked = serials ? new Set(serials.map(normalSerial)) : null;
  fetchedAt = serials ? Date.now() : 0;
}
