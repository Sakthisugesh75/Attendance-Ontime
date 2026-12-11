import type { ArtName } from "@/components/ui/illustration";

/**
 * "Moments": the short animated cards that mark a step (signed in, punched in late, report sent,
 * request approved, task done …). This file only decides the words and the picture; the card and
 * its motion live in components/moments. Pure, so it is unit-tested.
 */
export type MomentKind =
  | "welcome"
  | "goodbye"
  | "late"
  | "ontime"
  | "early"
  | "punchout"
  | "report"
  | "approved"
  | "rejected"
  | "task-new"
  | "task-update"
  | "task-done"
  | "news";

export interface Moment {
  kind: MomentKind;
  title: string;
  body?: string;
  art: ArtName;
  /** A burst of confetti from the picture (good news only). */
  confetti?: boolean;
  /** Optional "Open" link on the card. */
  href?: string;
}

/** Picks one line; `seed` makes it repeatable in tests (defaults to random). */
function pick<T>(items: readonly T[], seed = Math.random()): T {
  return items[Math.floor(seed * items.length) % items.length]!;
}

/** IST wall clock of an instant: hour 0–23 and weekday 0 (Sunday) – 6. */
export function istClock(at: Date): { hour: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(at);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.find((p) => p.type === "weekday")?.value ?? "Sun");
  return { hour, weekday };
}

/** Right after signing in: a greeting for the time of day, with a few ways of saying it. */
export function welcomeMoment(firstName: string, at: Date = new Date(), seed?: number): Moment {
  const { hour, weekday } = istClock(at);
  const name = firstName.trim() || "there";
  const warm = ["Welcome back.", "Good to see you again.", "Let's make today count.", "Everything is ready for you."];
  if (hour < 6) return { kind: "welcome", art: "alarm", title: `Up early, ${name}`, body: "The day is all yours. Punch in when you start." };
  if (hour < 12) {
    if (weekday === 1) return { kind: "welcome", art: "wave", title: `Happy Monday, ${name}`, body: "A fresh week starts now." };
    if (weekday === 5) return { kind: "welcome", art: "wave", title: `Happy Friday, ${name}`, body: "The weekend is almost here." };
    return { kind: "welcome", art: "wave", title: pick([`Good morning, ${name}`, `Morning, ${name}`, `Hello, ${name}`], seed), body: pick(warm, seed) };
  }
  if (hour < 17) return { kind: "welcome", art: "sun", title: pick([`Good afternoon, ${name}`, `Hi again, ${name}`], seed), body: pick(warm, seed) };
  if (hour < 21) return { kind: "welcome", art: "moon", title: `Good evening, ${name}`, body: pick(["Wrapping up the day?", ...warm], seed) };
  return { kind: "welcome", art: "moon", title: `Working late, ${name}?`, body: "Don't forget to punch out when you're done." };
}

/** After signing out. */
export function goodbyeMoment(at: Date = new Date()): Moment {
  const { hour, weekday } = istClock(at);
  if (weekday === 5 && hour >= 15) return { kind: "goodbye", art: "party", title: "Signed out. Have a great weekend", body: "See you on Monday." };
  if (hour < 12) return { kind: "goodbye", art: "wave", title: "Signed out", body: "Have a good day." };
  if (hour < 17) return { kind: "goodbye", art: "wave", title: "Signed out", body: "See you soon." };
  return { kind: "goodbye", art: "moon", title: "Signed out. Good night", body: "Rest well, see you tomorrow." };
}

/**
 * Right after punching in. Minutes are since IST midnight; `lateAfter` is shift start + grace,
 * and late minutes count from the shift start (as on the register). No shift: a plain "on time".
 */
