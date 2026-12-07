import * as Application from "expo-application";
import * as SecureStore from "expo-secure-store";
import { API_BASE, isOwnServer } from "./config";
import { deviceInfo } from "./device";
import { deleteDeviceKey, noteServerTime, signatureHeaders } from "./device-key";
import type { ApiErrorCode, TokenPair } from "./types";

/**
 * The app's only way to the server. Keeps the short-lived access token in memory and the refresh
 * token in the phone's secure storage (Android Keystore), refreshes once when the access token
 * runs out, and reports a lost sign-in through onSignedOut.
 */
export class ApiError extends Error {
  constructor(
    public code: ApiErrorCode,
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}

const REFRESH_KEY = "refresh_token";
const TIMEOUT_MS = 20_000;

let accessToken: string | null = null;
let accessExpiresAt = 0;
let refreshing: Promise<boolean> | null = null;
let signedOutHandler: ((message: string) => void) | null = null;
let passwordHandler: (() => void) | null = null;
let updateHandler: ((message: string) => void) | null = null;

/** Sent with every request: the server can tell an app too old for it to update (MOBILE_MIN_APP_BUILD). */
export const APP_BUILD = Application.nativeBuildVersion ?? "0";

export const onSignedOut = (fn: (message: string) => void) => (signedOutHandler = fn);
export const onMustChangePassword = (fn: () => void) => (passwordHandler = fn);
export const onUpdateRequired = (fn: (message: string) => void) => (updateHandler = fn);

export async function saveTokens(t: TokenPair) {
  accessToken = t.accessToken;
  accessExpiresAt = Date.now() + (t.expiresIn - 30) * 1000;
  await SecureStore.setItemAsync(REFRESH_KEY, t.refreshToken);
}

export async function clearTokens() {
  accessToken = null;
  accessExpiresAt = 0;
  await SecureStore.deleteItemAsync(REFRESH_KEY);
}

/** The server ended this sign-in: the tokens and this sign-in's hardware key go (the next sign-in makes a new one). */
async function endedByServer(message: string) {
  await clearTokens();
  await deleteDeviceKey();
  signedOutHandler?.(message);
}

export const hasStoredSignIn = async () => !!(await SecureStore.getItemAsync(REFRESH_KEY));

/**
 * One request. `sign` (the body exactly as sent, or "multipart") signs it with the phone's hardware
 * key: every change and every refresh is signed, fresh for each try (lib/device-key.ts).
 */
async function send(path: string, init: RequestInit & { auth?: boolean; sign?: string | { multipart: string } } = {}): Promise<Response> {
  const { sign, auth, ...request } = init;
  const signed = sign === undefined ? {} : await signatureHeaders(request.method ?? "GET", path, sign);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers = new Headers(request.headers);
    headers.set("Accept", "application/json");
    headers.set("X-App-Build", APP_BUILD);
    for (const [k, v] of Object.entries(signed)) headers.set(k, v);
    if (auth !== false && accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
    const res = await fetch(`${API_BASE}${path}`, { ...request, headers, signal: controller.signal });
    noteServerTime(res.headers.get("date"));
    return res;
  } catch {
    throw new ApiError("network", "No connection to the server. Check your internet and try again.");
  } finally {
    clearTimeout(timer);
  }
}

async function readError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: { code?: ApiErrorCode; message?: string } };
    if (body.error?.code === "update_required") updateHandler?.(body.error.message ?? "Update the app to keep using it.");
    if (body.error?.code) return new ApiError(body.error.code, body.error.message ?? "That didn't work.", res.status);
  } catch {
    // not JSON (a proxy or the host's error page)
  }
  return notTheApi(res.status);
}

/**
 * The website answered, but not as the app's API (its own page, the host's error page): usually
 * the website hasn't been updated for this version of the app yet.
 */
function notTheApi(status: number): ApiError {
  if (status >= 500) return new ApiError("server", "The server had a problem. Try again in a minute.", status);
  if (status === 404 || status < 400) return new ApiError("server", "The website isn't ready for the app yet. Ask HR to update the website, then try again.", status);
  return new ApiError("invalid", `The website refused the request (error ${status}). Try again, or ask HR.`, status);
}

/** Swaps the stored refresh token for new tokens. One refresh at a time, shared by every caller. */
export function refresh(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
      if (!refreshToken) return false;
      const { installId } = await deviceInfo();
      const body = JSON.stringify({ refreshToken, installId });
      const res = await send("/auth/refresh", { method: "POST", auth: false, headers: { "Content-Type": "application/json" }, body, sign: body });
      if (res.ok) {
        await saveTokens((await res.json()) as TokenPair);
        return true;
      }
      const err = await readError(res);
      if (err.code === "unauthorized") {
        await endedByServer(err.message);
        return false;
      }
      throw err;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

type Body = Record<string, unknown> | unknown[] | FormData | undefined;

/**
 * GET/POST JSON as the signed-in person. Throws ApiError with a message ready to show.
 * A file upload (FormData) passes `payload`: the text of its "payload" field, which is signed.
 */
export async function api<T>(path: string, opts: { method?: "GET" | "POST"; body?: Body; payload?: string } = {}): Promise<T> {
  const init = (): RequestInit & { sign?: string | { multipart: string } } => {
    const form = opts.body instanceof FormData;
    const method = opts.method ?? (opts.body ? "POST" : "GET");
    const json = opts.body && !form ? JSON.stringify(opts.body) : undefined;
    return {
      method,
      headers: json !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: form ? (opts.body as FormData) : json,
      // Changes are signed by the phone's key; reads are not (they need only the access token).
      sign: method === "GET" ? undefined : form ? { multipart: opts.payload ?? "" } : (json ?? ""),
    };
  };
  if (!accessToken || Date.now() > accessExpiresAt) await refresh();
  let res = await send(path, init());
  if (res.status === 401) {
    if (!(await refresh())) throw new ApiError("unauthorized", "Sign in again.", 401);
    res = await send(path, init());
  }
  if (res.ok) return (await res.json()) as T;
  const err = await readError(res);
  if (err.code === "must_change_password") passwordHandler?.();
  if (err.code === "unauthorized") await endedByServer(err.message);
  throw err;
}

/** Sign-in calls (no token yet). */
export async function publicPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await send(path, { method: "POST", auth: false, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (res.ok) {
    try {
      return (await res.json()) as T;
    } catch {
      throw notTheApi(res.status); // a web page instead of the API's answer
    }
  }
  throw await readError(res);
}

/** A valid access token for a long-lived request (the live updates stream), refreshing it if needed; null when signed out. */
export async function currentAccessToken(): Promise<string | null> {
  if (!accessToken || Date.now() > accessExpiresAt) await refresh();
  return accessToken;
}

/** Headers for images served by the website (photos, logo): the token, only ever to the company's own server. */
export const authHeaders = (url: string): Record<string, string> => (accessToken && isOwnServer(url) ? { Authorization: `Bearer ${accessToken}` } : {});
