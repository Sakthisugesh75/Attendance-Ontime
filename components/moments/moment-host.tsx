"use client";

import { ArrowRight, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { burst, type Piece } from "@/components/daily-reports/report-celebration";
import { Illustration } from "@/components/ui/illustration";
import type { Moment, MomentKind } from "@/lib/moments";
import { cn } from "@/lib/utils";

const EVENT = "ad:moment";
const STORE = "ad:moment-queue";
/** How long a card stays (paused while the pointer is on it). */
const SHOW_MS = 4600;
/** Moments asked for but not yet taken by the host (a page's effects can run before the host listens). */
const pending: Moment[] = [];

/**
 * Shows a moment card. With `persist`, it is also kept for the next page if this one is about to
 * go away (signing in reloads the page); the card clears it once shown.
 */
export function showMoment(moment: Moment, opts: { persist?: boolean } = {}) {
  if (typeof window === "undefined") return;
  if (opts.persist) {
    try {
      sessionStorage.setItem(STORE, JSON.stringify({ at: Date.now(), moment }));
    } catch {
      // Private mode: it still shows on this page.
    }
  }
  pending.push(moment);
  window.dispatchEvent(new Event(EVENT));
}

function takeStored(): Moment | null {
  try {
    const raw = sessionStorage.getItem(STORE);
    sessionStorage.removeItem(STORE);
    if (!raw) return null;
    const { at, moment } = JSON.parse(raw) as { at: number; moment: Moment };
    return Date.now() - at < 20_000 ? moment : null;
  } catch {
    return null;
  }
}

/** The soft halo behind the picture: one tint per kind, from the status palette (DESIGN.md §2.4). */
const HALO: Record<MomentKind, string> = {
  welcome: "bg-butter",
  goodbye: "bg-st-weeklyoff-tint",
  late: "bg-st-late-tint",
  ontime: "bg-st-present-tint",
  early: "bg-butter",
  punchout: "bg-st-present-tint",
  report: "bg-butter",
  approved: "bg-st-present-tint",
  rejected: "bg-st-absent-tint",
  "task-new": "bg-st-holiday-tint",
  "task-update": "bg-st-holiday-tint",
  "task-done": "bg-st-present-tint",
  news: "bg-butter",
};

/** How the picture arrives: waving hello, a slow snail crawl, a ringing alarm, a drop-in … */
const ENTRANCE: Record<MomentKind, string> = {
  welcome: "moment-wave",
  goodbye: "moment-drift",
  late: "moment-crawl",
  ontime: "pop-in",
  early: "moment-launch",
  punchout: "pop-in",
  report: "pop-in",
  approved: "pop-in",
  rejected: "moment-settle",
  "task-new": "moment-drop",
  "task-update": "moment-settle",
  "task-done": "pop-in",
  news: "moment-drop",
};

/**
 * One card at a time near the top of the screen, mounted once in the root layout. It springs in,
 * plays its picture's entrance (with confetti for good news), counts down with a thin butter bar
 * that pauses while the pointer rests on it, and leaves on its own. Tap the picture for another
 * burst; swipe it up, press Esc or the cross to close. A polite live region reads the words out.
 * Under reduced motion the card simply appears and disappears.
 */
export function MomentHost() {
  const [queue, setQueue] = useState<Moment[]>([]);
  const [leaving, setLeaving] = useState(false);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [wiggle, setWiggle] = useState(false);
  const [drag, setDrag] = useState(0);
  const [paused, setPaused] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const remaining = useRef(SHOW_MS);
  const startedAt = useRef(0);
  const dragFrom = useRef<number | null>(null);
  const seed = useRef(1000);
  const current = queue[0] ?? null;

  useEffect(() => {
    const stored = takeStored();
    if (stored) setQueue([stored]);
    // Takes everything asked for so far, including what came before this effect ran.
    const drain = () => {
      const fresh = pending.splice(0);
      if (!fresh.length) return;
      takeStored(); // shown here, so the next page shouldn't repeat it
      setQueue((q) => {
        const next = [...q];
        for (const m of fresh) if (!next.some((x) => x.title === m.title && x.kind === m.kind)) next.push(m);
        return next.slice(-3);
      });
    };
    drain();
    const onMoment = () => drain();
    window.addEventListener(EVENT, onMoment);
    return () => window.removeEventListener(EVENT, onMoment);
  }, []);

  const close = useCallback(() => {
    clearTimeout(timer.current);
    setLeaving(true);
    setTimeout(() => {
      setLeaving(false);
      setDrag(0);
      setPieces([]);
      setQueue((q) => q.slice(1));
    }, 200);
  }, []);

  // A new card: reset the countdown, fire the confetti.
  useEffect(() => {
    if (!current) return;
    remaining.current = SHOW_MS;
    startedAt.current = Date.now();
    timer.current = setTimeout(close, SHOW_MS);
    if (current.confetti) setPieces(burst(30, 130, (seed.current += 100)));
    navigator.vibrate?.(current.kind === "late" ? [10, 60, 10] : 12);
    return () => clearTimeout(timer.current);
  }, [current, close]);

  useEffect(() => {
    if (!pieces.length) return;
    const t = setTimeout(() => setPieces([]), 1800);
    return () => clearTimeout(t);
  }, [pieces]);

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, close]);

  const pause = () => {
    if (paused) return;
    clearTimeout(timer.current);
    remaining.current = Math.max(800, remaining.current - (Date.now() - startedAt.current));
    setPaused(true);
  };
  const resume = () => {
    if (!paused) return;
    startedAt.current = Date.now();
    timer.current = setTimeout(close, remaining.current);
    setPaused(false);
  };

  const highFive = () => {
    if (wiggle) return;
    setWiggle(true);
    setPieces(burst(16, 90, (seed.current += 100)));
    navigator.vibrate?.(15);
  };

  if (!current) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--inset-top)+0.75rem)] z-[65] flex justify-center px-3 sm:top-[calc(var(--inset-top)+1rem)]">
      <div
        key={`${current.kind}:${current.title}`}
        role="status"
        aria-live="polite"
        className={cn(
          "pointer-events-auto relative w-full max-w-[420px] touch-pan-x overflow-hidden rounded-xl bg-raised shadow-lg ring-1 ring-line",
          leaving ? "moment-out" : "moment-in",
        )}
        style={drag ? { transform: `translateY(${drag}px)`, opacity: Math.max(0.3, 1 + drag / 120) } : undefined}
        onPointerEnter={pause}
        onPointerLeave={resume}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("a,button")) return;
          dragFrom.current = e.clientY;
          e.currentTarget.setPointerCapture(e.pointerId);
          pause();
        }}
        onPointerMove={(e) => dragFrom.current !== null && setDrag(Math.min(0, e.clientY - dragFrom.current))}
        onPointerUp={() => {
          const swiped = drag < -40;
          dragFrom.current = null;
          if (swiped) close();
          else {
            setDrag(0);
            resume();
          }
        }}
      >
        <div className="flex items-center gap-4 p-4 pr-12">
          <button type="button" tabIndex={-1} aria-hidden onClick={highFive} className="relative grid size-16 shrink-0 place-items-center">
            <span className={cn("moment-halo absolute inset-0 rounded-full", HALO[current.kind])} />
            <span className={cn("relative block", ENTRANCE[current.kind], wiggle && "wiggle")} onAnimationEnd={(e) => e.animationName === "wiggle" && setWiggle(false)}>
              <Illustration name={current.art} size={52} />
            </span>
            {pieces.length > 0 && (
              <span className="pointer-events-none absolute inset-0 overflow-visible">
                {pieces.map((p) => (
                  <span
                    key={p.id}
                    className="confetti-piece absolute top-1/2 left-1/2"
                    style={
                      {
                        "--x": `${p.x}px`,
                        "--y": `${p.y}px`,
                        "--r": `${p.r}deg`,
                        "--d": `${p.d}s`,
                        width: p.w,
                        height: p.round ? p.w : p.h,
                        marginLeft: -p.w / 2,
                        marginTop: -p.h / 2,
                        background: p.color,
                        borderRadius: p.round ? 9999 : 2,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </span>
            )}
          </button>
          <div className="min-w-0 flex-1">
            <p className="moment-text text-title-3 text-ink">{current.title}</p>
            {current.body && <p className="moment-text mt-0.5 line-clamp-2 text-body text-ink-2 [animation-delay:60ms]">{current.body}</p>}
            {current.href && (
              <Link href={current.href} onClick={close} className="moment-text mt-1.5 inline-flex min-h-8 items-center gap-1 text-label font-medium text-ink underline-offset-4 [animation-delay:120ms] hover:underline">
                Open <ArrowRight aria-hidden className="size-3.5" />
              </Link>
            )}
          </div>
        </div>
        <button type="button" onClick={close} aria-label="Close" className="absolute top-2 right-2 grid size-9 place-items-center rounded-full text-ink-3 transition-colors hover:bg-sunken hover:text-ink">
          <X className="size-4" />
        </button>
        {/* Time left: shrinks from full to nothing, paused with the timer. */}
        <span
          aria-hidden
          key={`bar:${current.title}`}
          className="moment-bar absolute inset-x-0 bottom-0 h-[3px] origin-left bg-butter"
          style={{ animationDuration: `${SHOW_MS}ms`, animationPlayState: paused ? "paused" : "running" }}
        />
      </div>
    </div>
  );
}
