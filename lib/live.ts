import "server-only";
import { can, type Permission } from "@/lib/access/permissions";
import type { LiveTopic, Signal } from "@/lib/live-signal";
import { prisma } from "@/lib/prisma";
import { scopeEmployeeIds, type SessionUser } from "@/lib/session";

/**
 * Live updates for open screens (website and app).
 *
 * Something changes (a punch, a request, a notification): `publish` (lib/live-signal.ts) stores a tiny "what changed"
 * row in LiveEvent. Each server process that has open screens reads new rows every 2 seconds and
 * tells the screens that may see the change, over a Server-Sent Events stream (`liveResponse`).
 * The screens then refetch through their normal, permission-checked routes: the stream carries no
 * data, only which topic changed. Going through the database works when the host runs several
 * server processes, and nothing is read while nobody is connected.
 */
export type { LiveTopic } from "@/lib/live-signal";
export { publish } from "@/lib/live-signal";

interface Listener {
  userId: number;
  employeeId: number | null;
  /** Whose attendance / requests changes this person may see: null = everyone */
  attendance: Set<number> | null;
  requests: Set<number> | null;
  send(topics: LiveTopic[]): void;
}

const POLL_MS = 2_000;
const KEEP_MS = 10 * 60_000;
/** A stream ends after this and the screen reconnects, so a role change or sign-out applies within minutes. */
const STREAM_MS = 5 * 60_000;
const PING_MS = 20_000;
const MAX_LISTENERS = 5_000;

interface Hub {
  listeners: Set<Listener>;
  lastId: number | null;
  poller: ReturnType<typeof setInterval> | null;
  polling: boolean;
  lastSweep: number;
}
// One hub per process (kept across hot reloads in development).
const hub: Hub = ((globalThis as { __liveHub?: Hub }).__liveHub ??= {
  listeners: new Set(),
  lastId: null,
  poller: null,
  polling: false,
  lastSweep: 0,
});

function listen(listener: Listener): () => void {
  if (hub.listeners.size >= MAX_LISTENERS) return () => {};
  hub.listeners.add(listener);
  if (!hub.poller) {
    hub.poller = setInterval(poll, POLL_MS);
    hub.poller.unref?.();
  }
  return () => {
    hub.listeners.delete(listener);
    if (!hub.listeners.size && hub.poller) {
      clearInterval(hub.poller);
      hub.poller = null;
      // Start from "now" next time: nobody was there to tell.
      hub.lastId = null;
    }
  };
}

async function poll() {
  if (hub.polling) return;
  hub.polling = true;
  try {
    if (hub.lastId === null) {
      hub.lastId = (await prisma.liveEvent.aggregate({ _max: { id: true } }))._max.id ?? 0;
      return;
    }
    const rows = await prisma.liveEvent.findMany({ where: { id: { gt: hub.lastId } }, orderBy: { id: "asc" }, take: 2_000, select: { id: true, topic: true, userId: true, employeeId: true } });
    if (rows.length) {
      hub.lastId = rows.at(-1)!.id;
      for (const l of hub.listeners) {
        const topics = new Set<LiveTopic>();
        for (const r of rows) if (concerns(l, r as Signal)) topics.add(r.topic as LiveTopic);
        if (topics.size) l.send([...topics]);
      }
    }
    if (Date.now() - hub.lastSweep > KEEP_MS) {
      hub.lastSweep = Date.now();
      await prisma.liveEvent.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_MS) } } });
    }
  } catch (err) {
    console.error("[live] could not read signals", err);
  } finally {
    hub.polling = false;
  }
}

/** Whether a change is this person's business (exported for tests). */
export function concerns(l: Pick<Listener, "userId" | "employeeId" | "attendance" | "requests">, s: Signal): boolean {
  if (s.topic === "notify") return s.userId === l.userId;
  if (s.employeeId === null) return false;
  if (s.employeeId === l.employeeId) return true;
  const reach = s.topic === "attendance" ? l.attendance : l.requests;
  return reach === null || reach.has(s.employeeId);
}

async function reachFor(user: SessionUser, permission: Permission, everyone: number[] | null): Promise<Set<number> | null> {
  if (!can(user, permission)) return new Set();
  return everyone === null ? null : new Set(everyone);
}

/** The event stream for a signed-in user (website: /api/live, app: /api/mobile/v1/live). */
export async function liveResponse(user: SessionUser, signal: AbortSignal): Promise<Response> {
  const everyone = await scopeEmployeeIds(user);
  const attendance = await reachFor(user, "attendance.view", everyone);
  const requests = await reachFor(user, "requests.approve", everyone);
  const encoder = new TextEncoder();
  let close = () => {};

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let pending = new Set<LiveTopic>();
      let batch: ReturnType<typeof setTimeout> | null = null;
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          close();
        }
      };
      const send = () => {
        batch = null;
        if (!pending.size) return;
        write(`event: change\ndata: ${JSON.stringify({ topics: [...pending] })}\n\n`);
        pending = new Set();
      };
      const off = listen({
        userId: user.id,
        employeeId: user.employeeId,
        attendance,
        requests,
        send(topics) {
          for (const t of topics) pending.add(t);
          batch ??= setTimeout(send, 300);
        },
      });
      const ping = setInterval(() => write(": ping\n\n"), PING_MS);
      const end = setTimeout(() => close(), STREAM_MS);
      close = () => {
        if (closed) return;
        closed = true;
        off();
        clearInterval(ping);
        clearTimeout(end);
        if (batch) clearTimeout(batch);
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      };
      signal.addEventListener("abort", () => close());
      // retry: how long the browser waits before reconnecting. "ready" lets the screen catch up on
      // anything it missed while it wasn't connected.
      write(`retry: 5000\nevent: ready\ndata: {}\n\n`);
    },
    cancel() {
      close();
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform: no compression or buffering on the way, or the events arrive late.
      "Cache-Control": "no-cache, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
