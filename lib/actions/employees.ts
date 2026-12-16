"use server";

import { randomInt } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { hashPassword } from "@/lib/password";
import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assignAccessRole } from "@/lib/access/assign";
import { branchAssignError, cleanPermissions, type Scope } from "@/lib/access/permissions";
import { clearLoginBlocks } from "@/lib/credentials";
import { recomputeRange } from "@/lib/attendance/service";
import { writeAudit } from "@/lib/audit";
import { nextEmployeeCode } from "@/lib/employees";
import { looksLikeImage } from "@/lib/upload-guards";
import { prisma } from "@/lib/prisma";
import { actionUser, Forbidden, hasPermission, scopeEmployeeIds, type SessionUser } from "@/lib/session";
import { addDays, dbToYmd, istDate, monthLabel, ymdToDb } from "@/lib/time";
import { recountLeaves } from "@/lib/leave-recount";
import { eachDate } from "@/lib/validations/requests";
import { accountRankError, grantError } from "@/lib/validations/access";
import { employeeSchema, type EmployeeInput, type EmployeeValues } from "@/lib/validations/employee";

export type EmployeeResult =
  | { ok: true; id: number; message: string; tempPassword?: string }
  | { ok: false; error: string; field?: string };

const STORAGE = path.join(process.cwd(), "storage");

/** 10 characters, no look-alikes (0/O, 1/l/I), always with a letter and a digit. */
function tempPassword(): string {
  const letters = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const all = letters + digits;
  const chars = [letters[randomInt(letters.length)]!, digits[randomInt(digits.length)]!];
  while (chars.length < 10) chars.push(all[randomInt(all.length)]!);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}

function fail(error: string, field?: string): EmployeeResult {
  return { ok: false, error, field };
}

/** Maps unique-index clashes to a field-level message. */
function uniqueError(err: unknown): EmployeeResult | null {
  const e = err as { code?: string; meta?: { target?: string | string[] } };
  if (e?.code !== "P2002") return null;
  const target = String(e.meta?.target ?? "");
  if (target.includes("email")) return fail("Another sign-in already uses this email.", "email");
  if (target.includes("phone")) return fail("Another sign-in already uses this phone number.", "phone");
  if (target.includes("username")) return fail("Another sign-in already uses this username.", "username");
  if (target.includes("code")) return fail("Another employee already uses this code.", "code");
  return fail("That value is already in use.");
}

// ---- Who may do what to whom ------------------------------------------------

type RoleRow = { id: number; name: string; systemKey: string | null };
/** A role being given to someone, with what's needed to check it. */
type AssignRole = RoleRow & { scope: Scope; permissions: Prisma.JsonValue; branches: { branchId: number }[] };
type AccountRole = RoleRow & { permissions: Prisma.JsonValue; scope: Scope; branches: { branchId: number }[] };
type Account = { id: number; role: string; accessRoleId: number | null; accessRole: AccountRole | null } | null;
/** Prisma include for an employee's sign-in with what the guards below need. */
const ACCOUNT = { include: { accessRole: { select: { id: true, name: true, systemKey: true, permissions: true, scope: true, branches: { select: { branchId: true } } } } } } as const;

class BadRole extends Error {}

/** The role picked in the form (null = the built-in Employee role). */
async function resolveRole(accessRoleId: number | null): Promise<AssignRole> {
  const select = { id: true, name: true, systemKey: true, scope: true, permissions: true, branches: { select: { branchId: true } } } as const;
  const role = accessRoleId
    ? await prisma.accessRole.findUnique({ where: { id: accessRoleId }, select })
    : await prisma.accessRole.findUnique({ where: { systemKey: "EMPLOYEE" }, select });
  if (!role) throw new BadRole("Pick a valid role.");
  return role;
}

/**
 * Anyone with employees.manage may give the built-in Employee role; any other role needs
 * access.manage; the Super Admin role only a Super Admin can give.
 */
function checkAssign(actor: SessionUser, role: AssignRole) {
  if (role.systemKey === "SUPER_ADMIN") {
    if (!actor.isSuperAdmin) throw new Forbidden("Only a Super Admin can give someone the Super Admin role.");
  } else if (role.systemKey !== "EMPLOYEE" && !hasPermission(actor, "access.manage")) {
    throw new Forbidden("Only people who can manage access can give a role other than Employee.");
  }
  if (role.systemKey !== "SUPER_ADMIN" && role.systemKey !== "EMPLOYEE") {
    const grant = grantError(actor, cleanPermissions(role.permissions), role.scope);
    if (grant) throw new Forbidden(grant);
  }
  const branchError = branchAssignError(actor.isSuperAdmin ? null : actor.branchIds, { scope: role.scope, branchIds: role.branches.map((b) => b.branchId) });
  if (branchError) throw new Forbidden(branchError);
}

