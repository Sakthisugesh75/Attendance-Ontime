import "server-only";
import { prisma } from "@/lib/prisma";

/**
 * The publishing half of live updates (lib/live.ts has the streams): announces that something
 * changed. Database only, so cron jobs, scripts and server actions can all use it.
 */
export type LiveTopic = "attendance" | "requests" | "notify";

export type Signal = { topic: LiveTopic; userId: number | null; employeeId: number | null };

interface Outbox {
  queue: Signal[];
  flushing: ReturnType<typeof setTimeout> | null;
}
const hub: Outbox = ((globalThis as { __liveOutbox?: Outbox }).__liveOutbox ??= { queue: [], flushing: null });

/**
 * Announces a change. Never throws and never delays the caller: signals are written together a
 * moment later, so a bulk change (end of day for everyone) is one insert.
 */
export function publish(topic: LiveTopic, who: { userIds?: number[]; employeeIds?: number[] }) {
  for (const userId of new Set(who.userIds ?? [])) hub.queue.push({ topic, userId, employeeId: null });
  for (const employeeId of new Set(who.employeeIds ?? [])) hub.queue.push({ topic, userId: null, employeeId });
  if (!hub.queue.length || hub.flushing) return;
  hub.flushing = setTimeout(flush, 150);
  hub.flushing.unref?.();
}

async function flush() {
  hub.flushing = null;
  const rows = hub.queue.splice(0, hub.queue.length);
  if (!rows.length) return;
  try {
    await prisma.liveEvent.createMany({ data: rows });
  } catch (err) {
    console.error("[live] could not store signals", err);
  }
}
