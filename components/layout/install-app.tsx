"use client";

import { Download, Monitor, Share, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useTwoStepNudgeShown } from "./two-step-nudge";

/**
 * Installing the website as an app (PWA): on Windows it then opens from the Start menu or taskbar
 * in its own window, with a "Punch in / out" shortcut (app/manifest.ts).
 *
 * Chrome / Edge hand over an install prompt ("beforeinstallprompt") when the site can be installed;
 * it is kept for the whole page life so the account menu, the dashboard card and the Get the app page
 * can all offer it. iPhone Safari has no prompt (Share → Add to Home Screen instead).
 */

/** Chrome / Edge / Samsung Internet hand this over when the site can be installed. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let saved: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    saved = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    saved = null;
    notify();
  });
}

const DISMISS_KEY = "install-app-card-hidden-until";
const DISMISS_DAYS = 30;

const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
/** A computer: phones get the Android app instead (Get the app page). */
const isComputer = () => !/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) && window.matchMedia("(pointer: fine)").matches;
const cardDismissed = () => {
  try {
    return Number(localStorage.getItem(DISMISS_KEY) ?? 0) > Date.now();
  } catch {
    return false;
  }
};

/** Packed into one string so React can compare snapshots: prompt, installed, iOS, computer, card hidden. */
const snapshot = () => [saved ? 1 : 0, isStandalone() ? 1 : 0, isIos() ? 1 : 0, isComputer() ? 1 : 0, cardDismissed() ? 1 : 0].join("");
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

function useInstall() {
  // The server (and the first render) know nothing about the browser: nothing to offer yet.
  const s = useSyncExternalStore(subscribe, snapshot, () => "00000");
  const [canPrompt, installed, ios, computer, hidden] = [...s].map((c) => c === "1");
  return {
    /** "prompt" = this browser can install it now; "ios" = Safari, explain Share → Add to Home Screen */
    mode: installed ? null : canPrompt ? ("prompt" as const) : ios ? ("ios" as const) : null,
    computer,
    cardHidden: hidden,
  };
}

/** Shows the browser's own install window; true when the person installed it. */
async function installNow(): Promise<boolean> {
  const event = saved;
  if (!event) return false;
  await event.prompt();
  const { outcome } = await event.userChoice;
  if (outcome === "accepted") {
    saved = null;
    notify();
  }
  return outcome === "accepted";
}

/** "Install app" in the account menu: whenever this browser can install it and it isn't installed. */
export function InstallAppItem() {
  const { mode } = useInstall();
  const [iosHelp, setIosHelp] = useState(false);

  if (!mode) return null;
  if (mode === "ios") {
    return (
      <DropdownMenuItem
        onSelect={(e) => {
          e.preventDefault();
          setIosHelp((v) => !v);
        }}
        className="flex-col items-start gap-1"
      >
        <span className="flex items-center gap-2">
          <Share /> Install app
        </span>
        {iosHelp && <span className="text-caption text-ink-3">In Safari tap Share, then &ldquo;Add to Home Screen&rdquo;.</span>}
      </DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuItem onSelect={() => void installNow()}>
      <Download /> Install app
    </DropdownMenuItem>
  );
}

/**
 * Dashboard card on a computer: tells people the app can be installed (most never open the account
 * menu). Only when the browser can install it, it isn't installed yet, and it wasn't dismissed in
 * the last 30 days.
 */
export function InstallAppCard({ afterTwoStep = false }: { afterTwoStep?: boolean }) {
  const pathname = usePathname();
  const { mode, computer, cardHidden } = useInstall();
  const [busy, setBusy] = useState(false);
  // One suggestion at a time: the two-step card (security) goes first.
  const twoStepShowing = useTwoStepNudgeShown(afterTwoStep);
  if (pathname !== "/dashboard" || mode !== "prompt" || !computer || cardHidden || twoStepShowing) return null;

  const hide = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now() + DISMISS_DAYS * 86_400_000));
    } catch {
      // Storage blocked: it just comes back next visit.
    }
    notify();
  };

  return (
    <section aria-labelledby="install-app-title" className="rise mb-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl bg-surface p-4 shadow-card sm:p-5 lg:mb-8">
      <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-glass text-ink-2">
        <Monitor className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 id="install-app-title" className="text-title-3 text-ink">
          Install Attendance on this computer
        </h2>
        <p className="text-body text-ink-2">Opens in its own window from the Start menu or taskbar, with a Punch in / out shortcut. Same sign-in, nothing else to set up.</p>
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          disabled={busy}
          aria-busy={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await installNow();
            } finally {
              setBusy(false);
            }
          }}
        >
          <Download aria-hidden /> Install
        </Button>
        <Button variant="ghost" size="icon" aria-label="Not now (hide for 30 days)" title="Not now" onClick={hide}>
          <X />
        </Button>
      </div>
    </section>
  );
}

/** Get the app page, "On a computer": the install button, or how to install when the browser can't offer it. */
export function InstallAppButton() {
  const { mode } = useInstall();
  const installed = useSyncExternalStore(subscribe, () => isStandalone(), () => false);
  if (installed) return <p className="text-body text-ink-2">You&apos;re using the installed app.</p>;
  if (mode === "prompt")
    return (
      <Button size="lg" variant="outline" className="h-[52px] w-full text-[15px]" onClick={() => void installNow()}>
        <Download aria-hidden /> Install on this computer
      </Button>
    );
  return (
    <p className="text-body text-ink-2">
      Open this site in Microsoft Edge or Google Chrome on your computer, then choose <span className="font-medium text-ink">Install app</span> in the address bar (or in the
      account menu after signing in). If it&apos;s already installed, find <span className="font-medium text-ink">Attendance</span> in your Start menu.
    </p>
  );
}
