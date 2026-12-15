import type { AttendanceStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { attendanceRate, attendedUnits, isWorkingDay, monthTotals, targetFor, workedOnOffDay, type MonthDay, type RateDay } from "@/lib/attendance/rate";

const day = (status: AttendanceStatus | null, offDay = false, future = false): RateDay => ({ status, offDay, future });
const many = (n: number, status: AttendanceStatus, offDay = false) => Array.from({ length: n }, () => day(status, offDay));

describe("attendance %", () => {
  it("never goes past 100% when someone works on weekly offs (the 120% bug)", () => {
    // 10 working days all present, plus 2 Sundays worked (status PRESENT on an off day).
    const r = attendanceRate([...many(10, "PRESENT"), ...many(2, "PRESENT", true), ...many(2, "WEEKLY_OFF", true)]);
    expect(r).toEqual({ rate: 100, attended: 10, working: 10, offDayWorked: 2 });
  });

  it("counts WFH and on duty as attended (they were working)", () => {
    const r = attendanceRate([...many(3, "PRESENT"), ...many(5, "WFH"), ...many(2, "ON_DUTY")]);
    expect(r.rate).toBe(100);
    expect(r.attended).toBe(10);
  });

  it("counts a half day as ½ and a missing punch-out as attended", () => {
    // 9 present + 1 half day + 1 absent = 9.5 of 11 -> 86% (the muster's C.Arunvenkat example)
    expect(attendanceRate([...many(9, "PRESENT"), day("HALF_DAY"), day("ABSENT")]).rate).toBe(86);
    expect(attendanceRate([day("MISSING_PUNCH_OUT"), day("LATE"), day("PERMISSION")]).rate).toBe(100);
  });

  it("leave and absence are working days not attended", () => {
    expect(attendanceRate([day("PRESENT"), day("LEAVE"), day("ABSENT"), day("PRESENT")]).rate).toBe(50);
  });

  it("ignores holidays, weekly offs, upcoming days and days outside employment", () => {
    const r = attendanceRate([day("PRESENT"), day("HOLIDAY", true), day("WEEKLY_OFF", true), day("NOT_JOINED"), day("EXITED"), day(null), day("PRESENT", false, true)]);
    expect(r).toEqual({ rate: 100, attended: 1, working: 1, offDayWorked: 0 });
  });

  it("is null before there is any working day", () => {
    expect(attendanceRate([day("WEEKLY_OFF", true)]).rate).toBeNull();
    expect(attendanceRate([]).rate).toBeNull();
  });

  it("judges an off day by the day itself, not only its status", () => {
    expect(isWorkingDay(day("PRESENT", true))).toBe(false);
    expect(workedOnOffDay(day("PRESENT", true))).toBe(true);
    expect(workedOnOffDay(day("WEEKLY_OFF", true))).toBe(false);
    expect(attendedUnits("HALF_DAY")).toBe(0.5);
    expect(attendedUnits(null)).toBe(0);
  });
});

describe("month totals (My attendance, web and app)", () => {
  const md = (status: AttendanceStatus | null, over: Partial<MonthDay> = {}): MonthDay => ({
    status,
    future: false,
    lateMinutes: 0,
    workedMinutes: 0,
    overtimeMinutes: 0,
    punchedOut: true,
    halfLeave: false,
    ...over,
  });
  it("counts a missing punch-out as present, never absent, and a half-day leave as ½", () => {
    const t = monthTotals([
      md("PRESENT", { workedMinutes: 540 }),
      md("LATE", { lateMinutes: 20, workedMinutes: 500 }),
      md("MISSING_PUNCH_OUT", { punchedOut: false }),
      md("HALF_DAY", { halfLeave: true, workedMinutes: 270 }),
      md("LEAVE", { halfLeave: true }),
      md("LEAVE"),
      md("ABSENT"),
      md("PRESENT", { future: true, workedMinutes: 999 }),
      md("PRESENT", { punchedOut: false, workedMinutes: 120 }),
    ]);
    expect(t).toEqual({ present: 5, late: 1, absent: 1, leave: 2, worked: 540 + 500 + 270, overtime: 0 });
  });
});

describe("weekly target", () => {
  const base = { timing: { fullDayMinutes: 480 }, holiday: null, weeklyOff: false, status: "PRESENT" as AttendanceStatus, flags: [] as string[] };
  it("expects no hours on leave or off days and half on a half-day leave", () => {
    expect(targetFor(base)).toBe(480);
    expect(targetFor({ ...base, status: "LEAVE" })).toBe(0);
    expect(targetFor({ ...base, status: "LEAVE", flags: ["HALF_DAY_LEAVE"] })).toBe(240);
    expect(targetFor({ ...base, status: "HALF_DAY", flags: ["HALF_DAY_LEAVE"] })).toBe(240);
    expect(targetFor({ ...base, weeklyOff: true })).toBe(0);
    expect(targetFor({ ...base, status: "ABSENT" })).toBe(480);
  });
});
