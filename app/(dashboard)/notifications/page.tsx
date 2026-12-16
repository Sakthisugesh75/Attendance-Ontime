import { BellOff } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/layout/page-header";
import { prisma } from "@/lib/prisma";
import { NotificationsAdmin } from "@/components/notifications/notifications-admin";
import { hasPermission, requireUser } from "@/lib/session";
import { addDays, formatDate, formatTime, istDate } from "@/lib/time";
import { MarkAllReadButton, NotificationsList, NotificationsPager, type NotificationGroup } from "./notifications-list";

export const metadata = { title: "Notifications" };

const PAGE_SIZE = 25;

/** Admins' "Manage notifications" panel: people who have notifications, and the picked person's latest. */
async function adminData(personId: number) {
  const [counts, total] = await Promise.all([prisma.notification.groupBy({ by: ["userId"], _count: { _all: true } }), prisma.notification.count()]);
  const users = await prisma.user.findMany({
    where: { id: { in: counts.map((c) => c.userId) } },
    select: { id: true, name: true, email: true, employee: { select: { fullName: true } } },
  });
  const countOf = new Map(counts.map((c) => [c.userId, c._count._all]));
  const people = users
    .map((u) => ({ id: u.id, name: u.employee?.fullName || u.name || u.email || `User ${u.id}`, count: countOf.get(u.id) ?? 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const person = people.find((p) => p.id === personId) ?? null;
  const items = person
    ? (await prisma.notification.findMany({ where: { userId: person.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20 })).map((n) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        when: `${formatDate(istDate(n.createdAt))}, ${formatTime(n.createdAt)}`,
        read: n.readAt !== null,
      }))
    : [];
  return { people, total, person, items };
}

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const requested = Math.max(1, Math.min(10_000, Number.parseInt(sp.page ?? "1", 10) || 1));

  const [total, unread] = await Promise.all([
    prisma.notification.count({ where: { userId: user.id } }),
    prisma.notification.count({ where: { userId: user.id, readAt: null } }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requested, pageCount);
  const rows = await prisma.notification.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });

  // Group by IST day: "Today", "Yesterday", "02 Nov 2026"
  const today = istDate();
  const yesterday = addDays(today, -1);
  const groups: NotificationGroup[] = [];
  for (const n of rows) {
    const day = istDate(n.createdAt);
    const label = day === today ? "Today" : day === yesterday ? "Yesterday" : formatDate(day);
    let g = groups.at(-1);
    if (!g || g.label !== label) groups.push((g = { label, items: [] }));
    g.items.push({ id: n.id, title: n.title, body: n.body, link: n.link, read: n.readAt !== null, when: formatTime(n.createdAt) });
  }

  const admin = hasPermission(user, "settings.manage") ? await adminData(Number(sp.person)) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description={total ? `${total} in total · ${unread ? `${unread} unread` : "all read"}` : "Approvals, reminders and daily summaries land here."}
        actions={unread > 0 ? <MarkAllReadButton /> : undefined}
      />
      {admin && <NotificationsAdmin {...admin} />}
      <Panel bodyClassName="p-0">
        {total === 0 ? (
          <EmptyState icon={BellOff} art="bell" title="No notifications yet">
            You&apos;ll see request updates, missing punch-out reminders and daily summaries here.
          </EmptyState>
        ) : (
          <>
            <NotificationsList groups={groups} />
            {pageCount > 1 && <NotificationsPager page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />}
          </>
        )}
      </Panel>
    </div>
  );
}
