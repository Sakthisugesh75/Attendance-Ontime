"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Gap between refreshes for team changes (a burst of punches at 9:30 is one refresh). */
const TEAM_GAP_MS = 4_000;
/** A tab back in view after this long refreshes even without news (it may have missed some). */
const STALE_MS = 60_000;
/** Without a working live connection (a host that buffers it), refresh this often while in view. */
const FALLBACK_MS = 60_000;
/** Fired on window when a new notification arrives (the reminder pop-up checks at once). */
export const LIVE_NOTIFY_EVENT = "attendance:live-notify";

/**
 * Keeps the open page current (lib/live.ts): when a punch, request or notification concerns this
 * person, the page re-renders from the server (bell, register, approvals, dashboard). Nothing is
 * sent while the tab is hidden; the page catches up when it comes back. Typing is never interrupted:
 * the refresh waits until the field loses focus.
 */
export function LiveUpdates() {
  const router = useRouter();

  useEffect(() => {
    let last = 0;
    let hiddenAt = 0;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let fallback: ReturnType<typeof setInterval> | null = null;
    let connectedOnce = false;

    const typing = () => {
      const el = document.activeElement;
      return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit"].includes(el.type)) || (el instanceof HTMLElement && el.isContentEditable);
    };
    const refresh = () => {
      timer = null;
      if (document.visibilityState !== "visible") return void (pending = true);
      if (typing()) return void (timer = setTimeout(refresh, 3_000));
      pending = false;
      last = Date.now();
      router.refresh();
    };
    const schedule = (soon: boolean) => {
      if (timer) return;
      const wait = soon ? 600 : Math.max(600, last + TEAM_GAP_MS - Date.now());
      timer = setTimeout(refresh, wait);
    };

    const source = new EventSource("/api/live");
    source.addEventListener("ready", () => {
      if (fallback) clearInterval(fallback);
      fallback = null;
      // Reconnected: anything could have changed meanwhile.
      if (connectedOnce) schedule(true);
      connectedOnce = true;
    });
    source.addEventListener("change", (e) => {
      let topics: string[] = [];
      try {
        topics = (JSON.parse((e as MessageEvent<string>).data) as { topics: string[] }).topics;
      } catch {
        // ignore a malformed event
      }
      if (topics.includes("notify")) window.dispatchEvent(new Event(LIVE_NOTIFY_EVENT));
      schedule(topics.includes("notify"));
    });
    source.addEventListener("error", () => {
      // Signed out (the stream answers 401) or a host that can't keep it open: refresh now and then.
      if (source.readyState === EventSource.CLOSED && !fallback) fallback = setInterval(() => document.visibilityState === "visible" && schedule(false), FALLBACK_MS);
    });

    const onVisibility = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (pending || (hiddenAt && Date.now() - hiddenAt > STALE_MS)) schedule(true);
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      source.close();
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer) clearTimeout(timer);
      if (fallback) clearInterval(fallback);
    };
  }, [router]);

  return null;
}