/** A sign-in with more than the built-in Employee role. */
const privileged = (u: NonNullable<Account>) => u.role === "SUPER_ADMIN" || (u.accessRole ? u.accessRole.systemKey !== "EMPLOYEE" : u.role !== "EMPLOYEE");
const roleNameOf = (u: NonNullable<Account>) => (u.role === "SUPER_ADMIN" ? "Super Admin" : (u.accessRole?.name ?? "Employee"));

/** Only a Super Admin may change a Super Admin's account (or the employee record holding it). */
function checkSuperAdminAccount(actor: SessionUser, user: Account) {
  if (user?.role === "SUPER_ADMIN" && !actor.isSuperAdmin) throw new Forbidden("Only a Super Admin can change a Super Admin's account.");
}

/**
 * Reset password / remove / change sign-in: accounts with more than the Employee role need
 * access.manage, and no more access than the actor has (permissions, reach, branches).
 */
function checkAccountAdmin(actor: SessionUser, user: Account, what: string) {
  checkSuperAdminAccount(actor, user);
  if (!user || !privileged(user)) return;
  if (!hasPermission(actor, "access.manage")) {
    throw new Forbidden(`Only people who can manage access can ${what} someone with the ${roleNameOf(user)} role.`);
  }
  const rank = accountRankError(actor, {
    isSuperAdmin: user.role === "SUPER_ADMIN",
    permissions: cleanPermissions(user.accessRole?.permissions),
    scope: user.accessRole?.scope ?? "SELF",
    branchIds: user.accessRole?.branches.map((b) => b.branchId) ?? [],
  });
  if (rank) throw new Forbidden(rank);
}

/**
 * The app must always keep at least one active Super Admin. Run inside the transaction after the
 * change: throwing rolls it back.
 */
async function keepASuperAdmin(tx: Prisma.TransactionClient) {
  const left = await tx.user.count({ where: { role: "SUPER_ADMIN", isActive: true } });
  if (!left) throw new Forbidden("This would leave no active Super Admin. Make someone else a Super Admin first.");
}

/** Friendly checks for a changed employee code or username (the unique indexes back them up). */
async function identityClash(v: EmployeeValues, employeeId: number | null, userId: number | null): Promise<EmployeeResult | null> {
  if (v.code) {
    const other = await prisma.employee.findFirst({ where: { code: v.code, ...(employeeId && { id: { not: employeeId } }) }, select: { fullName: true, deletedAt: true } });
    if (other) return fail(`${other.fullName}${other.deletedAt ? " (removed)" : ""} already uses the code ${v.code}.`, "code");
  }
  if (v.username) {
    const other = await prisma.user.findFirst({ where: { username: v.username, ...(userId && { id: { not: userId } }) }, select: { id: true } });
    if (other) return fail("Another sign-in already uses this username.", "username");
  }
  return null;
}

/** Employees outside the actor's reach can't be seen or changed. Returns the reach (null = everyone). */
async function checkReach(actor: SessionUser, employeeId: number) {
  const reach = await scopeEmployeeIds(actor);
  if (reach && !reach.includes(employeeId)) throw new Forbidden("That employee is outside your team.");
  return reach;
}

async function lookups(tx: Prisma.TransactionClient, v: EmployeeValues) {
  const [department, designation] = await Promise.all([
    v.department ? tx.department.upsert({ where: { name: v.department }, create: { name: v.department }, update: {} }) : null,
    v.designation ? tx.designation.upsert({ where: { name: v.designation }, create: { name: v.designation }, update: {} }) : null,
  ]);
  return { departmentId: department?.id ?? null, designationId: designation?.id ?? null };
}

async function validateRefs(v: EmployeeValues, selfId?: number) {
  if (v.managerId) {
    if (v.managerId === selfId) return fail("Someone can't report to themselves.", "managerId");
    const m = await prisma.employee.findFirst({ where: { id: v.managerId, deletedAt: null } });
    if (!m) return fail("Pick a valid reporting manager.", "managerId");
  }
  if (!(await prisma.shift.findUnique({ where: { id: v.shiftId } }))) return fail("Pick a valid shift.", "shiftId");
  return null;
}

/**
 * The home branch (default: the main branch) and the extra branches they may punch at, checked:
 * active branches only, and a branch-limited HR user can only use their own branches.
 */
