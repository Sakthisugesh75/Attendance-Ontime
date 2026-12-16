import "server-only";
import type { EmployeeDetail } from "@/lib/employees";
import { prisma } from "@/lib/prisma";
import { dbToYmd, istDate } from "@/lib/time";

/**
 * A removed employee in the same shape as getEmployee (lib/employees.ts), so an admin can open and
 * correct their record. getEmployee itself only returns people who are not removed.
 */
export async function getRemovedEmployee(id: number): Promise<(EmployeeDetail & { removedOn: string }) | null> {
  const e = await prisma.employee.findFirst({
    where: { id, deletedAt: { not: null } },
    include: {
      department: true,
      designation: true,
      manager: { select: { id: true, fullName: true, code: true } },
      branch: { select: { id: true, name: true } },
      punchBranches: { select: { branch: { select: { id: true, name: true } } } },
      reports: { where: { deletedAt: null }, select: { id: true, fullName: true, code: true }, orderBy: { fullName: "asc" } },
      user: {
        select: {
          id: true,
          email: true,
          phone: true,
          role: true,
          accessRoleId: true,
          accessRole: { select: { name: true, systemKey: true } },
          isActive: true,
          mustChangePassword: true,
          lastLoginAt: true,
          lockedUntil: true,
        },
      },
      shifts: { orderBy: { effectiveFrom: "desc" }, include: { shift: { select: { id: true, name: true } } } },
    },
  });
  if (!e) return null;
  const today = istDate();
  const current = e.shifts.find((s) => dbToYmd(s.effectiveFrom) <= today && (!s.effectiveTo || dbToYmd(s.effectiveTo) >= today)) ?? e.shifts.at(-1);
  return {
    id: e.id,
    code: e.code,
    fullName: e.fullName,
    photo: e.photoPath ? `/api/files/${e.photoPath}` : null,
    phone: e.phone ?? "",
    email: e.email ?? "",
    dateOfBirth: e.dateOfBirth ? dbToYmd(e.dateOfBirth) : "",
    department: e.department?.name ?? "",
    designation: e.designation?.name ?? "",
    joiningDate: dbToYmd(e.joiningDate),
    exitDate: e.exitDate ? dbToYmd(e.exitDate) : "",
    status: e.status,
    manager: e.manager,
    managerId: e.managerId,
    branch: e.branch,
    branchId: e.branchId,
    punchBranches: e.punchBranches.map((p) => p.branch),
    reportRequired: e.reportRequired,
    remoteAllowedUntil: e.remoteAllowedUntil ? dbToYmd(e.remoteAllowedUntil) : "",
    reports: e.reports,
    user: e.user,
    shiftId: current?.shiftId ?? null,
    shiftHistory: e.shifts.map((s) => ({ name: s.shift.name, from: dbToYmd(s.effectiveFrom), to: s.effectiveTo ? dbToYmd(s.effectiveTo) : null })),
    removedOn: istDate(e.deletedAt!),
  };
}
