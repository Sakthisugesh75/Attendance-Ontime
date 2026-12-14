"use client";

import { useEffect } from "react";
import { isNativeApp } from "@/lib/native";

/**
 * In production, registers /sw.js so the site opens offline in browsers. Skipped inside the native app.
 *
 * Anywhere else (the dev server), it does the opposite: it removes any service worker and its caches.
 * `npm run prod` / `npm run start` serve a production build on the SAME port as `npm run dev` (6001),
 * so a service worker registered during a production run keeps controlling the dev site afterwards and
 * serves stale cached chunks — the Turbopack "module factory is not available" error that survives
 * server restarts and reloads. Tearing it down here on every dev load stops that for good.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator) || isNativeApp()) return;
    if (process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch((err) => console.warn("Service worker registration failed", err));
      return;
    }
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .then(() => ("caches" in window ? caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))) : undefined))
      .catch(() => {});
  }, []);
  return null;
}