async function resolveBranches(v: EmployeeValues, actor: SessionUser, current: number | null = null): Promise<{ branchId: number | null; punchBranchIds: number[] } | EmployeeResult> {
  const active = await prisma.branch.findMany({ where: { active: true }, select: { id: true, isMain: true } });
  if (!active.length) return { branchId: current, punchBranchIds: [] };
  const branchId = v.branchId ?? current ?? active.find((b) => b.isMain)?.id ?? active[0]!.id;
  // Keeping someone in the branch they're already in is fine even if it was switched off later.
  if (!active.some((b) => b.id === branchId) && branchId !== current) return fail("Pick a branch from the list.", "branchId");
  if (actor.branchIds && !actor.branchIds.includes(branchId)) return fail("Pick one of your branches.", "branchId");
  const punchBranchIds = [...new Set(v.punchBranchIds)].filter((id) => id !== branchId && active.some((b) => b.id === id));
  return { branchId, punchBranchIds };
}
const isFailure = (r: unknown): r is Extract<EmployeeResult, { ok: false }> => typeof r === "object" && r !== null && "ok" in r && (r as { ok: boolean }).ok === false;

const snapshot = (e: { fullName: string; phone: string | null; email: string | null; dateOfBirth: Date | null; joiningDate: Date; exitDate: Date | null; status: string; managerId: number | null; departmentId: number | null; designationId: number | null; reportRequired: boolean | null; branchId?: number | null; remoteAllowedUntil?: Date | null }) => ({
  fullName: e.fullName,
  phone: e.phone,
  email: e.email,
  dateOfBirth: e.dateOfBirth ? dbToYmd(e.dateOfBirth) : null,
  joiningDate: dbToYmd(e.joiningDate),
  exitDate: e.exitDate ? dbToYmd(e.exitDate) : null,
  status: e.status,
  managerId: e.managerId,
  departmentId: e.departmentId,
  designationId: e.designationId,
  branchId: e.branchId ?? null,
  reportRequired: e.reportRequired,
  remoteAllowedUntil: e.remoteAllowedUntil ? dbToYmd(e.remoteAllowedUntil) : null,
});

export async function createEmployee(input: EmployeeInput): Promise<EmployeeResult> {
  try {
    const actor = await actionUser("employees.manage");
    const parsed = employeeSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    const role = v.login.enabled ? await resolveRole(v.login.accessRoleId) : null;
    if (role) checkAssign(actor, role);
    // A team-scoped manager can only add people to their own team.
    const reach = await scopeEmployeeIds(actor);
    if (reach && (!v.managerId || !reach.includes(v.managerId))) return fail("Pick a reporting manager from your team.", "managerId");
    const refError = await validateRefs(v);
    if (refError) return refError;
    const branches = await resolveBranches(v, actor);
    if (isFailure(branches)) return branches;
    const { branchId, punchBranchIds } = branches as { branchId: number | null; punchBranchIds: number[] };
    if (v.username && !v.login.enabled) return fail("Turn on “Can sign in” to give them a username.", "username");
    const clash = await identityClash(v, null, null);
    if (clash) return clash;

    const password = v.login.enabled ? tempPassword() : undefined;
    const employee = await prisma.$transaction(async (tx) => {
      const { departmentId, designationId } = await lookups(tx, v);
      const user = password
        ? await tx.user.create({
            data: {
              name: v.fullName,
              email: v.email || null,
              phone: v.phone || null,
              username: v.username || null,
              role: "EMPLOYEE",
              passwordHash: await hashPassword(password),
              mustChangePassword: true,
            },
          })
        : null;
      if (user && role) await assignAccessRole(tx, user.id, role.id);
      const created = await tx.employee.create({
        data: {
          code: v.code || (await nextEmployeeCode(tx)),
          fullName: v.fullName,
          phone: v.phone || null,
          email: v.email || null,
          dateOfBirth: v.dateOfBirth ? ymdToDb(v.dateOfBirth) : null,
          joiningDate: ymdToDb(v.joiningDate),
          exitDate: v.exitDate ? ymdToDb(v.exitDate) : null,
          status: v.status,
          managerId: v.managerId,
          reportRequired: v.reportRequired === "YES" ? true : v.reportRequired === "NO" ? false : null,
          remoteAllowedUntil: v.remoteAllowedUntil ? ymdToDb(v.remoteAllowedUntil) : null,
          departmentId,
          designationId,
          userId: user?.id ?? null,
          branchId,
          punchBranches: { create: punchBranchIds.map((id) => ({ branchId: id })) },
          shifts: { create: { shiftId: v.shiftId, effectiveFrom: ymdToDb(v.joiningDate) } },
        },
      });
      await writeAudit({ actorId: actor.id, action: "CREATE", entity: "Employee", entityId: created.id, after: { ...snapshot(created), code: created.code, shiftId: v.shiftId, punchBranchIds, login: role?.name ?? null } }, tx);
      return created;
    });

    // Back-dated joining: fill in the past days (absent / holiday / weekly off).
    await recomputeRange(employee.id, v.joiningDate, istDate());
    revalidatePath("/employees");
    return { ok: true, id: employee.id, message: `${employee.fullName} added as ${employee.code}`, tempPassword: password };
  } catch (err) {
    if (err instanceof Forbidden || err instanceof BadRole) return fail(err.message);
    const unique = uniqueError(err);
    if (unique) return unique;
    console.error("createEmployee failed", err);
    return fail("Could not save the employee. Try again.");
  }
}

