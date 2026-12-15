import { describe, expect, it } from "vitest";
import { leaveDaysByYear, NO_SANDWICH, requestSchema, type OffKind } from "@/lib/validations/requests";

// 2026-12-27 and 2027-01-03 are Sundays; 1 Jan 2027 is a holiday.
const off = (d: string): OffKind => (d === "2026-12-27" || d === "2027-01-03" ? "weekly" : d === "2027-01-01" ? "holiday" : null);

describe("leave across the new year", () => {
  it("splits the days between the two years' balances", () => {
    // 30, 31 Dec | 1 Jan holiday (not counted), 2 Jan
    expect(leaveDaysByYear("2026-12-30", "2027-01-02", off, null, NO_SANDWICH)).toEqual([
      { year: 2026, days: 2 },
      { year: 2027, days: 1 },
    ]);
  });
  it("counts a sandwiched holiday in the year it falls in", () => {
    expect(leaveDaysByYear("2026-12-30", "2027-01-02", off, null, { weeklyOffs: false, holidays: true })).toEqual([
      { year: 2026, days: 2 },
      { year: 2027, days: 2 },
    ]);
  });
  it("makes the parts add up to the days stored on the request", () => {
    // A holiday added after the leave was applied for: the stored 4 days still come out in full.
    expect(leaveDaysByYear("2026-12-30", "2027-01-02", off, null, NO_SANDWICH, 4)).toEqual([
      { year: 2026, days: 2 },
      { year: 2027, days: 2 },
    ]);
  });
  it("keeps a leave inside one year as one part", () => {
    expect(leaveDaysByYear("2026-12-28", "2026-12-31", off, null, NO_SANDWICH)).toEqual([{ year: 2026, days: 4 }]);
    expect(leaveDaysByYear("2026-12-31", "2026-12-31", off, "FIRST", NO_SANDWICH)).toEqual([{ year: 2026, days: 0.5 }]);
  });
  it("lets a leave request run into the next year", () => {
    const r = requestSchema.safeParse({ type: "LEAVE", leaveTypeId: 1, fromDate: "2026-12-30", toDate: "2027-01-02", halfDay: "NONE", startTime: "", endTime: "", reason: "Family trip" });
    expect(r.success).toBe(true);
  });
});
