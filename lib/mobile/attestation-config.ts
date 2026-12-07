import "server-only";
import { GOOGLE_HARDWARE_ATTESTATION_ROOTS } from "./attestation-roots";

/**
 * How strictly sign-in checks the phone's hardware certificate (.env MOBILE_ATTESTATION):
 *   require only phones that pass every check can sign in (official app, secure hardware, not rooted,
 *           not on Google's revoked list). The default once ANDROID_SIGNING_CERT_SHA256 is set.
 *   report  every phone signs in; the result is saved and shown to HR on the person's account.
 *           The default while the app's signing key isn't set (it can't be checked yet).
 *   off     not checked (the phone's key is still required and used to sign every change)
 */
export type AttestationMode = "off" | "report" | "require";

export function attestationMode(): AttestationMode {
  const mode = process.env.MOBILE_ATTESTATION?.trim();
  if (mode === "off" || mode === "require" || mode === "report") return mode;
  return signingDigests().length ? "require" : "report";
}

const pemBlocks = (text: string) => text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];

/** The fixed part of the policy: roots, the app id and its signing certificates (.env). */
export function attestationSettings() {
  return {
    roots: [...GOOGLE_HARDWARE_ATTESTATION_ROOTS, ...pemBlocks((process.env.ANDROID_ATTESTATION_ROOTS ?? "").replace(/\\n/g, "\n"))],
    packageName: process.env.ANDROID_APP_ID?.trim() || "com.attendancedesk.app",
    signingDigests: signingDigests(),
    // In "require" mode the official app must be confirmed: no signing key set means no phone passes.
    requireDigest: attestationMode() === "require",
  };
}

function signingDigests(): string[] {
  return (process.env.ANDROID_SIGNING_CERT_SHA256 ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
