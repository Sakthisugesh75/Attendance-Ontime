import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { APP_BUILD, currentAccessToken, refresh } from "./api";
import { API_BASE } from "./config";

/**
 * Live updates while the app is open: the server's event stream (GET /api/mobile/v1/live, see the
 * website's lib/live.ts) says which topic changed, and the screens showing it refetch. Only open
 * while the app is in front; in the background push notifications take over.
 *
 * React Native has no EventSource, so this reads the stream with XMLHttpRequest (which hands over
 * the text as it arrives when it has a progress listener).
 */
type Topic = "attendance" | "requests" | "notify";

const TOPIC_KEYS: Record<Topic, string[][]> = {
  attendance: [["today"], ["attendance"]],
  requests: [["requests"], ["request"], ["approvals"], ["today"], ["attendance"]],
  notify: [["notifications"]],
};

// ---- Connected or not: queries poll faster without a live connection ----
let connected = false;
const subscribers = new Set<() => void>();
function setConnected(v: boolean) {
  if (connected === v) return;
  connected = v;
  for (const s of subscribers) s();
}
export function useLiveConnected(): boolean {
  return useSyncExternalStore(
    (cb) => {
      subscribers.add(cb);
      return () => subscribers.delete(cb);
    },
    () => connected,
  );
}

/** Refetch what a change touches (only screens on show refetch now; the rest when next opened). */
export function applyTopics(client: QueryClient, topics: string[]) {
  for (const t of topics) for (const queryKey of TOPIC_KEYS[t as Topic] ?? []) void client.invalidateQueries({ queryKey });
}

/** Parses Server-Sent Events from the text received so far; returns where the next read starts. */
export function readEvents(text: string, from: number, onEvent: (name: string, data: string) => void): number {
  let at = from;
  for (;;) {
    const end = text.indexOf("\n\n", at);
    if (end < 0) return at;
    let name = "message";
    const data: string[] = [];
    for (const line of text.slice(at, end).split("\n")) {
      if (line.startsWith("event:")) name = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    if (data.length) onEvent(name, data.join("\n"));
    at = end + 2;
  }
}

const RETRY_MS = [2_000, 5_000, 10_000, 30_000, 60_000];

/** Keeps the live connection open while `enabled` and the app is in front. */
export function useLiveUpdates(enabled: boolean) {
  const client = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    let xhr: XMLHttpRequest | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    let stopped = false;
    let firstOpen = true;

    const open = async () => {
      retry = null;
      if (stopped || AppState.currentState !== "active") return;
      const token = await currentAccessToken().catch(() => null);
      if (stopped) return;
      if (!token) return later();
      const req = new XMLHttpRequest();
      xhr = req;
      let read = 0;
      req.open("GET", `${API_BASE}/live`);
      req.setRequestHeader("Authorization", `Bearer ${token}`);
      req.setRequestHeader("Accept", "text/event-stream");
      req.setRequestHeader("X-App-Build", APP_BUILD);
      // Set before send(): this is what makes React Native deliver the text as it arrives.
      req.onprogress = () => {
        read = readEvents(req.responseText, read, (name, data) => {
          if (name === "ready") {
            failures = 0;
            setConnected(true);
            // Reconnected: catch up on anything missed meanwhile.
            if (!firstOpen) void client.invalidateQueries();
            firstOpen = false;
          } else if (name === "change") {
            try {
              applyTopics(client, (JSON.parse(data) as { topics: string[] }).topics);
            } catch {
              // a malformed event: ignore it
            }
          }
        });
      };
      req.onloadend = async () => {
        if (xhr === req) xhr = null;
        setConnected(false);
        // Closed on purpose (signed out, or the app went to the background).
        if (stopped || AppState.currentState !== "active") return;
        // The token ran out mid-stream: get a new one, then reconnect.
        if (req.status === 401 && !(await refresh().catch(() => false))) return;
        // The stream ends on its own every few minutes (so a role change applies): reconnect at once.
        if (req.status === 200) {
          failures = 0;
          void open();
          return;
        }
        later();
      };
      req.send();
    };
    const later = () => {
      if (stopped || retry) return;
      retry = setTimeout(open, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
    };
    const close = () => {
      if (retry) clearTimeout(retry);
      retry = null;
      const req = xhr;
      xhr = null;
      req?.abort();
      setConnected(false);
    };

    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        if (!xhr && !retry) {
          firstOpen = false; // coming back: catch up when connected
          void open();
        }
      } else close();
    });
    void open();
    return () => {
      stopped = true;
      sub.remove();
      close();
    };
  }, [enabled, client]);
}