export function punchInMoment(nowMin: number, shiftStart: number | null, lateAfter: number | null, seed?: number): Moment {
  if (shiftStart !== null && lateAfter !== null && nowMin > lateAfter) {
    const by = nowMin - shiftStart;
    const span = by >= 60 ? `${Math.floor(by / 60)}h ${by % 60}m` : `${by} min`;
    return { kind: "late", art: "snail", title: `Punched in, ${span} late`, body: pick(["It happens. The day is still yours.", "You're in now, that's what counts.", "Settle in; tomorrow's a fresh start."], seed) };
  }
  if (shiftStart !== null && nowMin <= shiftStart - 15) return { kind: "early", art: "rocket", title: "Early bird!", body: "Punched in well before your shift.", confetti: true };
  return { kind: "ontime", art: "check", title: "Punched in on time", body: pick(["Have a great day.", "Nicely done. Have a good one.", "Right on schedule."], seed), confetti: true };
}

/** Right after punching out. `target` is the minutes the shift asks for (0: unknown). */
export function punchOutMoment(workedMin: number, target: number): Moment {
  const h = Math.floor(workedMin / 60);
  const span = h ? `${h}h ${workedMin % 60}m` : `${workedMin} min`;
  if (target > 0 && workedMin < target) return { kind: "punchout", art: "moon", title: "Punched out", body: `${span} today. Get some rest.` };
  return { kind: "punchout", art: "thumbs", title: "Done for today!", body: `${span} worked. Great effort.`, confetti: true };
}

/** Daily report sent. */
export function reportMoment(streak: number): Moment {
  return {
    kind: "report",
    art: "memo",
    title: "Report sent",
    body: streak >= 2 ? `That's a ${streak}-day streak. Keep it going!` : "Thanks for keeping everyone in the loop.",
    confetti: true,
  };
}

/** The approver's own Approve / Reject click. */
export function decisionMoment(approved: boolean, who?: string): Moment {
  return approved
    ? { kind: "approved", art: "check", title: "Approved", body: who ? `${who} will be told right away.` : "They'll be told right away.", confetti: true }
    : { kind: "rejected", art: "clipboard", title: "Rejected", body: who ? `${who} will see your comment.` : "They'll see your comment." };
}

/** The person moving a task to another stage. */
export function taskStageMoment(stageName: string, done: boolean): Moment {
  return done
    ? { kind: "task-done", art: "thumbs", title: "Task done!", body: "Nicely finished. The person who gave it is told.", confetti: true }
    : { kind: "task-update", art: "clipboard", title: `Moved to ${stageName}`, body: "Progress saved." };
}

/** Giving a task. */
export function taskGivenMoment(assignee: string | null): Moment {
  return { kind: "task-new", art: "clipboard", title: "Task assigned", body: assignee ? `${assignee} has been told.` : "It's on the list." };
}

/**
 * A new notification that deserves more than the bell dot: a decision on your request, a new
 * task, a finished task, an announcement. Anything else returns null (the bell is enough).
 */
export function notificationMoment(n: { title: string; body?: string | null; link?: string | null }): Moment | null {
  const t = n.title;
  const href = n.link ?? undefined;
  const first = n.body?.split("\n")[0];
  if (/^Cancellation approved/i.test(t)) return { kind: "approved", art: "check", title: t, body: first, href };
  if (/request approved by .+waiting for an admin/i.test(t)) return { kind: "approved", art: "hourglass", title: "One approval down", body: t, href };
  if (/request approved$/i.test(t)) return { kind: "approved", art: "party", title: t.replace(/request approved$/i, "approved!"), body: first, confetti: true, href };
  if (/request rejected$|^Cancellation declined/i.test(t)) return { kind: "rejected", art: "clipboard", title: t, body: first, href };
  if (/^New task: /i.test(t)) return { kind: "task-new", art: "clipboard", title: "New task for you", body: t.replace(/^New task: /i, ""), href };
  if (/^Task done: /i.test(t)) return { kind: "task-done", art: "thumbs", title: "Task finished", body: t.replace(/^Task done: /i, ""), confetti: true, href };
  if (/^Expense claim paid$/i.test(t)) return { kind: "approved", art: "party", title: "Expense claim paid", body: first, confetti: true, href };
  if (/was reviewed$/i.test(t)) return { kind: "news", art: "memo", title: t, body: first, href };
  if (/payslip .* is ready$/i.test(t)) return { kind: "news", art: "party", title: t, body: first, href };
  return null;
}
