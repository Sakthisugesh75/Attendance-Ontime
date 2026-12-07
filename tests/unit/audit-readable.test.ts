import { describe, expect, it } from "vitest";
import { actionLabel, changesText, entityLabel, humanize, valueText } from "@/components/audit/audit-readable";

describe("audit export in plain words", () => {
  it("names actions and records", () => {
    expect(actionLabel("PUNCH_OUT")).toBe("Punched out");
    expect(actionLabel("SOMETHING_NEW")).toBe("Something new");
    expect(entityLabel("AttendanceRequest")).toBe("Request");
    expect(entityLabel("DailyReport")).toBe("Daily report");
    expect(humanize("remoteAllowedUntil")).toBe("Remote allowed until");
  });

  it("reads values: IST times, dates, yes/no, lists and empty", () => {
    expect(valueText("2026-12-03T07:39:25.350Z")).toBe("03 Dec 2026, 01:09 PM");
    expect(valueText("2026-12-03")).toBe("03 Dec 2026");
    expect(valueText(false)).toBe("No");
    expect(valueText("")).toBe("(empty)");
    expect(valueText(null)).toBe("(empty)");
    expect(valueText("203.0.113.7\n2001:db8::/64")).toBe("203.0.113.7, 2001:db8::/64");
  });

  it("lists only what changed, one field per line", () => {
    expect(changesText({ officeIps: "", name: "Head office" }, { officeIps: "2001:db8::/64", name: "Head office", via: "suggested network" })).toBe(
      "Office Wi-Fi addresses: (empty) → 2001:db8::/64\nHow: suggested network",
    );
    expect(changesText(null, { days: 1, status: "APPROVED" })).toBe("Days: 1\nStatus: Approved");
    expect(changesText({ name: "Old" }, null)).toBe("Name: Old (removed)");
    expect(changesText(null, null)).toBe("");
  });
});

describe("created records", () => {
  it("leave out fields that were empty", () => {
    expect(changesText(null, { type: "LEAVE", endTime: null, note: "" })).toBe("Type: Leave");
  });
});
