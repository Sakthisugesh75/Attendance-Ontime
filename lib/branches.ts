import "server-only";
import type { BranchOffice } from "@/lib/branch-rules";
import { prisma } from "@/lib/prisma";

const office = { id: true, name: true, lat: true, lng: true, radiusMeters: true, officeIps: true } as const;

/** Active branches for pickers, main first. */
export async function branchOptions() {
  return prisma.branch.findMany({ where: { active: true }, orderBy: [{ isMain: "desc" }, { name: "asc" }], select: { id: true, name: true } });
}

/** The main branch (new employees' default), or null when none is set up yet. */
export async function mainBranchId(): Promise<number | null> {
  return (await prisma.branch.findFirst({ where: { isMain: true }, select: { id: true } }))?.id ?? null;
}

/**
 * The branch offices someone may punch at: their own branch first, then any extra ones HR allowed.
 * Switched-off branches are left out. Someone without a branch gets the main branch.
 */
export async function punchOffices(employeeId: number): Promise<{ home: BranchOffice | null; allowed: BranchOffice[] }> {
  const e = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { branch: { select: { ...office, active: true } }, punchBranches: { select: { branch: { select: { ...office, active: true } } } } },
  });
  const home = e?.branch?.active ? e.branch : e?.branch ? null : await prisma.branch.findFirst({ where: { isMain: true, active: true }, select: office });
  const extras = (e?.punchBranches ?? []).map((p) => p.branch).filter((b) => b.active && b.id !== home?.id);
  const strip = (b: BranchOffice & { active?: boolean }): BranchOffice => ({ id: b.id, name: b.name, lat: b.lat, lng: b.lng, radiusMeters: b.radiusMeters, officeIps: b.officeIps });
  return { home: home ? strip(home) : null, allowed: [...(home ? [strip(home)] : []), ...extras.map(strip)] };
}
