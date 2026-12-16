"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { actionUser, Forbidden } from "@/lib/session";

export async function markNotificationRead(id: number) {
  const user = await actionUser();
  const parsed = z.number().int().positive().parse(id);
  // Scoped to the caller so nobody can mark someone else's notifications.
  await prisma.notification.updateMany({ where: { id: parsed, userId: user.id, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/", "layout");
}

export async function markAllNotificationsRead() {
  const user = await actionUser();
  await prisma.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/", "layout");
}

// ---- Admin: clear out notifications (settings.manage) -------------------------------

export type NotificationAdminResult = { ok: true; message: string; deleted: number } | { ok: false; error: string };

async function admin<T>(name: string, fn: (actor: Awaited<ReturnType<typeof actionUser>>) => Promise<T>): Promise<T | { ok: false; error: string }> {
  try {
    return await fn(await actionUser("settings.manage"));
  } catch (err) {
    if (err instanceof Forbidden) return { ok: false, error: err.message };
    if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Check the details and try again." };
    console.error(`${name} failed`, err);
    return { ok: false, error: "Something went wrong. Try again." };
  }
}

const idSchema = z.number().int().positive();
const plural = (n: number) => `${n} notification${n === 1 ? "" : "s"}`;
const whoIs = async (userId: number) => {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true, employee: { select: { fullName: true } } } });
  return u ? u.employee?.fullName || u.name || u.email || `User ${userId}` : null;
};
function refresh() {
  revalidatePath("/notifications");
  revalidatePath("/", "layout");
}

/** Deletes one notification (anyone's). */
export async function adminDeleteNotification(id: number): Promise<NotificationAdminResult> {
  return admin("adminDeleteNotification", async (actor) => {
    idSchema.parse(id);
    const n = await prisma.notification.findUnique({ where: { id } });
    if (!n) return { ok: false as const, error: "This notification was already deleted." };
    await prisma.$transaction(async (tx) => {
      await tx.notification.delete({ where: { id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "Notification", entityId: id, before: { userId: n.userId, title: n.title, body: n.body, link: n.link, createdAt: n.createdAt, read: !!n.readAt } }, tx);
    });
    refresh();
    return { ok: true as const, message: "Notification deleted", deleted: 1 };
  });
}

/** Deletes every notification of one person. */
export async function adminDeleteNotificationsFor(userId: number): Promise<NotificationAdminResult> {
  return admin("adminDeleteNotificationsFor", async (actor) => {
    idSchema.parse(userId);
    const name = await whoIs(userId);
    if (!name) return { ok: false as const, error: "This person no longer exists." };
    const deleted = await prisma.$transaction(async (tx) => {
      const r = await tx.notification.deleteMany({ where: { userId } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "Notification", entityId: null, before: { userId, person: name, count: r.count }, after: { scope: "all for one person" } }, tx);
      return r.count;
    });
    refresh();
    return { ok: true as const, message: `${plural(deleted)} deleted for ${name}`, deleted };
  });
}

/** Deletes notifications older than `days` days (everyone's, or one person's). */
export async function adminDeleteOldNotifications(days: number, userId: number | null = null): Promise<NotificationAdminResult> {
  return admin("adminDeleteOldNotifications", async (actor) => {
    const d = z.number({ error: "Enter a number of days" }).int("Enter whole days").min(1, "Enter at least 1 day").max(3650, "Enter at most 3650 days").parse(days);
    if (userId !== null) idSchema.parse(userId);
    const name = userId !== null ? await whoIs(userId) : null;
    if (userId !== null && !name) return { ok: false as const, error: "This person no longer exists." };
    const before = new Date(Date.now() - d * 86_400_000);
    const deleted = await prisma.$transaction(async (tx) => {
      const r = await tx.notification.deleteMany({ where: { createdAt: { lt: before }, ...(userId !== null && { userId }) } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "Notification", entityId: null, before: { count: r.count, olderThanDays: d, createdBefore: before, ...(userId !== null && { userId, person: name }) }, after: { scope: userId !== null ? "older, one person" : "older, everyone" } }, tx);
      return r.count;
    });
    refresh();
    return { ok: true as const, message: deleted ? `${plural(deleted)} older than ${d} day${d === 1 ? "" : "s"} deleted${name ? ` for ${name}` : ""}` : "Nothing that old to delete", deleted };
  });
}
