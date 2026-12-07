/**
 * Words for the built-in reminder pop-ups (late, still punched in, missed punch-out, reports).
 * Light and kind, never mocking; no emoji (DESIGN.md). The line changes from day to day, but
 * stays the same all day, so a snoozed pop-up doesn't come back with a different joke.
 */
import type { ArtName } from "@/components/ui/illustration";
import type { Nudge } from "@/lib/actions/popups";
import { addDays, formatDate, formatDuration, WEEKDAYS, weekdayOf } from "@/lib/time";

export interface NudgeView {
  art: ArtName;
  eyebrow: string;
  title: string;
  body: string;
  cta: string;
  /** Where the main button goes; null = just close */
  href: string | null;
  /** Optional second way out, e.g. "Explain with a permission" */
  alt?: { label: string; href: string };
  /** Offer "In 30 min" (otherwise only Dismiss) */
  snooze: boolean;
}

/** Same pick for the same day and kind. */
export function pick<T>(lines: readonly T[], seed: string): T {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return lines[h % lines.length]!;
}

const dayLabel = (date: string, today: string) =>
  date === today ? "today" : date === addDays(today, -1) ? "yesterday" : `on ${WEEKDAYS[weekdayOf(date)]}, ${formatDate(date).slice(0, 6)}`;

const NOT_IN_TITLES = ["Rise and shine?", "Your desk is wondering where you are", "The day started without you"] as const;

const LATE_TITLES = ["The snail beat you today", "Fashionably late?", "Traffic, alarm or the snooze button?", "Good morning, eventually"] as const;
const LATE_CLOSERS = [
  "Happens to the best of us. Tomorrow, let's beat the snail.",
  "No lecture, just a heads-up. Tomorrow is a fresh start.",
  "Your alarm clock owes you an apology. See you on time tomorrow.",
] as const;

const STILL_IN_TITLES = ["Still here, night owl?", "Did the office adopt you?", "Your shift went home. Did you?"] as const;

const MISSED_OUT_TITLES = ["Did you sleep at your desk?", "You came in, but never left", "A punch-out went missing"] as const;

const REPORT_TITLES = ["Your report is feeling lonely", "Dear diary: today I…", "One minute, three lines, done", "Before you vanish: today's report"] as const;

export function nudgeView(n: Nudge, today: string): NudgeView {
  const seed = `${n.kind}:${n.date}`;
  switch (n.kind) {
    case "not-in":
      return {
        art: "alarm",
        eyebrow: `Shift started ${formatDuration(n.minutesIn)} ago`,
        title: pick(NOT_IN_TITLES, seed),
        body: "You haven't punched in yet. On your way? Punch in when you arrive. Working from home or off today? Ask for it so the day isn't marked absent.",
        cta: "Punch in now",
        href: "/dashboard",
        alt: { label: "Ask for leave or WFH", href: "/requests?new=LEAVE" },
        snooze: true,
      };
    case "late":
      return {
        art: "snail",
        eyebrow: `Late today · in at ${n.at}`,
        title: pick(LATE_TITLES, seed),
        body: `You punched in at ${n.at}, ${formatDuration(n.minutes)} after the late mark. ${pick(LATE_CLOSERS, seed)}`,
        cta: "Deal, on time tomorrow",
        href: null,
        alt: { label: "Explain with a permission", href: "/requests?new=PERMISSION" },
        snooze: false,
      };
    case "still-in":
      return {
        art: "moon",
        eyebrow: `Shift ended ${formatDuration(n.minutesOver)} ago`,
        title: pick(STILL_IN_TITLES, seed),
        body: "You're still punched in. If you've already left, punch out now so today's hours add up. Still working? Carry on, we'll check again later.",
        cta: "Punch out now",
        href: "/dashboard",
        snooze: true,
      };
    case "missed-out":
      return {
        art: "zzz",
        eyebrow: `No punch-out · ${formatDate(n.date)}`,
        title: pick(MISSED_OUT_TITLES, seed),
        body: `You punched in ${dayLabel(n.date, today)} but never punched out, so that day can't count yet. Ask for a punch fix and say when you left.`,
        cta: "Fix my punch",
        href: `/requests?new=REGULARIZATION&date=${n.date}`,
        snooze: true,
      };
    case "report":
      return {
        art: "memo",
        eyebrow: `Daily report · ${formatDate(n.date)}`,
        title: pick(REPORT_TITLES, seed),
        body: n.punchedOut
          ? "You've punched out. Before you go, note what you worked on, tomorrow's plan and anything blocking you. It takes a minute."
          : "Your shift is over. Note what you worked on, tomorrow's plan and anything blocking you. It takes a minute.",
        cta: "Write report now",
        href: "/daily-reports?view=mine",
        snooze: true,
      };
    case "missed-report":
      return {
        art: "memo",
        eyebrow: `Daily report · ${formatDate(n.date)}`,
        title: dayLabel(n.date, today) === "yesterday" ? "Yesterday's report went on holiday" : "A report went missing",
        body:
          n.count > 1
            ? `${n.count} working days this week have no report, the latest ${dayLabel(n.date, today)}. You can still write them for up to a week.`
            : `There's no report for ${dayLabel(n.date, today)}. You can still write it for up to a week. Two minutes, tops.`,
        cta: "Write it now",
        href: `/daily-reports?view=mine&date=${n.date}`,
        snooze: true,
      };
  }
}
