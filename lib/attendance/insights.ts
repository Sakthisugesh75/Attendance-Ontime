import "server-only";
import type { AttendanceStatus } from "@prisma/client";
import { addDays, istDate, istMinutes, monthDates, weekdayOf } from "@/lib/time";
import { attendanceRate, isWorkingDay, targetFor } from "./rate";
import { monthView, type DayView } from "./service";

/** One day of the last-7-days hours chart. */
export interface WeekDay {
  date: string;
  weekday: number;
  status: AttendanceStatus | null;
  worked: number;
  /** Full-day minutes the shift expects; 0 on off days */
  target: number;
  late: number;
  isToday: boolean;
  isFuture: boolean;
}

/** This month so far against the whole of last month. */
export interface Compare {
  now: number | null;
  before: number | null;
}

export interface Arrival {
  date: string;
  day: number;
  /** Minutes after (+) or before (−) the shift start */
  offset: number;
  inMinutes: number;
  late: boolean;
}

export type MixKey = "present" | "late" | "half" | "leave" | "absent" | "off";

export interface Insights {
  month: string;
  prevMonth: string;
  week: WeekDay[];
  weekWorked: number;
  weekTarget: number;
  rate: Compare;
  avgIn: Compare;
  avgWorked: Compare;
  late: Compare;
  /** Working days on time in a row, up to today */
  streak: number;
  /** Longest such run since the start of last month */
  bestStreak: number;
  arrivals: Arrival[];
  /** Usual shift start this month (minutes), for the chart's line */
  shiftStart: number | null;
  mix: Record<MixKey, number>;
}

const OFF = new Set<AttendanceStatus>(["HOLIDAY", "WEEKLY_OFF", "NOT_JOINED", "EXITED"]);
const ON_TIME = new Set<AttendanceStatus>(["PRESENT", "WFH", "ON_DUTY", "PERMISSION"]);

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

/** Rate, average in-time, average hours and late count for finished days. */
function periodStats(days: DayView[]) {
  // Working days, and the rate, as on every other screen (lib/attendance/rate.ts).
  const working = days.filter((d) => isWorkingDay({ status: d.status, offDay: !!d.holiday || d.weeklyOff }));
  const ins = working.filter((d) => d.record?.punchInAt).map((d) => istMinutes(d.record!.punchInAt!, d.date));
  const hours = days.filter((d) => d.record?.punchInAt && d.record.punchOutAt).map((d) => d.workedMinutes);
  return {
    rate: attendanceRate(days.map((d) => ({ status: d.status, offDay: !!d.holiday || d.weeklyOff }))).rate,
    avgIn: avg(ins),
    avgWorked: avg(hours),
    late: days.filter((d) => d.lateMinutes > 0).length,
  };
}

/**
 * The numbers behind the "Insights" dashboard: one attendance computation from the start of last
 * month to the end of this week, then everything is derived from it.
 */
export async function employeeInsights(employeeId: number, now = new Date()): Promise<Insights> {
  const today = istDate(now);
  const month = today.slice(0, 7);
  const prevMonth = addDays(`${month}-01`, -1).slice(0, 7);
  // The last seven days, today included, so the chart is never empty early in a week.
  const weekStart = addDays(today, -6);
  const start = weekStart < `${prevMonth}-01` ? weekStart : `${prevMonth}-01`;
  const end = monthDates(month).at(-1)!;

  const dates: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) dates.push(d);
  const days = await monthView(employeeId, dates);

  const thisMonth = days.filter((d) => d.date.startsWith(month));
  const lastMonth = days.filter((d) => d.date.startsWith(prevMonth));
  // Finished days only, so a half-worked today doesn't drag the averages.
  const nowStats = periodStats(thisMonth.filter((d) => d.date < today));
  const beforeStats = periodStats(lastMonth);
  // Late arrivals count today too: being late is known the moment you punch in.
  const lateNow = thisMonth.filter((d) => d.date <= today && d.lateMinutes > 0).length;

  const week: WeekDay[] = days
    .filter((d) => d.date >= weekStart && d.date <= today)
    .map((d) => ({
      date: d.date,
      weekday: weekdayOf(d.date),
      status: d.status,
      worked: d.workedMinutes,
      target: targetFor(d),
      late: d.lateMinutes,
      isToday: d.date === today,
      isFuture: d.date > today,
    }));

  // On-time streak: working days in order; leave and off days neither count nor break it.
  let run = 0;
  let best = 0;
  for (const d of days) {
    if (d.date > today) break;
    if (!d.status || OFF.has(d.status) || d.status === "LEAVE") continue;
    if (d.date === today && !d.record?.punchInAt) continue;
    if (ON_TIME.has(d.status) && d.lateMinutes === 0) {
      run++;
      best = Math.max(best, run);
    } else run = 0;
  }

  const arrivals: Arrival[] = thisMonth
    .filter((d) => d.date <= today && d.record?.punchInAt && d.timing && d.status && !OFF.has(d.status))
    .map((d) => {
      const inMinutes = istMinutes(d.record!.punchInAt!, d.date);
      return { date: d.date, day: Number(d.date.slice(8, 10)), inMinutes, offset: inMinutes - d.timing!.start, late: d.lateMinutes > 0 };
    });
  const starts = thisMonth.filter((d) => d.timing && !d.weeklyOff && !d.holiday).map((d) => d.timing!.start);
  const shiftStart = starts.length ? starts.sort((a, b) => starts.filter((x) => x === b).length - starts.filter((x) => x === a).length)[0]! : null;

  const mix: Record<MixKey, number> = { present: 0, late: 0, half: 0, leave: 0, absent: 0, off: 0 };
  for (const d of thisMonth) {
    if (d.date > today || !d.status) continue;
    const s = d.status;
    if (s === "LATE") mix.late++;
    else if (s === "HALF_DAY") mix.half++;
    else if (s === "LEAVE") mix.leave++;
    else if (s === "ABSENT") mix.absent++;
    else if (s === "HOLIDAY" || s === "WEEKLY_OFF") mix.off++;
    // The same days the attendance rate counts as attended (and the muster's Present column):
    // a permission is a worked day with a short break; a missing punch-out is a worked day to fix.
    else if (s === "PRESENT" || s === "WFH" || s === "ON_DUTY" || s === "PERMISSION" || s === "MISSING_PUNCH_OUT") mix.present++;
  }

  return {
    month,
    prevMonth,
    week,
    weekWorked: week.reduce((a, d) => a + d.worked, 0),
    weekTarget: week.reduce((a, d) => a + d.target, 0),
    rate: { now: nowStats.rate, before: beforeStats.rate },
    avgIn: { now: nowStats.avgIn, before: beforeStats.avgIn },
    avgWorked: { now: nowStats.avgWorked, before: beforeStats.avgWorked },
    late: { now: lateNow, before: beforeStats.late },
    streak: run,
    bestStreak: best,
    arrivals,
    shiftStart,
    mix,
  };
}
