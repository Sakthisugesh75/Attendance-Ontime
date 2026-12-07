import { type NextRequest } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { fail, mobileChallengeKey, ok } from "@/lib/mobile/api";
import { CHALLENGE_TTL_MS, newChallenge } from "@/lib/mobile/device-key";
import { hitRateLimit } from "@/lib/rate-limit";

/**
 * POST /api/mobile/v1/auth/challenge → { challenge, expiresIn }
 * Step one of signing in: a one-time value the phone builds into its new hardware key's
 * certificate, so the certificate can only be used for this sign-in (lib/mobile/attestation.ts).
 */
export async function POST(req: NextRequest) {
  const ip = clientIp(req.headers) ?? "local";
  if (hitRateLimit(`mobile-challenge:${ip}`, 30, 60_000)) return fail("rate_limited", "Too many attempts from this network. Wait a minute and try again.");
  return ok({ challenge: newChallenge(mobileChallengeKey()), expiresIn: CHALLENGE_TTL_MS / 1000 });
}