export async function updateEmployee(id: number, input: EmployeeInput): Promise<EmployeeResult> {
  try {
    const actor = await actionUser("employees.manage");
    z.number().int().positive().parse(id);
    const reach = await checkReach(actor, id);
    const parsed = employeeSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;

    // Removed employees can be corrected too (by someone who sees the whole company, as for restoring them).
    const before = await prisma.employee.findFirst({
      where: { id },
      include: {
        user: ACCOUNT,
        shifts: { orderBy: { effectiveFrom: "desc" } },
        punchBranches: { select: { branchId: true } },
      },
    });
    if (!before) return fail("This employee no longer exists.");
    if (before.deletedAt && reach !== null) throw new Forbidden("Only people who can see the whole company can change a removed employee.");
    checkSuperAdminAccount(actor, before.user);
    if (v.username && !before.user && !v.login.enabled) return fail("Turn on “Can sign in” to give them a username.", "username");
    const clash = await identityClash(v, id, before.userId);
    if (clash) return clash;
    const codeChanged = !!v.code && v.code !== before.code;
    const usernameChanged = !!before.user && (v.username || null) !== (before.user.username ?? null);
    if (reach && v.managerId !== before.managerId && (!v.managerId || !reach.includes(v.managerId))) return fail("Pick a reporting manager from your team.", "managerId");

    // Sign-in role: checked when a sign-in is given, turned back on, or its role changes.
    const employeeRole = await resolveRole(null);
    const currentRoleId = before.user ? (before.user.accessRoleId ?? (before.user.role === "EMPLOYEE" ? employeeRole.id : null)) : null;
    const role = v.login.enabled ? await resolveRole(v.login.accessRoleId) : null;
    const roleChanged = !!role && role.id !== currentRoleId;
    if (role && (roleChanged || !before.user?.isActive)) checkAssign(actor, role);
    // A new email lets "Forgot password" send the reset link elsewhere: treat it like a password reset.
    const emailChanged = !!before.user && (v.email || null) !== (before.user.email ?? null);
    // Letting an office-only person work from anywhere widens their access like a role change would.
    const remoteChanged = (v.remoteAllowedUntil || null) !== (before.remoteAllowedUntil ? dbToYmd(before.remoteAllowedUntil) : null);
    // A new sign-in name is a new way into the account: same rule as an email change.
    if (before.user && (emailChanged || usernameChanged || roleChanged || remoteChanged || (before.user.isActive && !v.login.enabled))) checkAccountAdmin(actor, before.user, "change the sign-in of");
    // Admins may change their own record and sign-in too; the last active Super Admin is kept below.
    const beforeLogin = before.user ? (before.user.isActive ? roleNameOf(before.user) : "DISABLED") : null;
    const afterLogin = role ? role.name : before.user ? "DISABLED" : null;
    const refError = await validateRefs(v, id);
    if (refError) return refError;
    const branches = await resolveBranches(v, actor, before.branchId);
    if (isFailure(branches)) return branches;
    const { branchId, punchBranchIds } = branches as { branchId: number | null; punchBranchIds: number[] };
    const beforePunchBranches = before.punchBranches.map((p) => p.branchId).sort((a, b) => a - b);

    const today = istDate();
    const current = before.shifts.find((s) => dbToYmd(s.effectiveFrom) <= today && (!s.effectiveTo || dbToYmd(s.effectiveTo) >= today)) ?? before.shifts[0];
    const shiftChanged = current?.shiftId !== v.shiftId;
    const shiftFrom = shiftChanged ? v.shiftEffectiveFrom || today : null;
    if (shiftFrom && shiftFrom < v.joiningDate) return fail("The new shift can't start before the joining date.", "shiftEffectiveFrom");
    const moveFrom = v.moveEffectiveFrom || today;
    if (moveFrom < v.joiningDate) return fail("The move can't take effect before the joining date.", "moveEffectiveFrom");
    let moved = false;

    let password: string | undefined;
    await prisma.$transaction(async (tx) => {
      const { departmentId, designationId } = await lookups(tx, v);

      // Sign-in account: create, update or disable.
      let userId = before.userId;
      if (v.login.enabled && !before.user) {
        password = tempPassword();
        const user = await tx.user.create({
          data: { name: v.fullName, email: v.email || null, phone: v.phone || null, username: v.username || null, role: "EMPLOYEE", passwordHash: await hashPassword(password), mustChangePassword: true },
        });
        await assignAccessRole(tx, user.id, role!.id);
        userId = user.id;
      } else if (before.user) {
        await tx.user.update({
          where: { id: before.user.id },
          data: {
            name: v.fullName,
            email: v.email || null,
            phone: v.phone || null,
            username: v.username || null,
            isActive: v.login.enabled,
          },
        });
        if (role && roleChanged) {
          await assignAccessRole(tx, before.user.id, role.id);
          await writeAudit(
            { actorId: actor.id, action: "ROLE_CHANGE", entity: "User", entityId: before.user.id, before: { role: roleNameOf(before.user) }, after: { role: role.name } },
            tx,
          );
        }
      }

      const after = await tx.employee.update({
        where: { id },
        data: {
          fullName: v.fullName,
          phone: v.phone || null,
          email: v.email || null,
          dateOfBirth: v.dateOfBirth ? ymdToDb(v.dateOfBirth) : null,
          joiningDate: ymdToDb(v.joiningDate),
          exitDate: v.exitDate ? ymdToDb(v.exitDate) : null,
          status: v.status,
          managerId: v.managerId,
          reportRequired: v.reportRequired === "YES" ? true : v.reportRequired === "NO" ? false : null,
          remoteAllowedUntil: v.remoteAllowedUntil ? ymdToDb(v.remoteAllowedUntil) : null,
          departmentId,
          designationId,
          userId,
          branchId,
          ...(codeChanged && { code: v.code }),
        },
      });
      // A role change or sign-in switched off must leave an active Super Admin.
      if (before.user?.role === "SUPER_ADMIN") await keepASuperAdmin(tx);
      // A move is kept with its date, so earlier days keep the old branch's holidays and weekly offs.
      if (before.branchId !== branchId || before.departmentId !== departmentId || before.designationId !== designationId) {
        moved = true;
        const lockedMonth = await tx.payrollRun.findFirst({ where: { status: "LOCKED", month: { gte: moveFrom.slice(0, 7) }, payslips: { some: { employeeId: id } } }, select: { month: true } });
        if (lockedMonth && !actor.isSuperAdmin) throw new Forbidden(`Payroll for ${monthLabel(lockedMonth.month)} is locked for ${v.fullName}, so the move must take effect after that month.`);
        if (!(await tx.employeePlacement.count({ where: { employeeId: id } }))) {
          await tx.employeePlacement.create({
            data: { employeeId: id, effectiveFrom: ymdToDb(v.joiningDate), branchId: before.branchId, departmentId: before.departmentId, designationId: before.designationId },
          });
        }
        const placed = { branchId, departmentId, designationId };
        await tx.employeePlacement.deleteMany({ where: { employeeId: id, effectiveFrom: { gt: ymdToDb(moveFrom) } } });
        await tx.employeePlacement.upsert({
          where: { employeeId_effectiveFrom: { employeeId: id, effectiveFrom: ymdToDb(moveFrom) } },
          create: { employeeId: id, effectiveFrom: ymdToDb(moveFrom), ...placed },
          update: placed,
        });
      }
      await tx.employeePunchBranch.deleteMany({ where: { employeeId: id } });
      if (punchBranchIds.length) await tx.employeePunchBranch.createMany({ data: punchBranchIds.map((b) => ({ employeeId: id, branchId: b })) });

      if (shiftFrom) {
        // Close the running assignment the day before and start the new one; drop any that started later.
        await tx.shiftAssignment.deleteMany({ where: { employeeId: id, effectiveFrom: { gte: ymdToDb(shiftFrom) } } });
        await tx.shiftAssignment.updateMany({
          where: { employeeId: id, OR: [{ effectiveTo: null }, { effectiveTo: { gte: ymdToDb(shiftFrom) } }] },
          data: { effectiveTo: ymdToDb(addDays(shiftFrom, -1)) },
        });
        await tx.shiftAssignment.create({ data: { employeeId: id, shiftId: v.shiftId, effectiveFrom: ymdToDb(shiftFrom) } });
      }
      // The first assignment always starts on the joining date.
      const first = await tx.shiftAssignment.findFirst({ where: { employeeId: id }, orderBy: { effectiveFrom: "asc" } });
      if (first && dbToYmd(first.effectiveFrom) !== v.joiningDate && (!first.effectiveTo || dbToYmd(first.effectiveTo) >= v.joiningDate)) {
        await tx.shiftAssignment.update({ where: { id: first.id }, data: { effectiveFrom: ymdToDb(v.joiningDate) } });
      }

      await writeAudit(
        {
          actorId: actor.id,
          action: "UPDATE",
          entity: "Employee",
          entityId: id,
          before: { ...snapshot(before), code: before.code, username: before.user?.username ?? null, shiftId: current?.shiftId ?? null, punchBranchIds: beforePunchBranches, login: beforeLogin },
          after: { ...snapshot(after), code: after.code, username: before.user || password ? v.username || null : null, shiftId: v.shiftId, shiftFrom, ...(moved && { moveFrom }), punchBranchIds: [...punchBranchIds].sort((a, b) => a - b), login: afterLogin },
        },
        tx,
      );
    });

    // Anything that moves employment dates or shift changes past days' results.
    const changedFrom = [
      dbToYmd(before.joiningDate) !== v.joiningDate ? [dbToYmd(before.joiningDate), v.joiningDate].sort()[0]! : null,
      (before.exitDate ? dbToYmd(before.exitDate) : "") !== v.exitDate ? [before.exitDate ? dbToYmd(before.exitDate) : today, v.exitDate || today].sort()[0]! : null,
      shiftFrom,
      // A move changes which holidays and weekly offs apply from its date on.
      moved ? moveFrom : null,
    ]
      .filter((d): d is string => !!d)
      .sort()[0];
    if (changedFrom) await recomputeRange(id, changedFrom, today);
    // Approved leaves after a move may now fall on other holidays or weekly offs.
    const recounted = moved ? await recountLeaves(eachDate(moveFrom, addDays(moveFrom > today ? moveFrom : today, 400)), actor.id, "Moved to another branch, department or designation", id) : 0;

    revalidatePath("/employees");
    revalidatePath(`/employees/${id}`);
    return { ok: true, id, message: recounted ? `Changes saved · ${recounted} approved leave${recounted === 1 ? "" : "s"} counted again` : "Changes saved", tempPassword: password };
  } catch (err) {
    if (err instanceof Forbidden || err instanceof BadRole) return fail(err.message);
    const unique = uniqueError(err);
    if (unique) return unique;
    console.error("updateEmployee failed", err);
    return fail("Could not save the changes. Try again.");
  }
}

