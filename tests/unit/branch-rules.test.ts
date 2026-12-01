import { describe, expect, it } from "vitest";
import { checkOffice, groupByDate, holidayApplies, holidayClash, holidayFor, limitToBranches, type BranchOffice } from "@/lib/branch-rules";

const CHENNAI = 1;
const BLR = 2;

describe("holidays by branch", () => {
  const list = [
    { id: 1, date: "2027-01-15", name: "Pongal", branchIds: [CHENNAI] },
    { id: 2, date: "2027-01-26", name: "Republic Day", branchIds: [] },
    { id: 3, date: "2027-11-01", name: "Karnataka Rajyotsava", branchIds: [BLR] },
  ];
  const byDate = groupByDate(list);

  it("applies company-wide holidays everywhere and branch ones only there", () => {
    expect(holidayFor(byDate, "2027-01-26", BLR)).toBe("Republic Day");
    expect(holidayFor(byDate, "2027-01-15", CHENNAI)).toBe("Pongal");
    expect(holidayFor(byDate, "2027-01-15", BLR)).toBeNull();
    expect(holidayFor(byDate, "2027-11-01", BLR)).toBe("Karnataka Rajyotsava");
  });

  it("gives someone without a branch only company-wide holidays", () => {
    expect(holidayApplies({ branchIds: [] }, null)).toBe(true);
    expect(holidayApplies({ branchIds: [CHENNAI] }, null)).toBe(false);
  });

  it("allows different branches different holidays on the same date, but not two for one branch", () => {
    const pongal = { date: "2027-01-15", name: "Pongal", branchIds: [CHENNAI] };
    expect(holidayClash(list, { date: "2027-01-15", name: "Sankranti", branchIds: [BLR] })).toBeNull();
    expect(holidayClash(list, { date: "2027-01-15", name: "Something", branchIds: [CHENNAI, BLR] })?.name).toBe("Pongal");
    expect(holidayClash(list, { date: "2027-01-15", name: "All", branchIds: [] })?.name).toBe("Pongal");
    expect(holidayClash(list, { date: "2027-01-26", name: "Local", branchIds: [BLR] })?.name).toBe("Republic Day");
    // Editing a holiday doesn't clash with itself.
    expect(holidayClash(list, { ...pongal, id: 1 })).toBeNull();
  });
});

describe("checkOffice", () => {
  const offices: BranchOffice[] = [
    { id: CHENNAI, name: "Chennai", lat: 13.0827, lng: 80.2707, radiusMeters: 200 },
    { id: BLR, name: "Bengaluru", lat: 12.9716, lng: 77.5946, radiusMeters: 150 },
  ];

  it("finds the branch the person is at", () => {
    const r = checkOffice({ lat: 12.9717, lng: 77.5947, accuracy: 10 }, offices);
    expect(r).toMatchObject({ ok: true, branch: { name: "Bengaluru" } });
  });

  it("names the nearest allowed office when too far", () => {
    const r = checkOffice({ lat: 13.1, lng: 80.3, accuracy: 10 }, offices);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.nearest.name).toBe("Chennai");
      expect(r.distance).toBeGreaterThan(200);
    }
  });

  it("gives up to 100 m for GPS accuracy", () => {
    // ~250 m north of Chennai: outside 200 m, inside with 60 m accuracy.
    const loc = { lat: 13.0827 + 250 / 111_320, lng: 80.2707 };
    expect(checkOffice({ ...loc, accuracy: 10 }, offices).ok).toBe(false);
    expect(checkOffice({ ...loc, accuracy: 60 }, offices).ok).toBe(true);
  });

  it("has nothing to check when no allowed office has a location", () => {
    expect(checkOffice({ lat: 0, lng: 0, accuracy: 5 }, [{ id: 9, name: "Site", lat: null, lng: null, radiusMeters: 200 }])).toEqual({ ok: true, branch: null, distance: null });
  });
});

describe("limitToBranches", () => {
  const staff = [
    { id: 10, branchId: CHENNAI },
    { id: 11, branchId: CHENNAI },
    { id: 20, branchId: BLR },
    { id: 30, branchId: null },
  ];

  it("leaves reach alone when the role isn't branch-limited", () => {
    expect(limitToBranches(null, null, staff, null)).toBeNull();
    expect(limitToBranches([10, 20], null, staff, null)).toEqual([10, 20]);
  });

  it("turns 'everyone' into the branch's people", () => {
    expect(limitToBranches(null, [CHENNAI], staff, null)?.sort()).toEqual([10, 11]);
  });

  it("narrows a team to the branch but always keeps the person themselves", () => {
    expect(limitToBranches([10, 20, 30], [CHENNAI], staff, 20)?.sort()).toEqual([10, 20]);
  });
});
