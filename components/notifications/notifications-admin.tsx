"use client";

import { Loader2, Trash2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { adminDeleteNotification, adminDeleteNotificationsFor, adminDeleteOldNotifications, type NotificationAdminResult } from "@/lib/actions/notifications";

export interface AdminPerson {
  id: number;
  name: string;
  count: number;
}

export interface AdminNotification {
  id: number;
  title: string;
  body: string;
  when: string;
  read: boolean;
}

type Confirm = { title: string; body: string; action: string; run: () => Promise<NotificationAdminResult> } | null;

const EVERYONE = "all";

/**
 * Admins (Company settings): clear out notifications. Pick a person to see their latest ones and
 * delete one or all of them, or delete everything older than some days (everyone's or theirs).
 */
export function NotificationsAdmin({ people, total, person, items }: { people: AdminPerson[]; total: number; person: AdminPerson | null; items: AdminNotification[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [nav, startNav] = useTransition();
  const [days, setDays] = useState("90");
  const [confirm, setConfirm] = useState<Confirm>(null);

  const pick = (v: string) => {
    const next = new URLSearchParams(searchParams.toString());
    if (v === EVERYONE) next.delete("person");
    else next.set("person", v);
    startNav(() => router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false }));
  };
  const n = Number(days);
  const daysOk = Number.isInteger(n) && n >= 1 && n <= 3650;
  const who = person ? person.name : "everyone";

  return (
    <Panel title="Manage notifications" description={`Only admins see this. ${total} notification${total === 1 ? "" : "s"} across everyone.`}>
      <div className="space-y-5" aria-busy={nav || undefined}>
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="na-person">Whose notifications</Label>
            <Select value={person ? String(person.id) : EVERYONE} onValueChange={pick}>
              <SelectTrigger id="na-person" className="w-full sm:w-72">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={EVERYONE}>Everyone</SelectItem>
                {people.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {p.name} · {p.count}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="na-days">Older than (days)</Label>
            <Input id="na-days" type="number" inputMode="numeric" min={1} max={3650} step={1} value={days} onChange={(e) => setDays(e.target.value)} className="w-28 tabular-nums" />
          </div>
          <Button
            variant="outline"
            disabled={!daysOk}
            onClick={() =>
              setConfirm({
                title: `Delete ${who === "everyone" ? "everyone's" : `${who}'s`} notifications older than ${n} day${n === 1 ? "" : "s"}?`,
                body: "They're removed from the bell and this page for good. The audit log keeps how many were deleted.",
                action: "Delete older ones",
                run: () => adminDeleteOldNotifications(n, person?.id ?? null),
              })
            }
          >
            <Trash2 /> Delete older ones
          </Button>
          {person && person.count > 0 && (
            <Button
              variant="ghost"
              className="text-danger"
              onClick={() =>
                setConfirm({
                  title: `Delete all of ${person.name}'s notifications?`,
                  body: `All ${person.count} are removed from their bell and notifications page for good, read or not.`,
                  action: "Delete all",
                  run: () => adminDeleteNotificationsFor(person.id),
                })
              }
            >
              <Trash2 /> Delete all for {person.name}
            </Button>
          )}
        </div>

        {person && (
          <section aria-label={`${person.name}'s latest notifications`}>
            <h3 className="text-body font-medium text-ink">Latest for {person.name}</h3>
            {items.length === 0 ? (
              <p className="mt-2 text-body text-ink-3">No notifications.</p>
            ) : (
              <ul className="mt-2 divide-y divide-line rounded-lg bg-glass">
                {items.map((it) => (
                  <li key={it.id} className="flex items-start gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="block text-body text-ink">
                        {it.title}
                        {!it.read && <span className="ml-2 text-caption text-ink-3">unread</span>}
                      </span>
                      <span className="block truncate text-caption text-ink-3">{it.body}</span>
                    </span>
                    <span className="shrink-0 text-caption text-ink-3 tabular-nums">{it.when}</span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-danger"
                      aria-label={`Delete "${it.title}"`}
                      onClick={() =>
                        setConfirm({
                          title: "Delete this notification?",
                          body: `"${it.title}" is removed from ${person.name}'s bell for good.`,
                          action: "Delete",
                          run: () => adminDeleteNotification(it.id),
                        })
                      }
                    >
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {person.count > items.length && <p className="mt-2 text-caption text-ink-3 tabular-nums">Showing the latest {items.length} of {person.count}.</p>}
          </section>
        )}
      </div>
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </Panel>
  );
}

function ConfirmDialog({ confirm, onClose }: { confirm: Confirm; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const go = () =>
    confirm &&
    start(async () => {
      setError("");
      const res = await confirm.run();
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      onClose();
      router.refresh();
    });
  return (
    <Dialog open={!!confirm} onOpenChange={(o) => !o && !pending && (setError(""), onClose())}>
      <DialogContent className="sm:max-w-[440px]">
        {confirm && (
          <>
            <DialogHeader>
              <DialogTitle className="text-title-3 text-ink">{confirm.title}</DialogTitle>
              <DialogDescription className="text-body text-ink-2">{confirm.body}</DialogDescription>
            </DialogHeader>
            {error && (
              <p role="alert" className="rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={go} disabled={pending} aria-busy={pending || undefined}>
                {pending && <Loader2 className="animate-spin" />}
                {confirm.action}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