/** Soft delete: hides the employee and disables their sign-in; attendance history is kept. */
export async function deleteEmployee(id: number, reason: string): Promise<EmployeeResult> {
  try {
    const actor = await actionUser("employees.manage");
    z.number().int().positive().parse(id);
    await checkReach(actor, id);
    const parsedReason = z.string().trim().min(3, "Give a reason (at least 3 characters)").max(500).safeParse(reason);
    if (!parsedReason.success) return fail(parsedReason.error.issues[0]!.message, "reason");
    const e = await prisma.employee.findFirst({ where: { id, deletedAt: null }, include: { user: ACCOUNT } });
    if (!e) return fail("This employee no longer exists.");
    checkAccountAdmin(actor, e.user, "remove");

    await prisma.$transaction(async (tx) => {
      await tx.employee.update({ where: { id }, data: { deletedAt: new Date() } });
      // Their reports move up to nobody; HR can reassign them.
      await tx.employee.updateMany({ where: { managerId: id }, data: { managerId: null } });
      if (e.userId) await tx.user.update({ where: { id: e.userId }, data: { isActive: false, sessionVersion: { increment: 1 } } }); // old sessions stay dead if the account is turned back on
      if (e.user?.role === "SUPER_ADMIN") await keepASuperAdmin(tx);
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "Employee", entityId: id, before: { code: e.code, fullName: e.fullName }, reason: parsedReason.data }, tx);
    });
    revalidatePath("/employees");
    const held = await prisma.asset.count({ where: { employeeId: id, status: "ASSIGNED" } });
    return {
      ok: true,
      id,
      message: `${e.fullName} removed. Their attendance history is kept.${held ? ` They still hold ${held} asset${held === 1 ? "" : "s"}: take ${held === 1 ? "it" : "them"} back in Assets.` : ""}`,
    };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("deleteEmployee failed", err);
    return fail("Could not remove the employee. Try again.");
  }
}

