"use client";

import { Flame, PartyPopper } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Illustration } from "@/components/ui/illustration";
import { cn } from "@/lib/utils";

/** Set right after a successful send; the thank-you card plays the celebration once. */
const flagKey = (date: string) => `report-celebrate:${date}`;

export function markJustSent(date: string) {
  try {
    sessionStorage.setItem(flagKey(date), String(Date.now()));
  } catch {
    // Private mode: no celebration, nothing breaks.
  }
}

/** True once, within 15 s of the send (so revisiting the page later stays calm). */
function takeJustSent(date: string): boolean {
  try {
    const v = Number(sessionStorage.getItem(flagKey(date)));
    sessionStorage.removeItem(flagKey(date));
    return !!v && Date.now() - v < 15_000;
  } catch {
    return false;
  }
}

/** Confetti only in the app's own colours (DESIGN.md): butter, the canvas lights and ink. */
const COLORS = ["var(--ad-mint)", "var(--ad-canvas-glow)", "var(--ad-glow-2)", "var(--ad-glow-3)", "var(--ad-brand)"];

export type Piece = { id: number; x: number; y: number; r: number; d: number; color: string; w: number; h: number; round: boolean };

export function burst(count: number, spread: number, seed: number): Piece[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
    const dist = spread * (0.55 + Math.random() * 0.6);
    return {
      id: seed + i,
      x: Math.cos(angle) * dist,
      // Mostly up and out, then a little gravity.
      y: Math.sin(angle) * dist * 0.7 + 30 + Math.random() * 30,
      r: (Math.random() - 0.5) * 720,
      d: 0.9 + Math.random() * 0.6,
      color: COLORS[i % COLORS.length]!,
      w: 5 + Math.random() * 5,
      h: 8 + Math.random() * 6,
      round: i % 3 === 0,
    };
  });
}

/**
 * The thumbs-up on the "Thanks for the report" card. Right after sending it pops in with a burst
 * of confetti; hovering or tapping it gives another little high-five. Decorative only (the words
 * on the card say everything), so it isn't a button and screen readers skip it.
 */
export function CelebrationArt({ date }: { date: string }) {
  const [play, setPlay] = useState(false);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [wiggling, setWiggling] = useState(false);
  const seed = useRef(100);
  const clear = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Before the first paint, so the art doesn't show and then jump into its pop.
  useLayoutEffect(() => {
    if (!takeJustSent(date)) return;
    setPlay(true);
    setPieces(burst(28, 120, 0));
  }, [date]);

  useEffect(() => {
    if (!pieces.length) return;
    clearTimeout(clear.current);
    clear.current = setTimeout(() => setPieces([]), 1700);
    return () => clearTimeout(clear.current);
  }, [pieces]);

  const highFive = () => {
    if (wiggling) return;
    setWiggling(true);
    seed.current += 100;
    setPieces(burst(14, 80, seed.current));
    navigator.vibrate?.(15);
  };

  return (
    <span aria-hidden className="relative grid size-14 shrink-0 place-items-center" onPointerEnter={(e) => e.pointerType === "mouse" && highFive()} onPointerDown={highFive}>
      <span className={cn("block", play && "pop-in", wiggling && "wiggle")} onAnimationEnd={(e) => e.animationName === "wiggle" && setWiggling(false)}>
        <Illustration name="thumbs" size={56} />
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
    </span>
  );
}

/** "3-day streak" and the strip's sent / due (the last 8 days, as above), with the butter bar filling in. */
export function ReportStreak({ streak, weekSent, weekDue }: { streak: number; weekSent: number; weekDue: number }) {
  const perfect = weekDue > 0 && weekSent >= weekDue;
  const pct = weekDue ? Math.min(100, Math.round((weekSent * 100) / weekDue)) : 0;
  return (
    <div className="rise mt-3 flex flex-wrap items-center gap-x-4 gap-y-2" style={{ "--i": 2 } as React.CSSProperties} data-testid="report-streak">
      {streak >= 2 && (
        <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-butter px-3 text-caption font-medium text-on-butter tabular-nums">
          <Flame aria-hidden className="size-3.5" /> {streak}-day streak
        </span>
      )}
      {weekDue > 0 && (
        <span className="flex min-w-48 flex-1 items-center gap-3 sm:max-w-72">
          <span className="h-2 flex-1 overflow-hidden rounded-full bg-sunken" aria-hidden>
            <span className="grow-x block h-full rounded-full bg-butter" style={{ width: `${pct}%` }} />
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-caption text-ink-2 tabular-nums">
            {perfect ? (
              <>
                <PartyPopper aria-hidden className="size-3.5" /> All caught up!
              </>
            ) : (
              `${weekSent} of ${weekDue} sent`
            )}
          </span>
        </span>
      )}
    </div>
  );
}
