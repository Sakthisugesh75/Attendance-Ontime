import "server-only";
import type { AttendanceRecord, AttendanceStatus, HalfDaySession, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSetting } from "@/lib/settings";
import type { WfhHours } from "@/lib/validations/settings";
import { addDays, dbToYmd, hhmmToMinutes, istDate, istMinutes, weekdayOf, ymdToDb } from "@/lib/time";
import { groupByDate, holidayFor, type BranchHoliday } from "@/lib/branch-rules";
import { publish } from "@/lib/live-signal";
import { sandwichedDays, type OffKind } from "@/lib/validations/requests";
import { computeDayStatus, type DayInput, type DayResult } from "./compute-status";
import { placementOn } from "./placement";
import { isWeeklyOff, type WeeklyOffPattern, type WeeklyOffRuleLike } from "./weekly-off";

const shiftInclude = { days: true } as const;
type ShiftWithDays = Prisma.ShiftGetPayload<{ include: typeof shiftInclude }>;

/** Everything needed to compute days for a set of employees over a date range, loaded in a few queries. */
export interface AttendanceContext {
  employees: Map<number, CtxEmployee>;
  defaultShift: ShiftWithDays | null;
  shifts: Map<number, ShiftWithDays>;
  rules: WeeklyOffRuleLike[];
  /** Holidays by date; each applies to every branch or only to some (see holidayFor) */
  holidays: Map<string, BranchHoliday[]>;
  requests: CtxRequest[];
  records: Map<string, AttendanceRecord>;
  /** Working hours on WFH days (off = WFH days aren't timed) */
  wfhHours: WfhHours;
}

interface CtxEmployee {
  id: number;
  joiningDate: string;
  exitDate: string | null;
  assignments: { shiftId: number; from: string; to: string | null }[];
  /** Current department / designation: pick their own weekly-off rule, if any */
  departmentId?: number | null;
  designationId?: number | null;
  /** Home branch: decides which branch-only holidays apply */
  branchId?: number | null;
  /** Earlier branches / departments / designations by start date (see placementOn) */
  placements?: { from: string; branchId: number | null; departmentId: number | null; designationId: number | null }[];
}

/** Branch, department and designation of an employee on a date. */
function placeOf(emp: CtxEmployee, ymd: string) {
  return placementOn({ branchId: emp.branchId ?? null, departmentId: emp.departmentId ?? null, designationId: emp.designationId ?? null }, emp.placements ?? [], ymd);
}

interface CtxRequest {
  employeeId: number;
  type: "LEAVE" | "WFH" | "PERMISSION" | "ON_DUTY";
  from: string;
  to: string;
  halfDay: HalfDaySession | null;
  startTime: string | null;
  endTime: string | null;
  /** Leave: weekly offs / holidays between its leave days count as leave (copied from the type when made) */
  sandwichWeeklyOffs: boolean;
  sandwichHolidays: boolean;
}

const recordKey = (employeeId: number, ymd: string) => `${employeeId}:${ymd}`;