/** Brings a removed employee back. Their sign-in stays off until HR turns it on in Edit. */
export async function restoreEmployee(id: number): Promise<EmployeeResult> {
  try {
    const actor = await actionUser("employees.manage");
    z.number().int().positive().parse(id);
    // Team-scoped managers can't see removed people, so restoring needs the full reach.
    if ((await scopeEmployeeIds(actor)) !== null) throw new Forbidden("Only people who can see the whole company can restore a removed employee.");
    const e = await prisma.employee.findFirst({ where: { id, deletedAt: { not: null } }, include: { user: ACCOUNT } });
    if (!e) return fail("This employee isn't in the removed list any more.");
    checkAccountAdmin(actor, e.user, "restore");

    await prisma.$transaction(async (tx) => {
      await tx.employee.update({ where: { id }, data: { deletedAt: null } });
      await writeAudit({ actorId: actor.id, action: "RESTORE", entity: "Employee", entityId: id, before: { deletedAt: e.deletedAt!.toISOString() }, after: { code: e.code, fullName: e.fullName } }, tx);
    });
    // Days missed while removed (the nightly close skips removed people) get filled in.
    const removedOn = istDate(e.deletedAt!);
    const joined = dbToYmd(e.joiningDate);
    await recomputeRange(id, removedOn < joined ? joined : removedOn, istDate());
    revalidatePath("/employees");
    return { ok: true, id, message: `${e.fullName} restored.${e.user ? " Turn their sign-in back on in Edit." : ""}` };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("restoreEmployee failed", err);
    return fail("Could not restore the employee. Try again.");
  }
}

