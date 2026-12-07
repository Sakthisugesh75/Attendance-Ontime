import { describe, expect, it } from "vitest";
import { isAndroidPhoneBrowser, looksLikePhone } from "@/lib/phone-browser";

const h = (values: Record<string, string>) => new Headers(values);

const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 13; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DESKTOP_SITE = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe("isAndroidPhoneBrowser", () => {
  it("matches Chrome and other browsers on an Android phone", () => {
    expect(isAndroidPhoneBrowser(h({ "user-agent": ANDROID_CHROME }))).toBe(true);
    expect(isAndroidPhoneBrowser(h({ "user-agent": "Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0" }))).toBe(true);
  });

  it("uses the client hints when the user agent is reduced", () => {
    expect(isAndroidPhoneBrowser(h({ "user-agent": ANDROID_TABLET, "sec-ch-ua-mobile": "?1", "sec-ch-ua-platform": '"Android"' }))).toBe(true);
  });

  it("leaves tablets, iPhones, computers and the app alone", () => {
    expect(isAndroidPhoneBrowser(h({ "user-agent": ANDROID_TABLET, "sec-ch-ua-mobile": "?0" }))).toBe(false);
    expect(isAndroidPhoneBrowser(h({ "user-agent": IPHONE }))).toBe(false);
    expect(isAndroidPhoneBrowser(h({ "user-agent": WINDOWS }))).toBe(false);
    expect(isAndroidPhoneBrowser(h({ "user-agent": `${ANDROID_CHROME} AttendanceDeskApp/1.4` }))).toBe(false);
    expect(isAndroidPhoneBrowser(null)).toBe(false);
  });

  it("catches Desktop site mode once the page has left its cookie", () => {
    expect(isAndroidPhoneBrowser(h({ "user-agent": DESKTOP_SITE }))).toBe(false);
    expect(isAndroidPhoneBrowser(h({ "user-agent": DESKTOP_SITE, cookie: "theme=dark; ad_device=phone" }))).toBe(true);
    expect(isAndroidPhoneBrowser(h({ "user-agent": DESKTOP_SITE, cookie: "ad_device=phoney" }))).toBe(false);
    // Browsers whose desktop mode claims Windows are caught the same way; the cookie alone means nothing.
    expect(isAndroidPhoneBrowser(h({ "user-agent": WINDOWS, cookie: "ad_device=phone" }))).toBe(true);
    expect(isAndroidPhoneBrowser(h({ "user-agent": WINDOWS }))).toBe(false);
    expect(isAndroidPhoneBrowser(h({ "user-agent": IPHONE, cookie: "ad_device=phone" }))).toBe(false);
    expect(isAndroidPhoneBrowser(h({ "user-agent": "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/131.0.0.0 Safari/537.36", cookie: "ad_device=phone" }))).toBe(false);
  });
});

describe("looksLikePhone (the page's check for Desktop site mode)", () => {
  const phone = { ua: DESKTOP_SITE, maxTouchPoints: 5, finePointer: false, hover: false, screenWidth: 412, screenHeight: 915, chromium: true };
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

  it("finds a phone claiming to be a Linux computer", () => {
    expect(looksLikePhone(phone)).toBe(true);
    expect(looksLikePhone({ ...phone, screenWidth: 915, screenHeight: 412 })).toBe(true);
    expect(looksLikePhone({ ...phone, ua: WINDOWS })).toBe(true); // browsers whose desktop mode claims Windows
    expect(looksLikePhone({ ...phone, ua: MAC })).toBe(true); // or a Mac, from a Chromium browser
    expect(looksLikePhone({ ...phone, ua: DESKTOP_SITE.replace("Chrome/131.0.0.0 ", "") + " Firefox/132.0", chromium: false })).toBe(true);
  });

  it("leaves an iPhone in desktop mode alone (it also claims to be a Mac)", () => {
    expect(looksLikePhone({ ...phone, ua: MAC, chromium: false, screenWidth: 393, screenHeight: 852 })).toBe(false);
  });

  it("leaves real computers, tablets and normal phone mode alone", () => {
    expect(looksLikePhone({ ...phone, maxTouchPoints: 0, finePointer: true, hover: true, screenWidth: 1920, screenHeight: 1080 })).toBe(false);
    expect(looksLikePhone({ ...phone, ua: WINDOWS, maxTouchPoints: 10, finePointer: true, hover: true, screenWidth: 1280, screenHeight: 800 })).toBe(false); // touch-screen Windows laptop
    expect(looksLikePhone({ ...phone, finePointer: true })).toBe(false); // touch laptop with a trackpad
    expect(looksLikePhone({ ...phone, screenWidth: 800, screenHeight: 1280 })).toBe(false); // tablet
    expect(looksLikePhone({ ...phone, ua: ANDROID_CHROME })).toBe(false); // the server already sees it
    expect(looksLikePhone({ ...phone, ua: IPHONE })).toBe(false);
  });
});
