import Constants from "expo-constants";

/** The company's Attendance Desk address, set at build time (app.config.ts → ATTENDANCE_API_URL). */
export const SERVER_URL: string = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? "";

/**
 * Release builds only talk https: passwords and tokens never cross the network in the clear.
 * The one exception is a local preview build pointed at this computer over the USB cable
 * (adb reverse) or the emulator, which never leaves the machine. Store builds require https
 * (scripts/build-android.mjs refuses anything else).
 */
export const LOCAL_SERVER = /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$/;
export const SERVER_OK = !!SERVER_URL && (__DEV__ || SERVER_URL.startsWith("https://") || LOCAL_SERVER.test(SERVER_URL));

export const API_BASE = `${SERVER_URL}/api/mobile/v1`;

/** A server path ("/api/files/…") or page ("/reports") as a full address. */
export const serverUrl = (path: string) => (/^https?:\/\//.test(path) ? path : `${SERVER_URL}${path.startsWith("/") ? "" : "/"}${path}`);

/** True when the address is on the company's own server (same scheme, host and port). */
export function isOwnServer(url: string): boolean {
  try {
    return !!SERVER_URL && new URL(url).origin === new URL(SERVER_URL).origin;
  } catch {
    return false;
  }
}

/**
 * A link from the server (notification, menu) as an address on the company's own server, or null.
 * Links to any other site are never opened: a message can't send people to a look-alike page.
 */
export function ownServerUrl(path: string): string | null {
  const url = serverUrl(path);
  return isOwnServer(url) ? url : null;
}