/**
 * Permanent delete (Super Admin only) of an employee already in the removed list: their
 * attendance, requests, balances, reports and shift history go too. Cannot be undone.
 * `confirmCode` must repeat the employee code. The sign-in is deleted when nothing else points
 * at it; otherwise it is kept disabled (so the audit log still names who did what) with its
 * email, phone and username freed for reuse.
 */
export async function purgeEmployee(id: number, confirmCode: string): Promise<EmployeeResult> {
  try {
    const actor = await actionUser("employees.manage");
    if (!actor.isSuperAdmin) throw new Forbidden("Only a Super Admin can delete an employee permanently.");
    z.number().int().positive().parse(id);
    const e = await prisma.employee.findFirst({ where: { id, deletedAt: { not: null } } });
    if (!e) return fail("Remove the employee first. Only removed employees can be deleted permanently.");
    if (confirmCode.trim().toUpperCase() !== e.code.toUpperCase()) return fail(`Type ${e.code} to confirm.`, "confirm");
    if (e.userId === actor.id) throw new Forbidden("You can't delete your own record.");

    const records = await prisma.attendanceRecord.findMany({ where: { employeeId: id }, select: { id: true, punchInSelfie: true, punchOutSelfie: true } });
    const requests = await prisma.attendanceRequest.findMany({ where: { employeeId: id }, select: { attachmentPath: true } });
    const claims = await prisma.expenseClaim.findMany({ where: { employeeId: id }, select: { receiptPath: true } });
    const files = [e.photoPath, ...records.flatMap((r) => [r.punchInSelfie, r.punchOutSelfie]), ...requests.map((r) => r.attachmentPath), ...claims.map((c) => c.receiptPath)].filter(
      (f): f is string => !!f,
    );

    let keptUser = false;
    await prisma.$transaction(
      async (tx) => {
        await tx.importChange.deleteMany({ where: { recordId: { in: records.map((r) => r.id) } } });
        await tx.attendanceRecord.deleteMany({ where: { employeeId: id } });
        await tx.attendanceRequest.deleteMany({ where: { employeeId: id } });
        await tx.leaveBalance.deleteMany({ where: { employeeId: id } });
        await tx.leaveQuotaRule.deleteMany({ where: { employeeId: id } });
        await tx.dailyReport.deleteMany({ where: { employeeId: id } });
        await tx.shiftAssignment.deleteMany({ where: { employeeId: id } });
        await tx.expenseClaim.deleteMany({ where: { employeeId: id } });
        // Anything still with them goes back to the store; asset history keeps the events without the name.
        await tx.asset.updateMany({ where: { employeeId: id }, data: { employeeId: null, status: "AVAILABLE", assignedAt: null } });
        await tx.assetEvent.updateMany({ where: { employeeId: id }, data: { employeeId: null } });
        await tx.employee.updateMany({ where: { managerId: id }, data: { managerId: null } });
        await tx.employeePunchBranch.deleteMany({ where: { employeeId: id } });
        await tx.employee.delete({ where: { id } });

        if (e.userId) {
          const uid = e.userId;
          const [audits, approvals, entered, imports, announcements, reviews] = await Promise.all([
            tx.auditLog.count({ where: { actorId: uid } }),
            tx.attendanceRequest.count({ where: { approverId: uid } }),
            tx.attendanceRequest.count({ where: { enteredById: uid } }),
            tx.importBatch.count({ where: { createdById: uid } }),
            tx.announcement.count({ where: { createdById: uid } }),
            tx.dailyReport.count({ where: { reviewedById: uid } }),
          ]);
          if (audits + approvals + entered + imports + announcements + reviews === 0) {
            await tx.user.delete({ where: { id: uid } });
          } else {
            keptUser = true;
            await tx.user.update({ where: { id: uid }, data: { isActive: false, email: null, phone: null, username: null, sessionVersion: { increment: 1 } } });
          }
        }
        await writeAudit(
          { actorId: actor.id, action: "PURGE", entity: "Employee", entityId: id, before: { code: e.code, fullName: e.fullName, attendanceDays: records.length, requests: requests.length }, after: { signInKept: keptUser } },
          tx,
        );
      },
      { timeout: 60_000 },
    );
    await Promise.all(files.map((f) => unlink(path.join(STORAGE, f)).catch(() => {})));
    revalidatePath("/employees");
    return { ok: true, id, message: `${e.fullName} (${e.code}) deleted permanently.` };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("purgeEmployee failed", err);
    return fail("Could not delete the employee. Try again.");
  }
}

