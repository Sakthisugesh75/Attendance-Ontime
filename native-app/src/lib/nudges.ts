import type { ArtName } from "@/components/ui/illustration";
import { addDays, dateLabel, duration, WEEKDAYS, weekday } from "./format";
import type { Nudge } from "./types";

/**
 * The website's reminder wording (lib/nudge-copy.ts): light and kind, never mocking. The line
 * changes from day to day but stays the same all day. `route` is the app screen to open.
 */
export interface NudgeView {
  art: ArtName;
  eyebrow: string;
  title: string;
  body: string;
  cta: string | null;
  route: string | null;
}

function pick<T>(lines: readonly T[], seed: string): T {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return lines[h % lines.length]!;
}

const dayLabel = (date: string, today: string) => (date === today ? "today" : date === addDays(today, -1) ? "yesterday" : `on ${WEEKDAYS[weekday(date)]}, ${dateLabel(date).slice(0, 6)}`);

const NOT_IN = ["Rise and shine?", "Your desk is wondering where you are", "The day started without you"] as const;
const LATE = ["The snail beat you today", "Fashionably late?", "Traffic, alarm or the snooze button?", "Good morning, eventually"] as const;
const LATE_CLOSERS = ["Happens to the best of us. Tomorrow, let's beat the snail.", "No lecture, just a heads-up. Tomorrow is a fresh start.", "Your alarm clock owes you an apology. See you on time tomorrow."] as const;
const STILL_IN = ["Still here, night owl?", "Did the office adopt you?", "Your shift went home. Did you?"] as const;
const MISSED_OUT = ["Did you sleep at your desk?", "You came in, but never left", "A punch-out went missing"] as const;
const REPORT = ["Your report is feeling lonely", "Dear diary: today I…", "One minute, three lines, done", "Before you vanish: today's report"] as const;

export function nudgeView(n: Nudge, today: string): NudgeView {
  const seed = `${n.kind}:${n.date}`;
  switch (n.kind) {
    case "not-in":
      return { art: "alarm", eyebrow: `Shift started ${duration(n.minutesIn)} ago`, title: pick(NOT_IN, seed), body: "You haven't punched in yet. Working from home or off today? Ask for it so the day isn't marked absent.", cta: "Ask for leave or WFH", route: "/requests/new?type=LEAVE" };
    case "late":
      return { art: "snail", eyebrow: `Late today · in at ${n.at}`, title: pick(LATE, seed), body: `You punched in at ${n.at}, ${duration(n.minutes)} after the late mark. ${pick(LATE_CLOSERS, seed)}`, cta: "Explain with a permission", route: "/requests/new?type=PERMISSION" };
    case "still-in":
      return { art: "moon", eyebrow: `Shift ended ${duration(n.minutesOver)} ago`, title: pick(STILL_IN, seed), body: "You're still punched in. If you've already left, punch out now so today's hours add up.", cta: null, route: null };
    case "missed-out":
      return { art: "zzz", eyebrow: `No punch-out · ${dateLabel(n.date)}`, title: pick(MISSED_OUT, seed), body: `You punched in ${dayLabel(n.date, today)} but never punched out, so that day can't count yet. Ask for a punch fix and say when you left.`, cta: "Fix my punch", route: `/requests/new?type=REGULARIZATION&date=${n.date}` };
    case "report":
      return { art: "memo", eyebrow: `Daily report · ${dateLabel(n.date)}`, title: pick(REPORT, seed), body: "Note what you worked on, tomorrow's plan and anything blocking you. It takes a minute.", cta: "Write report now", route: `/reports?date=${n.date}` };
    case "missed-report":
      return {
        art: "memo",
        eyebrow: `Daily report · ${dateLabel(n.date)}`,
        title: dayLabel(n.date, today) === "yesterday" ? "Yesterday's report went on holiday" : "A report went missing",
        body: n.count > 1 ? `${n.count} working days this week have no report. You can still write them for up to a week.` : `There's no report for ${dayLabel(n.date, today)}. You can still write it for up to a week.`,
        cta: "Write it now",
        route: `/reports?date=${n.date}`,
      };
  }
}
