import { describe, expect, it } from "vitest";
import { needsLocation, officeState, type OfficeInput } from "@/lib/access/office";

const now = new Date("2026-12-03T05:00:00Z"); // 10:30 AM IST
const base: OfficeInput = {
  officeOnly: true,
  isSuperAdmin: false,
  checkEnabled: true,
  hasOfficeLocation: true,
  onOfficeNetwork: false,
  remoteToday: false,
  remoteAllowedUntil: null,
  today: "2026-12-03",
  officeOkUntil: null,
  officeCheckedAt: null,
  now,
};
const minutes = (m: number) => new Date(now.getTime() + m * 60_000);

describe("officeState", () => {
  it("roles that aren't office-only are always free", () => {
    expect(officeState({ ...base, officeOnly: false })).toEqual({ mode: "free", reason: "not-office-only" });
  });

  it("never restricts a Super Admin", () => {
    expect(officeState({ ...base, isSuperAdmin: true }).mode).toBe("free");
  });

  it("is free when the location check is off or no office has a location", () => {
    expect(officeState({ ...base, checkEnabled: false })).toMatchObject({ mode: "free", reason: "check-off" });
    expect(officeState({ ...base, hasOfficeLocation: false })).toMatchObject({ mode: "free", reason: "no-office" });
  });

  it("approved WFH or on duty frees the whole day", () => {
    expect(officeState({ ...base, remoteToday: true })).toMatchObject({ mode: "free", reason: "remote-today" });
  });

  it("an HR exception counts up to and including its last day", () => {
    expect(officeState({ ...base, remoteAllowedUntil: "2026-12-03" })).toMatchObject({ mode: "free", reason: "exception" });
    expect(officeState({ ...base, remoteAllowedUntil: "2026-12-02" }).mode).toBe("outside");
  });

  it("the office Wi-Fi counts as at the office, with no location check needed", () => {
    expect(officeState({ ...base, onOfficeNetwork: true })).toMatchObject({ mode: "free", reason: "office-network" });
    expect(needsLocation(officeState({ ...base, onOfficeNetwork: true }))).toBe(false);
  });

  it("a recent check at the office gives full access until it runs out", () => {
    expect(officeState({ ...base, officeOkUntil: minutes(10) })).toMatchObject({ mode: "office" });
    expect(officeState({ ...base, officeOkUntil: minutes(-1) }).mode).toBe("outside");
  });

  it("outside says whether it was checked recently", () => {
    expect(officeState(base)).toEqual({ mode: "outside", checked: false });
    expect(officeState({ ...base, officeCheckedAt: minutes(-5) })).toEqual({ mode: "outside", checked: true });
  });

  it("keeps checking the location only while access depends on it", () => {
    expect(needsLocation(officeState(base))).toBe(true);
    expect(needsLocation(officeState({ ...base, officeOkUntil: minutes(10) }))).toBe(true);
    expect(needsLocation(officeState({ ...base, remoteToday: true }))).toBe(false);
  });
});
