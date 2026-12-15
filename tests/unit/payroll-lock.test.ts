import { describe, expect, it } from "vitest";
import { lockNotBefore, lockOpensOn } from "@/lib/payroll/lock";
import { payrollSettingsSchema } from "@/lib/validations/payroll";

describe("when a payroll month can be locked", () => {
  it("waits until the month is over by default", () => {
    expect(lockOpensOn("2026-12", null)).toBe("2027-01-01");
    expect(lockOpensOn("2026-02", null)).toBe("2026-03-01");
    expect(lockNotBefore("2026-12", "2026-12-31", null)).toBe("2027-01-01");
    expect(lockNotBefore("2026-12", "2027-01-01", null)).toBeNull();
    expect(lockNotBefore("2026-11", "2026-12-15", null)).toBeNull();
  });
  it("opens on a custom day of the month, capped at its last day", () => {
    expect(lockOpensOn("2026-12", 25)).toBe("2026-12-25");
    expect(lockOpensOn("2027-02", 31)).toBe("2027-02-28");
    expect(lockNotBefore("2026-12", "2026-12-24", 25)).toBe("2026-12-25");
    expect(lockNotBefore("2026-12", "2026-12-25", 25)).toBeNull();
  });
  it("keeps old saved settings working (no lock day = after month end)", () => {
    const s = payrollSettingsSchema.parse({ dayBasis: "26", hoursPerDay: 8, overtimeMultiplier: 0, roundNet: true });
    expect(s.lockFromDay).toBeNull();
    expect(payrollSettingsSchema.parse({ ...s, lockFromDay: null }).lockFromDay).toBeNull();
    expect(payrollSettingsSchema.safeParse({ ...s, lockFromDay: 0 }).success).toBe(false);
  });
});
