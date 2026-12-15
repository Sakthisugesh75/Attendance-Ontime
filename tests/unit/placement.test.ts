import { describe, expect, it } from "vitest";
import { placementOn } from "@/lib/attendance/placement";

const now = { branchId: 2, departmentId: 20, designationId: 200 };
const history = [
  { from: "2026-01-01", branchId: 1, departmentId: 10, designationId: 100 },
  { from: "2026-11-15", branchId: 2, departmentId: 20, designationId: 200 },
];

describe("placementOn", () => {
  it("uses where they were on that date", () => {
    expect(placementOn(now, history, "2026-11-14")).toEqual({ branchId: 1, departmentId: 10, designationId: 100 });
    expect(placementOn(now, history, "2026-11-15")).toEqual(now);
    expect(placementOn(now, history, "2026-12-01")).toEqual(now);
  });
  it("falls back to the current fields with no history, or before it starts", () => {
    expect(placementOn(now, [], "2025-06-01")).toEqual(now);
    expect(placementOn(now, history, "2025-06-01")).toEqual(now);
  });
  it("doesn't depend on row order", () => {
    expect(placementOn(now, [...history].reverse(), "2026-11-14").branchId).toBe(1);
  });
});
