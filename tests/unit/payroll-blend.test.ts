import { describe, expect, it } from "vitest";
import { blendAmounts } from "@/lib/payroll/blend";

const nov = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);

describe("salary changed during the month", () => {
  it("pays the old salary up to the day before and the new one from its date", () => {
    // Basic 20,000 → 26,000 from 15 Nov: 14 days old + 16 days new
    const r = blendAmounts(nov, [
      { from: "2026-10-01", amounts: { 1: 20000, 2: 5000 } },
      { from: "2026-11-15", amounts: { 1: 26000, 2: 5000 } },
    ]);
    expect(r.amounts[1]).toBe(Math.round(((20000 * 14 + 26000 * 16) / 30) * 100) / 100);
    expect(r.amounts[2]).toBe(5000);
    expect(r.changes).toEqual([
      { from: "2026-10-01", days: 14 },
      { from: "2026-11-15", days: 16 },
    ]);
  });
  it("keeps one salary as it is", () => {
    const r = blendAmounts(nov, [{ from: "2026-01-01", amounts: { 1: 20000 } }]);
    expect(r).toEqual({ amounts: { 1: 20000 }, changes: [] });
  });
  it("covers the whole month with the first salary when there was none before", () => {
    const r = blendAmounts(nov, [{ from: "2026-11-10", amounts: { 1: 30000 } }]);
    expect(r.amounts[1]).toBe(30000);
    expect(r.changes).toEqual([]);
  });
  it("counts a part that only the new salary has from its date", () => {
    const r = blendAmounts(nov, [
      { from: "2026-10-01", amounts: { 1: 30000 } },
      { from: "2026-11-16", amounts: { 1: 30000, 3: 3000 } },
    ]);
    expect(r.amounts[3]).toBe(1500);
  });
});