export async function loadContext(employeeIds: number[], from: string, to: string): Promise<AttendanceContext> {
  const [employees, shifts, rules, holidays, requests, records, wfhHours] = await Promise.all([
    prisma.employee.findMany({
      where: { id: { in: employeeIds } },
      select: {
        id: true,
        joiningDate: true,
        exitDate: true,
        departmentId: true,
        designationId: true,
        branchId: true,
        shifts: { orderBy: { effectiveFrom: "asc" } },
        placements: { orderBy: { effectiveFrom: "asc" } },
      },
    }),
    prisma.shift.findMany({ include: shiftInclude }),
    prisma.weeklyOffRule.findMany(),
    prisma.holiday.findMany({ where: { date: { gte: ymdToDb(from), lte: ymdToDb(to) } }, include: { branches: { select: { branchId: true } } } }),
    prisma.attendanceRequest.findMany({
      where: {
        employeeId: { in: employeeIds },
        status: { in: ["APPROVED", "CANCEL_REQUESTED"] },
        type: { in: ["LEAVE", "WFH", "PERMISSION", "ON_DUTY"] },
        fromDate: { lte: ymdToDb(to) },
        toDate: { gte: ymdToDb(from) },
      },
    }),
    prisma.attendanceRecord.findMany({
      where: { employeeId: { in: employeeIds }, date: { gte: ymdToDb(from), lte: ymdToDb(to) } },
    }),
    getSetting("wfhHours"),
  ]);

  // The sandwich rule looks at every day of a leave, so holidays are needed for the whole of any
  // leave that runs past the range asked for.
  const leaves = requests.filter((r) => r.type === "LEAVE");
  const wideFrom = leaves.reduce((m, r) => (dbToYmd(r.fromDate) < m ? dbToYmd(r.fromDate) : m), from);
  const wideTo = leaves.reduce((m, r) => (dbToYmd(r.toDate) > m ? dbToYmd(r.toDate) : m), to);
  if (wideFrom < from || wideTo > to) {
    holidays.push(
      ...(await prisma.holiday.findMany({
        where: { date: { gte: ymdToDb(wideFrom), lte: ymdToDb(wideTo) }, NOT: { date: { gte: ymdToDb(from), lte: ymdToDb(to) } } },
        include: { branches: { select: { branchId: true } } },
      })),
    );
  }

  return {
    employees: new Map(
      employees.map((e) => [
        e.id,
        {
          id: e.id,
          joiningDate: dbToYmd(e.joiningDate),
          exitDate: e.exitDate ? dbToYmd(e.exitDate) : null,
          assignments: e.shifts.map((s) => ({ shiftId: s.shiftId, from: dbToYmd(s.effectiveFrom), to: s.effectiveTo ? dbToYmd(s.effectiveTo) : null })),
          departmentId: e.departmentId,
          designationId: e.designationId,
          branchId: e.branchId,
          placements: e.placements.map((p) => ({ from: dbToYmd(p.effectiveFrom), branchId: p.branchId, departmentId: p.departmentId, designationId: p.designationId })),
        },
      ]),
    ),
    defaultShift: shifts.find((s) => s.isDefault) ?? shifts[0] ?? null,
    shifts: new Map(shifts.map((s) => [s.id, s])),
    rules: rules.map((r) => ({
      shiftId: r.shiftId,
      departmentId: r.departmentId,
      designationId: r.designationId,
      inherit: r.inherit,
      effectiveFrom: dbToYmd(r.effectiveFrom),
      pattern: r.pattern as WeeklyOffPattern,
      customOffDates: (r.customOffDates as string[] | null) ?? null,
      customWorkDates: (r.customWorkDates as string[] | null) ?? null,
    })),
    holidays: groupByDate(holidays.map((h) => ({ id: h.id, date: dbToYmd(h.date), name: h.name, branchIds: h.branches.map((b) => b.branchId) }))),
    requests: requests.map((r) => ({
      employeeId: r.employeeId,
      type: r.type as CtxRequest["type"],
      from: dbToYmd(r.fromDate),
      to: dbToYmd(r.toDate),
      halfDay: r.halfDay,
      startTime: r.startTime,
      endTime: r.endTime,
      sandwichWeeklyOffs: r.sandwichWeeklyOffs,
      sandwichHolidays: r.sandwichHolidays,
    })),
    records: new Map(records.map((r) => [recordKey(r.employeeId, dbToYmd(r.date)), r])),
    wfhHours,
  };
}

/** The shift in force for an employee on a date (assignment history, then the default shift). */
export function shiftFor(ctx: AttendanceContext, employeeId: number, ymd: string): ShiftWithDays | null {
  const emp = ctx.employees.get(employeeId);
  const a = emp?.assignments.filter((x) => x.from <= ymd && (!x.to || x.to >= ymd)).at(-1);
  return (a && ctx.shifts.get(a.shiftId)) ?? ctx.defaultShift;
}

export interface DayView extends DayResult {
  date: string;
  holiday: string | null;
  weeklyOff: boolean;
  record: AttendanceRecord | null;
  /** Expected shift timing in minutes since midnight */
  timing: DayInput["timing"];
}

/** Weekly off, holiday or neither, for one employee on a date (the same rules as the day itself). */
function offKindOn(ctx: AttendanceContext, emp: CtxEmployee, ymd: string): OffKind {
  const place = placeOf(emp, ymd);
  if (holidayFor(ctx.holidays, ymd, place.branchId)) return "holiday";
  const shift = shiftFor(ctx, emp.id, ymd);
  return isWeeklyOff(ctx.rules, ymd, { shiftId: shift?.id ?? null, departmentId: place.departmentId, designationId: place.designationId }) ? "weekly" : null;
}