/** New temporary password; they must change it at next sign-in. Also clears a lockout. */
export async function resetEmployeePassword(id: number): Promise<EmployeeResult> {
  try {
    const actor = await actionUser("employees.manage");
    z.number().int().positive().parse(id);
    await checkReach(actor, id);
    const e = await prisma.employee.findFirst({ where: { id, deletedAt: null }, include: { user: ACCOUNT } });
    if (!e?.user) return fail("This employee has no sign-in account.");
    checkAccountAdmin(actor, e.user, "reset the password of");
    const password = tempPassword();
    await prisma.user.update({
      where: { id: e.user.id },
      // Signs the person out everywhere (web and app), like every other password reset.
      data: { passwordHash: await hashPassword(password), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, sessionVersion: { increment: 1 } },
    });
    clearLoginBlocks(e.user);
    await prisma.passwordResetToken.updateMany({ where: { userId: e.user.id, usedAt: null }, data: { usedAt: new Date() } });
    await writeAudit({ actorId: actor.id, action: "PASSWORD_RESET_BY_ADMIN", entity: "User", entityId: e.user.id });
    revalidatePath(`/employees/${id}`);
    return { ok: true, id, message: "Temporary password created", tempPassword: password };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("resetEmployeePassword failed", err);
    return fail("Could not reset the password. Try again.");
  }
}

const PHOTO_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_PHOTO = 2 * 1024 * 1024;

export async function uploadEmployeePhoto(id: number, form: FormData): Promise<EmployeeResult> {
  try {
    const actor = await actionUser("employees.manage");
    z.number().int().positive().parse(id);
    await checkReach(actor, id);
    const file = form.get("photo");
    if (!(file instanceof File) || file.size === 0) return fail("Choose a photo.");
    const ext = PHOTO_TYPES[file.type];
    if (!ext) return fail("Use a JPG, PNG or WebP image.");
    if (file.size > MAX_PHOTO) return fail("The photo must be 2 MB or smaller.");
    const e = await prisma.employee.findFirst({ where: { id, deletedAt: null } });
    if (!e) return fail("This employee no longer exists.");

    // The bytes must really be that kind of picture; the browser's file type can say anything.
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!looksLikeImage(bytes, ext)) return fail("Use a JPG, PNG or WebP image.");

    const rel = `photos/${id}-${Date.now()}.${ext}`;
    await mkdir(path.join(STORAGE, "photos"), { recursive: true });
    await writeFile(path.join(STORAGE, rel), bytes);
    await prisma.employee.update({ where: { id }, data: { photoPath: rel } });
    if (e.photoPath) await unlink(path.join(STORAGE, e.photoPath)).catch(() => {});
    await writeAudit({ actorId: actor.id, action: "PHOTO", entity: "Employee", entityId: id, before: { photo: e.photoPath }, after: { photo: rel } });
    revalidatePath(`/employees/${id}`);
    revalidatePath("/employees");
    return { ok: true, id, message: "Photo updated" };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("uploadEmployeePhoto failed", err);
    return fail("Could not upload the photo. Try again.");
  }
}
