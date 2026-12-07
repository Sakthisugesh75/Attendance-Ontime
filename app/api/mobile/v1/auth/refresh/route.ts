import { type NextRequest } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { CLOCK_MESSAGE, fail, limitedBody, ok, tooOldApp } from "@/lib/mobile/api";
import { checkSignedRequest, SIGNATURE_SKEW_MS } from "@/lib/mobile/device-key";
import { claimOnce } from "@/lib/mobile/nonce-store";
import { refreshDevice } from "@/lib/mobile/devices";
import { refreshSchema } from "@/lib/mobile/schemas";
import { hitRateLimit } from "@/lib/rate-limit";

/**
 * POST /api/mobile/v1/auth/refresh  { refreshToken, installId }, signed by the phone's hardware key.
 * Swaps the refresh token for a new pair. Any `unauthorized` answer means: sign in again.
 * A real token without the phone's signature was copied: that phone is signed out and it is logged.
 */
export async function POST(req: NextRequest) {
  const ip = clientIp(req.headers) ?? "local";
  if (hitRateLimit(`mobile-refresh:${ip}`, 120, 60_000)) return fail("rate_limited", "Too many requests. Wait a minute.");
  const old = tooOldApp(req);
  if (old) return old;
  const raw = await limitedBody(req);
  if (!raw) return fail("unauthorized", "Sign in again.");
  // Each signed refresh once, across every server process and restart.
  const nonce = req.headers.get("x-device-nonce");
  if (nonce && !(await claimOnce(`n:${nonce}`, new Date(Date.now() + 2 * SIGNATURE_SKEW_MS)))) return fail("rate_limited", "Try again.");
  let body: unknown = null;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    // not JSON
  }
  const parsed = refreshSchema.safeParse(body);
  if (!parsed.success) return fail("unauthorized", "Sign in again.");

  const url = new URL(req.url);
  const r = await refreshDevice(parsed.data.refreshToken, parsed.data.installId, ip, (publicKey) => {
    const check = checkSignedRequest({ method: req.method, url, headers: req.headers, raw, publicKey });
    return check.ok ? "ok" : check.reason;
  });
  if (!r.ok) {
    if (r.reason === "retry") return fail("rate_limited", "Try again.");
    if (r.reason === "clock") return fail("invalid", CLOCK_MESSAGE);
    const message =
      r.reason === "account-changed"
        ? "Your password or access changed. Sign in again."
        : r.reason === "account-off"
          ? "Your sign-in has been turned off. Talk to HR."
          : r.reason === "revoked"
            ? "This phone was signed out. Sign in again."
            : r.reason === "no-key"
              ? "Sign in again to keep using the app."
              : "Sign in again.";
    return fail("unauthorized", message);
  }
  return ok(r.tokens);
}
