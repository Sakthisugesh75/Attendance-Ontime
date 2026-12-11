"use client";

import { BellRing, Clock3, Megaphone, NotebookPen, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { LIVE_NOTIFY_EVENT } from "./live-updates";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { dismissPopup, openPopup, pendingPopups, type Nudge, type PendingPopups } from "@/lib/actions/popups";
import { nudgeView } from "@/lib/nudge-copy";
import { istDate } from "@/lib/time";
import { Button } from "@/components/ui/button";
import { Illustration } from "@/components/ui/illustration";
import { cn } from "@/lib/utils";

/** Fired by the punch card after a punch, so the report nudge can show straight after punch-out. */
export const PUNCH_EVENT = "attendance:punched";

const POLL_MS = 2 * 60_000;
const SNOOZE_MIN = 30;
/** Built-in nudges have no notification row; their snooze lives in this browser, per kind and day. */
const nudgeKey = (n: Nudge) => `nudge:${n.kind}:${n.date}`;

type Item = { kind: "notice"; id: number; title: string; body: string; link: string | null; when: string } | { kind: "nudge"; nudge: Nudge };

function nudgeMuted(n: Nudge) {
  try {
    const v = localStorage.getItem(nudgeKey(n));
    return v === "off" || (!!v && Number(v) > Date.now());
  } catch {
    return false;
  }
}
function muteNudge(n: Nudge, until: number | "off") {
  try {
    localStorage.setItem(nudgeKey(n), String(until));
  } catch {
    // Private mode: it simply shows again on the next check.
  }
}

/**
 * Reminders as a pop-up card, wherever the person is in the app: reminders sent by HR or the
 * evening job, plus a built-in nudge to send today's report once the workday is over.
 * Checks every two minutes, when the tab comes back into view, after a punch and on navigation.
 */
export function ReminderPopup() {
  const router = useRouter();
  const pathname = usePathname();
  const [items, setItems] = useState<Item[]>([]);
  const [busy, start] = useTransition();
  const primary = useRef<HTMLButtonElement>(null);
  // The first check waits for the page to load and settle. A modal that opens while the page is
  // still hydrating marks it aria-hidden, which React reports as a hydration mismatch.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Safari only recently gained requestIdleCallback: fall back to a short timer.
    const hasIdle = typeof window.requestIdleCallback === "function";
    let handle = 0;
    const settle = () => {
      handle = hasIdle ? window.requestIdleCallback(() => setReady(true), { timeout: 2000 }) : window.setTimeout(() => setReady(true), 300);
    };
    if (document.readyState === "complete") settle();
    else window.addEventListener("load", settle, { once: true });
    return () => {
      window.removeEventListener("load", settle);
      if (hasIdle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, []);

  const check = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    let data: PendingPopups;
    try {
      data = await pendingPopups();
    } catch {
      return; // offline or signed out: try again on the next tick
    }
    const next: Item[] = data.notices.map((n) => ({ kind: "notice" as const, ...n }));
    // An HR reminder about reports already says it: skip the built-in report nudges then.
    const reportNoticePending = data.notices.some((n) => n.link?.startsWith("/daily-reports"));
    for (const nudge of data.nudges) {
      if (reportNoticePending && (nudge.kind === "report" || nudge.kind === "missed-report")) continue;
      if (!nudgeMuted(nudge)) next.push({ kind: "nudge", nudge });
    }
    setItems(next);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const id = setInterval(check, POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && check();
    const onPunch = () => setTimeout(check, 800);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(PUNCH_EVENT, onPunch);
    window.addEventListener(LIVE_NOTIFY_EVENT, check);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(PUNCH_EVENT, onPunch);
      window.removeEventListener(LIVE_NOTIFY_EVENT, check);
    };
  }, [ready, check]);
  // The first check (once settled) and one per page change.
  useEffect(() => {
    if (ready) check();
  }, [ready, pathname, check]);

  const item = items[0];
  const nudge = item?.kind === "nudge" ? nudgeView(item.nudge, istDate()) : null;
  // Never interrupt the page the pop-up points to (they're already there), or a password change.
  // The punch-out nudge points at the home page, where people mostly are: it shows there anyway.
  const target = nudge ? (nudge.href && nudge.href !== "/dashboard" ? nudge.href.split("?")[0] : null) : item?.kind === "notice" ? item.link?.split("?")[0] : null;
  // "Not punched in" stays off the home page: the punch card there already says it.
  const quiet =
    pathname.startsWith("/change-password") || (!!target && pathname.startsWith(target)) || (item?.kind === "nudge" && item.nudge.kind === "not-in" && pathname.startsWith("/dashboard"));
  const open = !!item && !quiet;
  const drop = () => setItems((list) => list.slice(1));

  const act = (what: "open" | "later" | "dismiss") => {
    if (!item) return;
    drop();
    start(async () => {
      if (item.kind === "nudge") {
        const v = nudgeView(item.nudge, istDate());
        // Dismiss ends it for the day. Open or Later only snooze it: once the report is sent or the
        // fix is asked for, the server stops sending it anyway. The late nudge shows once a day.
        muteNudge(item.nudge, what !== "dismiss" && v.snooze ? Date.now() + SNOOZE_MIN * 60_000 : "off");
        if (what === "open" && v.href) router.push(v.href);
        return;
      }
      if (what === "open") {
        await openPopup(item.id);
        if (item.link) router.push(item.link);
      } else {
        await dismissPopup(item.id, what === "later" ? SNOOZE_MIN : undefined);
      }
    });
  };

  const view = nudge
    ? { icon: NotebookPen, ...nudge }
    : item?.kind !== "notice"
      ? null
      : item.link?.startsWith("/announcements")
        ? {
            icon: Megaphone,
            eyebrow: `${item.title.startsWith("Updated:") ? "Announcement updated" : "New announcement"} · ${item.when}`,
            title: item.title.replace(/^(📣\s*|Updated:\s*)/u, ""),
            body: item.body,
            cta: "Read announcement",
          }
        : item
          ? {
              icon: item.link?.startsWith("/daily-reports") ? NotebookPen : BellRing,
              eyebrow: `Reminder · ${item.when}`,
              title: item.title,
              body: item.body,
              cta: item.link?.startsWith("/daily-reports") ? "Write report now" : item.link ? "Open" : "Got it",
            }
          : null;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && act("dismiss")}>
      {view && (
        <DialogContent
          showCloseButton={false}
          // Focus the main action (Enter = do it), not the close button.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            primary.current?.focus();
          }}
          className={cn(
            "gap-0 overflow-hidden rounded-xl border-line bg-raised p-0 shadow-lg sm:max-w-[440px]",
            // Phones: a card anchored to the bottom, within thumb reach, clear of the home indicator.
            "max-sm:top-auto max-sm:bottom-[max(1rem,var(--inset-bottom))] max-sm:translate-y-0",
          )}
        >
          <div className="relative px-6 pt-6">
            <button
              type="button"
              onClick={() => act("dismiss")}
              aria-label="Dismiss reminder"
              className="absolute top-3 right-3 grid size-11 place-items-center rounded-md text-ink-3 transition-colors duration-[120ms] outline-none hover:bg-sunken hover:text-ink focus-visible:ring-2 focus-visible:ring-brand md:size-9"
            >
              <X className="size-4" />
            </button>
            {nudge ? (
              <Illustration name={nudge.art} size={72} float />
            ) : (
              <span aria-hidden className="relative grid size-12 place-items-center rounded-full bg-sunken text-ink-2">
                <view.icon className="size-6 origin-top animate-[ring_1.6s_ease-in-out_2]" />
                <span className="absolute top-0 right-0 size-3 rounded-full bg-danger ring-2 ring-raised" />
              </span>
            )}
            <p className="mt-4 text-caption text-ink-3 tabular-nums">{view.eyebrow}</p>
            <DialogTitle className="mt-1 pr-8 text-title-3 text-ink">{view.title}</DialogTitle>
          </div>

          <div className="px-6 pt-2 pb-6">
            <DialogDescription className="text-body whitespace-pre-line text-ink-2">{view.body}</DialogDescription>
            <div className="mt-6 flex flex-col gap-2">
              <Button ref={primary} type="button" size="lg" disabled={busy} aria-busy={busy} onClick={() => act("open")} className="w-full md:h-11">
                {view.cta}
              </Button>
              {nudge?.alt && (
                <Button asChild variant="outline" className="h-11 w-full">
                  <Link href={nudge.alt.href} onClick={() => act("dismiss")}>
                    {nudge.alt.label}
                  </Link>
                </Button>
              )}
              <div className={cn("grid gap-2", !nudge || nudge.snooze ? "grid-cols-2" : "grid-cols-1")}>
                {(!nudge || nudge.snooze) && (
                  <Button type="button" variant="outline" disabled={busy} onClick={() => act("later")} className="h-11">
                    <Clock3 /> In {SNOOZE_MIN} min
                  </Button>
                )}
                <Button type="button" variant="ghost" disabled={busy} onClick={() => act("dismiss")} className="h-11">
                  Dismiss
                </Button>
              </div>
            </div>
            {items.length > 1 && <p className="mt-4 text-center text-caption text-ink-3 tabular-nums">{items.length - 1} more reminder{items.length > 2 ? "s" : ""} after this</p>}
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
