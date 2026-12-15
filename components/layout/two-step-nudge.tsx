"use client";

import { ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";

/**
 * Dashboard card for admins whose two-step sign-in is off: Sign-in security only lives in the
 * account menu, so most never find it. Each admin still decides (it's their own choice); "Not now"
 * hides the card for 30 days on this browser.
 */

const KEY = "two-step-card-hidden-until";
const DAYS = 30;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const hidden = () => {
  try {
    return Number(localStorage.getItem(KEY) ?? 0) > Date.now();
  } catch {
    return false;
  }
};

/** Whether the card is on screen (other dashboard suggestions wait their turn: one card at a time). */
export function useTwoStepNudgeShown(show: boolean): boolean {
  const pathname = usePathname();
  // Hidden on the server and the first render (localStorage is only in the browser): no flash, no mismatch.
  const dismissed = useSyncExternalStore(subscribe, hidden, () => true);
  return show && pathname === "/dashboard" && !dismissed;
}

export function TwoStepNudge({ show }: { show: boolean }) {
  const shown = useTwoStepNudgeShown(show);
  if (!shown) return null;

  const hide = () => {
    try {
      localStorage.setItem(KEY, String(Date.now() + DAYS * 86_400_000));
    } catch {
      // Storage blocked: it just comes back next visit.
    }
    listeners.forEach((l) => l());
  };

  return (
    <section aria-labelledby="two-step-nudge-title" className="rise mb-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl bg-surface p-4 shadow-card sm:p-5 lg:mb-8">
      <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-glass text-ink-2">
        <ShieldCheck className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 id="two-step-nudge-title" className="text-title-3 text-ink">
          Protect your admin account with two-step sign-in
        </h2>
        <p className="text-body text-ink-2">After your password, a code from an app on your phone. Someone who learns your password still can&apos;t get in. Takes about a minute.</p>
      </div>
      <div className="flex items-center gap-2">
        <Button asChild variant="outline">
          <Link href="/security">
            <ShieldCheck aria-hidden /> Set it up
          </Link>
        </Button>
        <Button variant="ghost" size="icon" aria-label="Not now (hide for 30 days)" title="Not now" onClick={hide}>
          <X />
        </Button>
      </div>
    </section>
  );
}