/**
 * Does a leave cover this day off? Only under its sandwich rule, with leave days on both sides;
 * otherwise a weekly off or holiday inside a leave stays a weekly off or holiday, as the balance
 * counted it.
 */
function leaveCoversDayOff(ctx: AttendanceContext, emp: CtxEmployee, leave: CtxRequest, ymd: string): boolean {
  if (!leave.sandwichWeeklyOffs && !leave.sandwichHolidays) return false;
  return sandwichedDays(leave.from, leave.to, (d) => offKindOn(ctx, emp, d), { weeklyOffs: leave.sandwichWeeklyOffs, holidays: leave.sandwichHolidays }).includes(ymd);
}

/** Computes one employee-day from a loaded context. `now` decides whether the day is over. */
export function computeFromContext(ctx: AttendanceContext, employeeId: number, ymd: string, now = new Date()): DayView {
  const emp = ctx.employees.get(employeeId);
  if (!emp) throw new Error(`Employee ${employeeId} not in context`);
  const shift = shiftFor(ctx, employeeId, ymd);
  const sd = shift?.days.find((d) => d.weekday === weekdayOf(ymd));
  const shiftTiming = sd
    ? { start: hhmmToMinutes(sd.startTime), end: hhmmToMinutes(sd.endTime), fullDayMinutes: sd.fullDayMinutes ?? shift!.fullDayMinutes }
    : null;
  const record = ctx.records.get(recordKey(employeeId, ymd)) ?? null;
  const today = istDate(now);
  const place = placeOf(emp, ymd);
  const holiday = holidayFor(ctx.holidays, ymd, place.branchId);
  const weeklyOff = isWeeklyOff(ctx.rules, ymd, { shiftId: shift?.id ?? null, departmentId: place.departmentId, designationId: place.designationId });

  const reqs = ctx.requests.filter((r) => r.employeeId === employeeId && r.from <= ymd && r.to >= ymd);
  // Two half-day leaves on one date (e.g. CL first half + SL second half) make a full day of leave.
  const leaves = reqs.filter((r) => r.type === "LEAVE");
  const bothHalves = leaves.some((r) => r.halfDay === "FIRST") && leaves.some((r) => r.halfDay === "SECOND");
  const leaveRequest = bothHalves ? { ...leaves[0]!, halfDay: null } : leaves.find((r) => !r.halfDay) ?? leaves[0];
  const leave = leaveRequest && (holiday || weeklyOff) && !leaveCoversDayOff(ctx, emp, leaveRequest, ymd) ? undefined : leaveRequest;
  const permission = reqs.find((r) => r.type === "PERMISSION" && r.startTime && r.endTime);
  const wfh = reqs.some((r) => r.type === "WFH");
  // WFH working hours replace the shift's times on an approved WFH working day. The full day
  // can't be longer than the WFH window itself.
  const wfhTimed = ctx.wfhHours.enabled && wfh && shiftTiming && !holiday && !weeklyOff;
  const timing =
    wfhTimed && shiftTiming
      ? (() => {
          const start = hhmmToMinutes(ctx.wfhHours.start);
          const end = hhmmToMinutes(ctx.wfhHours.end);
          return { start, end, fullDayMinutes: Math.min(shiftTiming.fullDayMinutes, end - start) };
        })()
      : shiftTiming;

  const input: DayInput = {
    date: ymd,
    joiningDate: emp.joiningDate,
    exitDate: emp.exitDate,
    holiday,
    weeklyOff,
    timing,
    rules: {
      graceMinutes: shift?.graceMinutes ?? 15,
      halfDayMinutes: shift?.halfDayMinutes ?? 240,
      earlyLeaveMinutes: shift?.earlyLeaveMinutes ?? 15,
      overtimeAfterMinutes: shift?.overtimeAfterMinutes ?? 30,
    },
    punchIn: record?.punchInAt ? istMinutes(record.punchInAt, ymd) : null,
    punchOut: record?.punchOutAt ? istMinutes(record.punchOutAt, ymd) : null,
    approved: {
      leave: leave ? (leave.halfDay ?? "FULL") : null,
      wfh,
      onDuty: reqs.some((r) => r.type === "ON_DUTY"),
      permission: permission ? { start: hhmmToMinutes(permission.startTime!), end: hhmmToMinutes(permission.endTime!) } : null,
    },
    override: record?.statusOverride ?? null,
    wfhTimed: wfhTimed ? { requirePunch: ctx.wfhHours.requirePunch } : null,
    dayOver: ymd < today,
    nowMinutes: ymd === today ? istMinutes(now, ymd) : undefined,
  };
  return { ...computeDayStatus(input), date: ymd, holiday, weeklyOff, record, timing };
}

