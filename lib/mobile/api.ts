import "server-only";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import type { Permission } from "@/lib/access/permissions";
import { canAny } from "@/lib/access/permissions";
import { writeAudit } from "@/lib/audit";
import { clientIp } from "@/lib/client-ip";
import { challengeKey, checkSignedRequest, SIGNATURE_SKEW_MS } from "@/lib/mobile/device-key";
import { claimOnce } from "@/lib/mobile/nonce-store";
import { appRequest } from "@/lib/request-scope";
import { requestDeviceKey, signOutDevice } from "@/lib/mobile/devices";
import { actionUser, Forbidden, type SessionUser } from "@/lib/session";

/**
 * Shared plumbing for /api/mobile/v1/*: JSON in, JSON out, never cached.
 *
 * Errors always look like `{ "error": { "code": "...", "message": "..." } }`, with a message
 * written for the person holding the phone. Codes the app acts on:
 *   unauthorized          → refresh the token, else back to sign-in
 *   must_change_password  → show the change-password screen
 *   forbidden             → hide the action (the role doesn't allow it)
 *   invalid               → show the message on the form
 *   update_required       → the app is older than MOBILE_MIN_APP_BUILD: show "Update the app"
 */
export type ApiErrorCode = "unauthorized" | "must_change_password" | "forbidden" | "invalid" | "not_found" | "rate_limited" | "other_device" | "locked" | "server" | "update_required" | "two_step" | "bad_code";

const STATUS: Record<ApiErrorCode, number> = {
  unauthorized: 401,
  must_change_password: 403,
  forbidden: 403,
  invalid: 422,
  not_found: 404,
  rate_limited: 429,
  other_device: 409,
  locked: 423,
  server: 500,
  update_required: 426,
  two_step: 401,
  bad_code: 401,
};

const NO_STORE = { "Cache-Control": "no-store" };

export const UPDATE_MESSAGE = "This version of the app is too old. Update it to keep using it: open the website on this phone and tap Get the app, or update it from the Play Store.";

/**
 * The app sends its build number (versionCode) as X-App-Build; builds below MOBILE_MIN_APP_BUILD are
 * asked to update (apps from before the header count as 0). Unset = every build is fine.
 */
export function tooOldApp(req: Request): Response | null {
  const min = Number(process.env.MOBILE_MIN_APP_BUILD ?? 0);
  if (!min) return null;
  const build = Number(req.headers.get("x-app-build") ?? 0) || 0;
  return build < min ? NextResponse.json({ error: { code: "update_required", message: UPDATE_MESSAGE } }, { status: 426, headers: NO_STORE }) : null;
}

export const ok = <T extends object>(body: T, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });
export const fail = (code: ApiErrorCode, message: string) => NextResponse.json({ error: { code, message } }, { status: STATUS[code], headers: NO_STORE });

/** An action's `{ ok: false, error }` as an API error; `{ ok: true, … }` passes through. */
export function fromResult<T extends { ok: boolean }>(r: T): NextResponse {
  if (r.ok) return ok(r);
  const message = (r as { error?: string }).error ?? "That didn't work. Try again.";
  return fail(/session has ended/i.test(message) ? "unauthorized" : /permission|outside your team/i.test(message) ? "forbidden" : "invalid", message);
}

type Handler = (user: SessionUser & { mustChangePassword?: boolean }) => Promise<Response>;

export const CLOCK_MESSAGE = "Your phone's date and time are wrong. Turn on automatic date and time, then try again.";

let challenge: Buffer | null = null;
/** The key that signs sign-in challenges (derived from AUTH_SECRET). */
export const mobileChallengeKey = () => (challenge ??= challengeKey(process.env.AUTH_SECRET ?? ""));

/**
 * A change (any request but GET) must be signed by the phone's hardware key. A valid token
 * without that signature was copied off the phone: that phone's sign-in ends and it is logged.
 * Returns the error response, or null when the signature is good.
 */
