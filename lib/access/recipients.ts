import "server-only";
import { accessOf, branchLimitOf, can, type Permission } from "@/lib/access/permissions";
import { approverLevel, type NextStep } from "@/lib/approval-flow";
import { inReach, reachIds } from "@/lib/access/team";
import { limitToBranches } from "@/lib/branch-rules";
import { prisma } from "@/lib/prisma";

/** An active user holding a permission, with the employees their role reaches (null = everyone). */
export interface Holder {
  userId: number;
  reach: number[] | null;
  /** Super Admin or a role reaching everyone (an "admin" in the approval flows) */
  admin: boolean;
}

/** Every active user who holds `permission`, with their reach (team and branch limits applied). */
export async function permissionHolders(permission: Permission): Promise<Holder[]> {
  const users = await prisma.user.findMany({
    where: { isActive: true },
    select: {
      id: true,
      role: true,
      accessRole: { select: { name: true, permissions: true, scope: true, branches: { select: { branchId: true } } } },
      employee: { select: { id: true, deletedAt: true } },
    },
  });
  const holders = users.map((u) => ({ u, access: accessOf(u), branchIds: branchLimitOf(u) })).filter((x) => can(x.access, permission));
  if (!holders.length) return [];
  const needsStaff = holders.some((x) => (!x.access.isSuperAdmin && x.access.scope === "TEAM") || x.branchIds);
  const staff = needsStaff ? await prisma.employee.findMany({ where: { deletedAt: null }, select: { id: true, managerId: true, branchId: true } }) : [];
  return holders.map(({ u, access, branchIds }) => {
    const employeeId = u.employee && !u.employee.deletedAt ? u.employee.id : null;
    return { userId: u.id, reach: limitToBranches(reachIds(access, employeeId, staff), branchIds, staff, employeeId), admin: approverLevel(access) === "ADMIN" };
  });
}

/** Active users who hold `permission` AND whose reach includes the employee. */
export async function recipientsFor(permission: Permission, employeeId: number): Promise<number[]> {
  return (await permissionHolders(permission)).filter((h) => inReach(h.reach, employeeId)).map((h) => h.userId);
}

/**
 * Who can act on a request at its current step (see lib/approval-flow.ts): everyone who may
 * approve it, only admins, or the team leads (falling back to admins when no team lead reaches
 * the person). Never `exceptUserId`.
 */
export async function approversFor(employeeId: number, step: NextStep, exceptUserId?: number): Promise<number[]> {
  if (!step) return [];
  const holders = (await permissionHolders("requests.approve")).filter((h) => inReach(h.reach, employeeId) && h.userId !== exceptUserId);
  if (step === "ADMIN") return holders.filter((h) => h.admin).map((h) => h.userId);
  if (step === "LEAD") {
    const leads = holders.filter((h) => !h.admin);
    return (leads.length ? leads : holders.filter((h) => h.admin)).map((h) => h.userId);
  }
  return holders.map((h) => h.userId);
}

/**
 * For a message about several employees: each recipient (holding `permission`) with the
 * employees from `employeeIds` that they reach. Recipients reaching none are left out.
 */
export async function recipientsForMany(permission: Permission, employeeIds: number[]): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  for (const h of await permissionHolders(permission)) {
    const mine = employeeIds.filter((id) => inReach(h.reach, id));
    if (mine.length) out.set(h.userId, mine);
  }
  return out;
}
