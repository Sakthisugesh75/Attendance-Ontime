import { describe, expect, it } from "vitest";
import { nudgeView, pick } from "@/lib/nudge-copy";

const today = "2026-12-03";

describe("pick", () => {
  it("is stable for the same seed", () => {
    const lines = ["a", "b", "c", "d"] as const;
    expect(pick(lines, "late:2026-12-03")).toBe(pick(lines, "late:2026-12-03"));
  });
});

describe("nudgeView", () => {
  it("late: snail, the time and minutes, once a day with a permission way out", () => {
    const v = nudgeView({ kind: "late", date: today, minutes: 12, at: "09:42 AM" }, today);
    expect(v.art).toBe("snail");
    expect(v.body).toContain("09:42 AM");
    expect(v.body).toContain("12m");
    expect(v.snooze).toBe(false);
    expect(v.alt?.href).toBe("/requests?new=PERMISSION");
  });

  it("missed punch-out links to the fix form for that day and says yesterday", () => {
    const v = nudgeView({ kind: "missed-out", date: "2026-12-02" }, today);
    expect(v.art).toBe("zzz");
    expect(v.href).toBe("/requests?new=REGULARIZATION&date=2026-12-02");
    expect(v.body).toContain("yesterday");
  });

  it("missed report opens that day's report", () => {
    const v = nudgeView({ kind: "missed-report", date: "2026-11-30", count: 2 }, today);
    expect(v.href).toBe("/daily-reports?view=mine&date=2026-11-30");
    expect(v.body).toMatch(/^2 working days/);
  });

  it("not punched in offers leave / WFH and a snooze", () => {
    const v = nudgeView({ kind: "not-in", date: today, minutesIn: 45 }, today);
    expect(v.art).toBe("alarm");
    expect(v.snooze).toBe(true);
    expect(v.eyebrow).toContain("45m");
  });

  it("uses no emoji", () => {
    const all = [
      nudgeView({ kind: "late", date: today, minutes: 5, at: "09:35 AM" }, today),
      nudgeView({ kind: "still-in", date: today, minutesOver: 40 }, today),
      nudgeView({ kind: "report", date: today, punchedOut: true }, today),
    ];
    for (const v of all) expect(`${v.title}${v.body}${v.cta}`).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
