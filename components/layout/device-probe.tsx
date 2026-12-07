"use client";

import { useEffect } from "react";
import { looksLikePhone, PHONE_COOKIE } from "@/lib/phone-browser";

/**
 * Finds phones in "Desktop site" mode (they claim to be a computer) and leaves a cookie the
 * server reads in lib/phone-browser.ts, so the per-role "app only on phones" rule still applies.
 * On a signed-in page the first find reloads once, so the server can send the person to /app.
 */
export function DeviceProbe() {
  useEffect(() => {
    const phone = looksLikePhone({
      ua: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints ?? 0,
      finePointer: matchMedia("(any-pointer: fine)").matches,
      hover: matchMedia("(any-hover: hover)").matches,
      screenWidth: screen.width,
      screenHeight: screen.height,
      chromium: "userAgentData" in navigator,
    });
    const had = document.cookie.split(/;\s*/).includes(`${PHONE_COOKIE}=phone`);
    if (phone && !had) {
      document.cookie = `${PHONE_COOKIE}=phone; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
      const open = ["/login", "/forgot-password", "/reset-password", "/app", "/privacy"].some((p) => location.pathname === p || location.pathname.startsWith(`${p}/`));
      if (!open) location.reload();
    } else if (!phone && had) {
      document.cookie = `${PHONE_COOKIE}=; path=/; max-age=0; samesite=lax`;
    }
  }, []);
  return null;
}
