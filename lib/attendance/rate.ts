import type { AttendanceStatus } from "@prisma/client";

/**
 * Attendance percentage, one definition for every screen (muster roll, My day, Insights, the admin
 * overview, the Monthly summary report). Pure: safe in the browser and on the server.
 *
 *   attendance % = attended ÷ working days   (never above 100%)
 *
 * Working day: employed, has a status, and not a holiday or weekly off. "Off" is judged by BOTH the
 *   status and the day itself: work on a holiday / weekly off gets status PRESENT (compute-status.ts),
 *   so a status-only check would count it as a working day, and a flag-only check (the old muster
 *   roll) put it in the top of the fraction but not the bottom, which showed 109% / 120%.
 * Attended on a working day: PRESENT, LATE, PERMISSION, WFH, ON_DUTY and MISSING_PUNCH_OUT (they came
 *   in; the punch-out is fixed later) count 1, HALF_DAY counts ½. LEAVE and ABSENT count 0.
 * Work on an off day is extra, counted on its own (offDayWorked) so it is shown, not lost.
 */

const NOT_A_WORKING_STATUS = new Set<AttendanceStatus>(["HOLIDAY", "WEEKLY_OFF", "NOT_JOINED", "EXITED"]);
const FULL_DAY = new Set<AttendanceStatus>(["PRESENT", "LATE", "PERMISSION", "WFH", "ON_DUTY", "MISSING_PUNCH_OUT"]);

export interface RateDay {
  status: AttendanceStatus | null;
  /** A holiday or weekly off for this person (true even when they worked on it) */
  offDay: boolean;
  /** Upcoming days never count */
  future?: boolean;
}

/** A day that counts in the bottom of the fraction. */
export const isWorkingDay = (d: RateDay) => !d.future && d.status !== null && !NOT_A_WORKING_STATUS.has(d.status) && !d.offDay;

/** How much of a working day was attended: 1, ½ or 0. */
export const attendedUnits = (status: AttendanceStatus | null) => (status === null ? 0 : FULL_DAY.has(status) ? 1 : status === "HALF_DAY" ? 0.5 : 0);

/** Came in on a holiday / weekly off (extra work, outside the percentage). */
export const workedOnOffDay = (d: RateDay) => !d.future && d.offDay && d.status !== null && (FULL_DAY.has(d.status) || d.status === "HALF_DAY");

export interface AttendanceRate {
  /** 0–100, or null when there were no working days yet */
  rate: number | null;
  /** Attended working days (half days as ½) */
  attended: number;
  working: number;
  /** Days worked on a holiday or weekly off */
  offDayWorked: number;
}

export function attendanceRate(days: Iterable<RateDay>): AttendanceRate {
  let working = 0;
  let attended = 0;
  let offDayWorked = 0;
  for (const d of days) {
    if (isWorkingDay(d)) {
      working++;
      attended += attendedUnits(d.status);
    } else if (workedOnOffDay(d)) {
      offDayWorked++;
    }
  }
  return { rate: working ? Math.round((attended / working) * 100) : null, attended, working, offDayWorked };
}

/** Days someone came in (worked, remote, on duty, a half day, a permission, or a punch-out to fix). */
const CAME_IN = new Set<AttendanceStatus>([...FULL_DAY, "HALF_DAY"]);

export interface MonthDay {
  status: AttendanceStatus | null;
  future: boolean;
  lateMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
  /** Punched out: only finished days count towards hours worked */
  punchedOut: boolean;
  /** The day carries a half-day leave */
  halfLeave: boolean;
}

export interface MonthTotals {
  /** Days present, including WFH, on duty, half days and days with a punch-out to fix */
  present: number;
  late: number;
  absent: number;
  /** Leave days, a half-day leave as ½ */
  leave: number;
  /** Minutes worked on finished days */
  worked: number;
  overtime: number;
}

/** The month counters on "My attendance", the same on the website and in the app. */
export function monthTotals(days: Iterable<MonthDay>): MonthTotals {
  const t: MonthTotals = { present: 0, late: 0, absent: 0, leave: 0, worked: 0, overtime: 0 };
  for (const d of days) {
    if (d.future || d.status === null) continue;
    if (CAME_IN.has(d.status)) t.present++;
    if (d.lateMinutes > 0) t.late++;
    if (d.status === "ABSENT") t.absent++;
    if (d.status === "LEAVE" || (d.status === "HALF_DAY" && d.halfLeave)) t.leave += d.halfLeave ? 0.5 : 1;
    if (d.punchedOut) t.worked += d.workedMinutes;
    t.overtime += d.overtimeMinutes;
  }
  return t;
}

/** Minutes expected on a day (the weekly target): none on off days, leave or outside employment; half on a half-day leave. */
export function targetFor(d: {
  timing: { fullDayMinutes: number } | null;
  holiday: string | null;
  weeklyOff: boolean;
  status: AttendanceStatus | null;
  flags: readonly string[];
}): number {
  if (!d.timing || d.holiday || d.weeklyOff) return 0;
  if (d.status === "NOT_JOINED" || d.status === "EXITED") return 0;
  const halfLeave = d.flags.includes("HALF_DAY_LEAVE");
  if (d.status === "LEAVE" && !halfLeave) return 0;
  return halfLeave ? Math.round(d.timing.fullDayMinutes / 2) : d.timing.fullDayMinutes;
}
