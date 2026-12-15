import type { MusterCell } from "@/lib/reports/muster";
import { STATUS_META } from "@/lib/status";
import { formatClock, formatDate, formatDuration } from "@/lib/time";

/**
 * Punched in but never out, on a day that's already over. A day HR has set a status for (an override)
 * is settled: it isn't counted as a missing punch-out again.
 */
export const missingOut = (c: MusterCell, today: boolean) =>
  c.s === "MISSING_PUNCH_OUT" || (c.s === null && c.in !== null && c.out === null && !today);

/** Days HR has to look at before payroll: absences, late marks, half days and missing punch-outs. */
const PROBLEMS = new Set<string>(["ABSENT", "LATE", "HALF_DAY", "MISSING_PUNCH_OUT"]);
export const isProblem = (c: MusterCell, today: boolean) => (c.s !== null && PROBLEMS.has(c.s)) || missingOut(c, today);

/** Not employed on that day (before joining or after leaving). */
export const outside = (c: MusterCell) => c.s === "NOT_JOINED" || c.s === "EXITED";

/** The accessible name of one person's day: "Anitha Raman, 05 Oct 2026 · Present · 09:40 AM – 06:45 PM · 9h 5m". */
export function describe(name: string, date: string, c: MusterCell, holiday: string | null) {
  const parts = [`${name}, ${formatDate(date)}`];
  if (c.s) parts.push(STATUS_META[c.s].label);
  else if (c.off) parts.push(holiday ?? "Off day");
  else parts.push("No status yet");
  if (c.in !== null) parts.push(`${formatClock(c.in)} – ${c.out !== null ? formatClock(c.out) : "no punch-out"}`);
  if (c.worked) parts.push(formatDuration(c.worked));
  if (c.late) parts.push(`late by ${formatDuration(c.late)}`);
  if (c.edited) parts.push("edited by HR");
  if (c.note) parts.push("has a remark");
  return parts.join(" · ");
}
