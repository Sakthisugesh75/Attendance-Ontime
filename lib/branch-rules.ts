/**
 * Branch rules as plain functions (no database), shared by the server and unit-tested:
 * which holidays apply where, which holidays clash, which office a punch is at, and how a
 * branch-limited role narrows someone's reach.
 */
import { distanceMeters } from "@/lib/attendance/geo";

// ---- Holidays --------------------------------------------------------------------------------

/** A holiday and the branches it applies to (empty = every branch). */
export interface BranchHoliday {
  id?: number;
  date: string;
  name: string;
  branchIds: number[];
}

/** Does this holiday apply to someone in `branchId`? Someone with no branch only gets company-wide ones. */
export function holidayApplies(h: { branchIds: number[] }, branchId: number | null): boolean {
  if (!h.branchIds.length) return true;
  return branchId !== null && h.branchIds.includes(branchId);
}

/** The holiday name for a person on a date, or null. */
export function holidayFor(byDate: Map<string, BranchHoliday[]>, date: string, branchId: number | null): string | null {
  return byDate.get(date)?.find((h) => holidayApplies(h, branchId))?.name ?? null;
}

export function groupByDate(list: BranchHoliday[]): Map<string, BranchHoliday[]> {
  const out = new Map<string, BranchHoliday[]>();
  for (const h of list) out.set(h.date, [...(out.get(h.date) ?? []), h]);
  return out;
}

/** True when two holidays would both cover some branch (an all-branch one overlaps everything). */
export function holidaysOverlap(a: { branchIds: number[] }, b: { branchIds: number[] }): boolean {
  if (!a.branchIds.length || !b.branchIds.length) return true;
  return a.branchIds.some((id) => b.branchIds.includes(id));
}

/** The existing holiday on the same date that already covers one of the candidate's branches, if any. */
export function holidayClash(existing: BranchHoliday[], candidate: BranchHoliday): BranchHoliday | null {
  return existing.find((h) => h.date === candidate.date && h.id !== candidate.id && holidaysOverlap(h, candidate)) ?? null;
}

// ---- Punching --------------------------------------------------------------------------------

export interface BranchOffice {
  id: number;
  name: string;
  lat: number | null;
  lng: number | null;
  radiusMeters: number;
}

export type OfficeCheck =
  /** Inside a branch office (or no office location is set, so there's nothing to check against) */
  | { ok: true; branch: BranchOffice | null; distance: number | null }
  | { ok: false; nearest: BranchOffice; distance: number };

/**
 * Which of the allowed branch offices a location is at. The phone's reported accuracy (capped at
 * 100 m) is given the benefit of the doubt, as before branches existed. Offices without a location
 * are skipped; if none of the allowed branches has one, there's nothing to check.
 */
export function checkOffice(location: { lat: number; lng: number; accuracy: number }, allowed: BranchOffice[]): OfficeCheck {
  const placed = allowed.filter((b) => b.lat !== null && b.lng !== null);
  if (!placed.length) return { ok: true, branch: null, distance: null };
  const slack = Math.min(location.accuracy, 100);
  const ranked = placed
    .map((b) => ({ b, d: distanceMeters(location, { lat: b.lat!, lng: b.lng! }) }))
    .sort((x, y) => x.d - y.d);
  const inside = ranked.find((r) => r.d <= r.b.radiusMeters + slack);
  if (inside) return { ok: true, branch: inside.b, distance: Math.round(inside.d) };
  return { ok: false, nearest: ranked[0]!.b, distance: Math.round(ranked[0]!.d) };
}

// ---- Access ----------------------------------------------------------------------------------

/**
 * Narrows a reach (null = everyone) to the people in `branchIds` (null = no branch limit).
 * The person's own record always stays in reach, so a branch-limited user still sees themselves.
 */
export function limitToBranches(
  reach: number[] | null,
  branchIds: number[] | null,
  staff: { id: number; branchId: number | null }[],
  selfId: number | null,
): number[] | null {
  if (branchIds === null) return reach;
  const inBranches = new Set(staff.filter((e) => e.branchId !== null && branchIds.includes(e.branchId)).map((e) => e.id));
  if (selfId !== null) inBranches.add(selfId);
  return reach === null ? [...inBranches] : reach.filter((id) => inBranches.has(id));
}