/** Recomputes and stores one employee-day. Creates the record only when there is something to store. */
export async function recomputeDay(employeeId: number, ymd: string, opts: { dayOver?: boolean } = {}) {
  const ctx = await loadContext([employeeId], ymd, ymd);
  // The end-of-day job runs at 23:59, so it treats "today" as over.
  const now = opts.dayOver ? new Date(Date.now() + 24 * 60 * 60 * 1000) : new Date();
  const view = computeFromContext(ctx, employeeId, ymd, now);
  return saveDay(employeeId, ymd, view);
}

async function saveDay(employeeId: number, ymd: string, view: DayView) {
  // Open screens showing this person's day refresh (lib/live.ts).
  publish("attendance", { employeeIds: [employeeId] });
  const data = {
    status: view.status,
    workedMinutes: view.workedMinutes,
    lateMinutes: view.lateMinutes,
    earlyLeaveMinutes: view.earlyLeaveMinutes,
    overtimeMinutes: view.overtimeMinutes,
    flags: view.flags.length ? view.flags : undefined,
  };
  if (view.record) {
    return prisma.attendanceRecord.update({ where: { id: view.record.id }, data: { ...data, flags: view.flags } });
  }
  // Nothing to store for open days or days outside employment.
  if (view.status === null || view.status === "NOT_JOINED" || view.status === "EXITED") return null;
  return prisma.attendanceRecord.create({ data: { employeeId, date: ymdToDb(ymd), source: "WEB", ...data } });
}

/**
 * End-of-day job: stores a final status for every employee employed on `ymd`
 * (absent, holiday, weekly off …) and returns the ones left with an open punch.
 */
export async function closeDay(ymd: string): Promise<{ processed: number; missingPunchOut: number[] }> {
  const employees = await prisma.employee.findMany({
    where: { deletedAt: null, joiningDate: { lte: ymdToDb(ymd) }, OR: [{ exitDate: null }, { exitDate: { gte: ymdToDb(ymd) } }] },
    select: { id: true },
  });
  const ids = employees.map((e) => e.id);
  const ctx = await loadContext(ids, ymd, ymd);
  const after = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const missingPunchOut: number[] = [];
  for (const id of ids) {
    const view = computeFromContext(ctx, id, ymd, after);
    await saveDay(id, ymd, view);
    if (view.status === "MISSING_PUNCH_OUT") missingPunchOut.push(id);
  }
  return { processed: ids.length, missingPunchOut };
}

/** Day-by-day view of a month for one employee, without writing anything. */
export async function monthView(employeeId: number, dates: string[]): Promise<DayView[]> {
  if (!dates.length) return [];
  const ctx = await loadContext([employeeId], dates[0]!, dates.at(-1)!);
  const now = new Date();
  return dates.map((d) => computeFromContext(ctx, employeeId, d, now));
}

export const PRESENT_LIKE: AttendanceStatus[] = ["PRESENT", "LATE", "HALF_DAY", "WFH", "ON_DUTY", "PERMISSION"];

/**
 * Re-stores every past day in [from, to] for one employee after something that changes
 * the result (joining/exit dates, shift). Days that never had a record and are still
 * open are left alone; the end-of-day job creates those.
 */
export async function recomputeRange(employeeId: number, from: string, to: string) {
  const today = istDate();
  const end = to < today ? to : addDays(today, -1);
  const withToday = from <= today && to >= today;
  if (from > end && !withToday) return;
  const ctx = await loadContext([employeeId], from, withToday ? today : end);
  const after = new Date(Date.now() + 24 * 60 * 60 * 1000);
  for (let d = from; d <= end; d = addDays(d, 1)) {
    await saveDay(employeeId, d, computeFromContext(ctx, employeeId, d, after));
  }
  // Today stays open, but a punch already made today is re-checked too (e.g. late against a
  // corrected shift), so lists that read the stored status agree with the live views.
  if (withToday) {
    const view = computeFromContext(ctx, employeeId, today);
    if (view.record) await saveDay(employeeId, today, view);
  }
}