async function signatureProblem(req: Request, authorization: string): Promise<Response | null> {
  const device = await requestDeviceKey(authorization);
  if (!device) return fail("unauthorized", "Your session has ended. Sign in again.");
  const url = new URL(req.url);
  const raw = Buffer.from(await req.clone().arrayBuffer());
  const check = checkSignedRequest({ method: req.method, url, headers: req.headers, raw, publicKey: device.publicKey, form: await signedForm(req) });
  // Each nonce once, across every server process and restart (the in-memory check above is per process).
  if (check.ok && (await claimOnce(`n:${req.headers.get("x-device-nonce")}`, new Date(Date.now() + 2 * SIGNATURE_SKEW_MS)))) return null;
  // Already used: a replay, or the app retrying the very same request. Not a reason to sign out.
  if (check.ok || check.reason === "replayed") return fail("invalid", "This request was already sent. Try again.");
  if (check.reason === "clock") return fail("invalid", CLOCK_MESSAGE);
  if (check.reason === "no-key") return fail("unauthorized", "Sign in again to keep using the app.");
  await signOutDevice(device.deviceId);
  await writeAudit({
    actorId: device.userId,
    action: "SIGN_OUT_EVERYWHERE",
    entity: "MobileDevice",
    entityId: device.deviceId,
    after: { reason: "a request came without the phone's own key (possibly a copied token)", check: check.reason, path: url.pathname },
    ip: clientIp(req.headers),
  });
  return fail("unauthorized", "This phone couldn't prove it's the registered phone. Sign in again.");
}

/**
 * Runs a handler for the app's signed-in caller. Only the app's Bearer token counts here, never the
 * website's cookie, so another site can't make a signed-in browser call these routes.
 * Pass `req`: every request but GET must then be signed by the phone's hardware key.
 * Until the password is changed only `allowWhilePasswordChange` routes run, like the website.
 */
export async function withUser(handler: Handler, opts: { req: Request; permissions?: Permission[]; allowWhilePasswordChange?: boolean }): Promise<Response> {
  // The app's token counts only inside these routes (and the picture route), never on the website's others.
  return appRequest.run(true, () => runWithUser(handler, opts));
}

/**
 * A file upload's form, for its signature: the app signs the hash of the "payload" field
 * (X-Device-Payload-Hash), since it can't see the bytes its HTTP client sends. Null for other bodies.
 */
async function signedForm(req: Request): Promise<{ payload: string | null } | null> {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) return null;
  try {
    const value = (await req.clone().formData()).get("payload");
    return { payload: typeof value === "string" ? value : null };
  } catch {
    return { payload: null };
  }
}

async function runWithUser(handler: Handler, opts: { req: Request; permissions?: Permission[]; allowWhilePasswordChange?: boolean }): Promise<Response> {
  const old = tooOldApp(opts.req);
  if (old) return old;
  const authorization = (await headers()).get("authorization");
  if (!authorization?.startsWith("Bearer ")) return fail("unauthorized", "Your session has ended. Sign in again.");
  let user: Awaited<ReturnType<typeof actionUser>>;
  try {
    user = await actionUser();
  } catch {
    return fail("unauthorized", "Your session has ended. Sign in again.");
  }
  try {
    if ((user as { mustChangePassword?: boolean }).mustChangePassword && !opts.allowWhilePasswordChange) {
      return fail("must_change_password", "Set a new password to continue.");
    }
    if (opts.permissions?.length && !canAny(user, ...opts.permissions)) return fail("forbidden", "You don't have permission to do that.");
    if (opts.req.method !== "GET" && opts.req.method !== "HEAD") {
      const problem = await signatureProblem(opts.req, authorization);
      if (problem) return problem;
    }
    return await handler(user);
  } catch (err) {
    if (err instanceof Forbidden) return fail("forbidden", err.message);
    console.error("[mobile api]", err);
    return fail("server", "Something went wrong on our side. Try again.");
  }
}

/** Bodies the sign-in routes accept: far more than a sign-in needs, far less than could hurt the server. */
export const MAX_AUTH_BODY = 128 * 1024;

/** Any other JSON body: room for a punch selfie (480 KB) and a long daily report. */
export const MAX_BODY = 1024 * 1024;

/** Reads a JSON body (at most `max` bytes), or null when it isn't JSON or is too large. */
export async function jsonBody(req: Request, max = MAX_BODY): Promise<unknown> {
  const raw = await limitedBody(req, max);
  if (!raw) return null;
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
}

/** The body's bytes, or null when it is larger than `max` (read in pieces, so a huge body is never held whole). */
export async function limitedBody(req: Request, max = MAX_AUTH_BODY): Promise<Buffer | null> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > max) return null;
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}
