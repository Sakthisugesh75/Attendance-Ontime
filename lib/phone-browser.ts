/**
 * Is this request from a web browser on an Android phone? Used by the per-role "Phone browser"
 * switch (AccessRole.phoneWeb): roles with it off must use the Android app on their phone.
 *
 * Android phones say "Android" and "Mobile" in the user agent (Android tablets leave out
 * "Mobile"), and Chromium browsers also send the `Sec-CH-UA-Mobile: ?1` hint. iPhones, tablets and
 * computers are never matched: there is no iPhone app yet. The app itself never comes through here
 * (it signs in through /api/mobile/v1 with its own token), and its own user agent is let through.
 *
 * "Desktop site" mode makes a phone's browser claim to be a computer (most say Linux; some
 * browsers say Windows or Mac), so the server can't tell. The page itself can (touch screen, no
 * mouse, phone-sized screen): <DeviceProbe> checks with `looksLikePhone` and leaves the
 * PHONE_COOKIE, which is honoured here only when the browser claims to be a computer.
 * Someone determined (developer tools, scripts) can still fake all of this; it stops everyday use.
 */
type HeaderSource = { get(name: string): string | null };

/** Set by <DeviceProbe> when the browser is a phone in "Desktop site" mode. */
export const PHONE_COOKIE = "ad_device";

/**
 * A computer's user agent (Linux, Windows or Mac): what an Android phone's browser shows in
 * "Desktop site" mode. Not Android, iPhone/iPad or Chromebooks.
 */
export function claimsComputer(ua: string): boolean {
  return /Linux|Windows|Macintosh|Mac OS X/i.test(ua) && !/Android|iPhone|iPad|iPod|CrOS/i.test(ua);
}

export function isAndroidPhoneBrowser(headers: HeaderSource | null | undefined): boolean {
  if (!headers) return false;
  const ua = headers.get("user-agent") ?? "";
  if (ua.includes("AttendanceDeskApp")) return false;
  if (/iPhone|iPad|iPod/i.test(ua)) return false;
  // "Desktop site" on a phone: the page found a phone and left the cookie.
  if (claimsComputer(ua) && new RegExp(`(?:^|;\\s*)${PHONE_COOKIE}=phone(?:;|$)`).test(headers.get("cookie") ?? "")) return true;
  const android = /Android/i.test(ua) || /android/i.test(headers.get("sec-ch-ua-platform") ?? "");
  if (!android) return false;
  return /Mobile/i.test(ua) || headers.get("sec-ch-ua-mobile") === "?1";
}

/** What the page can see about the device (from navigator, matchMedia and screen). */
export interface DeviceSignals {
  ua: string;
  maxTouchPoints: number;
  /** matchMedia("(any-pointer: fine)"): a mouse or trackpad is present */
  finePointer: boolean;
  /** matchMedia("(any-hover: hover)") */
  hover: boolean;
  screenWidth: number;
  screenHeight: number;
  /** navigator.userAgentData exists: a Chromium browser (Chrome, Samsung, Edge, Opera, Brave…), never iPhone/iPad */
  chromium: boolean;
}

/**
 * A phone hiding behind "Desktop site": it claims to be a computer, but has a touch screen, no
 * mouse or trackpad and a phone-sized screen (shorter side under 600 px; tablets are allowed).
 * Real computers have a mouse or trackpad, so they never match. An iPhone in desktop mode also
 * claims to be a Mac, so a Mac claim counts only from a Chromium browser (iPhones have none).
 */
export function looksLikePhone(d: DeviceSignals): boolean {
  if (!claimsComputer(d.ua)) return false;
  if (/Macintosh|Mac OS X/i.test(d.ua) && !d.chromium) return false;
  if (d.maxTouchPoints < 1 || d.finePointer || d.hover) return false;
  const short = Math.min(d.screenWidth, d.screenHeight);
  return short > 0 && short < 600;
}

/** The message shown when a role may not use the website on a phone. */
export const PHONE_BLOCKED_MESSAGE = "On your phone, please use the Attendance app. Your company has turned off the website in phone browsers for your role. You can still use the website on a computer.";
