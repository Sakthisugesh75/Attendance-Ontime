/** Where someone works on a date: decides branch holidays and department / designation weekly offs. */
export interface Placement {
  branchId: number | null;
  departmentId: number | null;
  designationId: number | null;
}

/**
 * The placement in force on `ymd`: the latest history row starting on or before it. Days before the
 * first row, or with no history at all, use the current fields (`current`).
 */
export function placementOn(current: Placement, history: (Placement & { from: string })[], ymd: string): Placement {
  const found = history.filter((h) => h.from <= ymd).sort((a, b) => (a.from < b.from ? -1 : 1)).at(-1);
  return found ? { branchId: found.branchId, departmentId: found.departmentId, designationId: found.designationId } : current;
}
