import { type NextRequest } from "next/server";
import { writeAudit } from "@/lib/audit";
import { clientIp } from "@/lib/client-ip";
import { checkCredentials } from "@/lib/credentials";
import { fail, jsonBody, MAX_AUTH_BODY, mobileChallengeKey, ok, tooOldApp } from "@/lib/mobile/api";
import { verifyAttestation } from "@/lib/mobile/attestation";
import { attestationMode, attestationSettings } from "@/lib/mobile/attestation-config";
import { revocationProblem } from "@/lib/mobile/attestation-revocation";
import { CHALLENGE_TTL_MS, challengeBytes, parseDevicePublicKey } from "@/lib/mobile/device-key";
import { signInDevice } from "@/lib/mobile/devices";
import { claimOnce } from "@/lib/mobile/nonce-store";
import { mobileLoginSchema } from "@/lib/mobile/schemas";
import { hitRateLimit } from "@/lib/rate-limit";

/**
 * POST /api/mobile/v1/auth/login
 *   { identifier, password, installId, platform, model?, os?, appVersion?, challenge, publicKey, attestation[] }
 * Same password rules as the website (per-network blocking, audit). Then the phone's new hardware
 * key and its certificate are checked (see lib/mobile/attestation.ts and MOBILE_ATTESTATION), and
 * the phone is registered: an employee can have one phone; another phone gets `other_device`
 * until HR resets it.
 */
export async function POST(req: NextRequest) {
  const ip = clientIp(req.headers);
  // Sign-in attempts per network, before any work (the password checks have their own limits too).
  if (hitRateLimit(`mobile-login:${ip ?? "local"}`, 30, 60_000)) return fail("rate_limited", "Too many attempts from this network. Wait a minute and try again.");
  const old = tooOldApp(req);
  if (old) return old;
  const parsed = mobileLoginSchema.safeParse(await jsonBody(req, MAX_AUTH_BODY));
  if (!parsed.success) return fail("invalid", parsed.error.issues[0]?.message ?? "Check the form");
  const { identifier, password, challenge, publicKey, attestation, previousKeyProof, ...device } = parsed.data;

  const challengeRaw = challengeBytes(challenge, mobileChallengeKey());
  if (!challengeRaw) return fail("invalid", "Signing in took too long. Try again.");
  // Each challenge signs in once.
  if (!(await claimOnce(`c:${challenge}`, new Date(Date.now() + CHALLENGE_TTL_MS)))) return fail("invalid", "Signing in took too long. Try again.");
  const keyDer = parseDevicePublicKey(publicKey);
  if (!keyDer) return fail("invalid", "Update the app and try again.");

  const check = await checkCredentials(identifier, password, ip ?? "local", "app");
  if (!check.ok) {
    if (check.code === "locked") return fail("locked", "Too many wrong tries. Wait 15 minutes and try again, or ask HR to unlock your sign-in.");
    if (check.code === "rate_limited") return fail("rate_limited", "Too many attempts from this network. Wait a few minutes and try again.");
    return fail("unauthorized", "That phone number, email or username and password don't match.");
  }
  const { user } = check;

  const mode = attestationMode();
  let result =
    mode === "off"
      ? { verified: false, level: "none", note: "Phone checks are turned off." }
      : verifyAttestation(attestation, { ...attestationSettings(), challenge: challengeRaw, publicKeyDer: keyDer });
  // Google's list of revoked phone keys: a chain built on a leaked key still leads to Google's root.
  if (mode !== "off" && result.verified) {
    const revoked = await revocationProblem(attestation);
    if (revoked.problem) result = { ...result, verified: false, note: revoked.problem };
  }
  if (mode === "require" && !result.verified) {
    await writeAudit({ actorId: user.id, action: "LOGIN_FAILED", entity: "User", entityId: user.id, after: { reason: "phone failed the hardware check", check: result.note, via: "mobile app" }, ip });
    return fail("forbidden", `This phone can't be verified. ${result.note} Use the official app on an unmodified phone, or talk to HR.`);
  }

  const signed = await signInDevice(user, device, { publicKey: keyDer.toString("base64"), ...result }, ip, { challenge, previousKeyProof: previousKeyProof ?? null });
  if (!signed.ok) {
    if (signed.reason === "unproven") {
      return fail("other_device", "Your account is already signed in on this phone, and this sign-in couldn't prove it's the same app. Sign out there first, or ask HR to reset your phone.");
    }
    return fail("other_device", `Your account is set up on another phone (${signed.deviceName}). Ask HR to reset your phone, then sign in here.`);
  }

  return ok({
    ...signed.tokens,
    mustChangePassword: user.mustChangePassword,
    user: { id: user.id, name: user.employee?.fullName || user.name || user.email || "User" },
  });
}
