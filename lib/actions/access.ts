"use server";

import { randomInt } from "node:crypto";
import { hashPassword } from "@/lib/password";
import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assignAccessRole } from "@/lib/access/assign";
import { branchAssignError, cleanPermissions, type Scope } from "@/lib/access/permissions";
import { writeAudit } from "@/lib/audit";
import { clearLoginBlocks } from "@/lib/credentials";
import { resetDevices } from "@/lib/mobile/devices";
import { prisma } from "@/lib/prisma";
import { TWO_STEP_OFF } from "@/lib/two-step";
import { actionUser, canReachEmployee, Forbidden, scopeEmployeeIds, type SessionUser } from "@/lib/session";
import { accountRankError, diffPermissions, grantError, roleDeleteError, roleEditError, roleSchema, userActionError, type RoleInput, type UserOp } from "@/lib/validations/access";

export type AccessResult = { ok: true; message: string; id?: number; tempPassword?: string } | { ok: false; error: string; field?: string };

const fail = (error: string, field?: string): AccessResult => ({ ok: false, error, field });
const id = z.number().int().positive();

function handle(err: unknown, what: string): AccessResult {
  if (err instanceof Forbidden) return fail(err.message);
  if (err instanceof GuardError) return fail(err.message);
  const e = err as { code?: string; meta?: { target?: string | string[] } };
  if (e?.code === "P2002") return fail("Another role already has this name.", "name");
  console.error(`${what} failed`, err);
  return fail("Something went wrong. Try again.");
}

/** A guard-rail refusal raised inside a transaction (rolls it back). */
class GuardError extends Error {}

function revalidate(userId?: number) {
  revalidatePath("/access");
  if (userId) revalidatePath(`/access/users/${userId}`);
}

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

const roleSnapshot = (r: { name: string; description: string; scope: Scope; permissions: unknown; dailyReports: boolean; officeOnly: boolean }, branchIds?: number[]) => ({
  name: r.name,
  description: r.description,
  scope: r.scope,
  dailyReports: r.dailyReports,
  officeOnly: r.officeOnly,
  permissions: cleanPermissions(r.permissions),
  ...(branchIds && { branches: branchIds.length ? branchIds : "all" }),
});

/**
 * The branches a role will be limited to: existing branches only. Someone who is branch-limited
 * themselves can only give out roles inside their own branches (no widening their own reach).
 */
async function roleBranches(actor: SessionUser, ids: number[]): Promise<{ ok: true; ids: number[] } | { ok: false; error: string }> {
  const rows = ids.length ? await prisma.branch.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true } }) : [];
  const valid = rows.map((r) => r.id).sort((a, b) => a - b);
  if (actor.branchIds && !actor.isSuperAdmin) {
    if (!valid.length || valid.some((id) => !actor.branchIds!.includes(id))) return { ok: false, error: "You can only make roles limited to your own branches." };
  }
  return { ok: true, ids: valid };
}

// ---- Roles --------------------------------------------------------------------------

const OWN_ROLE = "You can't change the role you have yourself. Ask a Super Admin.";

/** Editing or deleting the role you hold would change your own access; only Super Admins (whose access never depends on it) may. */
async function holdsRole(actor: SessionUser, roleId: number) {
  if (actor.isSuperAdmin) return false;
  const me = await prisma.user.findUnique({ where: { id: actor.id }, select: { accessRoleId: true } });
  return me?.accessRoleId === roleId;
}

export async function createRole(input: RoleInput): Promise<AccessResult> {
  try {
    const actor = await actionUser("access.manage");
    const parsed = roleSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    const grant = grantError(actor, v.permissions, v.scope);
    if (grant) return fail(grant);
    const branches = await roleBranches(actor, v.branchIds);
    if (!branches.ok) return fail(branches.error, "branchIds");

    const role = await prisma.$transaction(async (tx) => {
      const created = await tx.accessRole.create({
        data: { name: v.name, description: v.description, scope: v.scope, permissions: cleanPermissions(v.permissions), dailyReports: v.dailyReports, officeOnly: v.officeOnly, branches: { create: branches.ids.map((branchId) => ({ branchId })) } },
      });
      await writeAudit({ actorId: actor.id, action: "ROLE_CREATE", entity: "AccessRole", entityId: created.id, after: roleSnapshot(created, branches.ids) }, tx);
      return created;
    });
    revalidate();
    return { ok: true, id: role.id, message: `Role "${role.name}" created` };
  } catch (err) {
    return handle(err, "createRole");
  }
}

export async function updateRole(roleId: number, input: RoleInput): Promise<AccessResult> {
  try {
    const actor = await actionUser("access.manage");
    id.parse(roleId);
    const parsed = roleSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;

    const before = await prisma.accessRole.findUnique({ where: { id: roleId }, include: { branches: { select: { branchId: true } } } });
    if (!before) return fail("This role no longer exists.");
    const editError = roleEditError(before, v);
    if (editError) return fail(editError, editError.includes("renamed") ? "name" : undefined);
    const grant = grantError(actor, v.permissions, v.scope);
    if (grant) return fail(grant);
    if (await holdsRole(actor, roleId)) return fail(OWN_ROLE);
    if (!actor.isSuperAdmin) {
      // A role change reaches everyone who holds it, so the same rules as changing one person apply:
      // no lowering people above you, and no changing people outside your team or branches.
      if (grantError(actor, cleanPermissions(before.permissions), before.scope)) {
        return fail("People with this role have access you don't have, so you can't change it. Ask someone with wider access.");
      }
      const reach = await scopeEmployeeIds(actor);
      if (reach !== null) {
        const holders = await prisma.user.findMany({
          // People with no role use the built-in Employee role.
          where: { OR: [{ accessRoleId: roleId }, ...(before.systemKey === "EMPLOYEE" ? [{ accessRoleId: null, role: { not: "SUPER_ADMIN" as const } }] : [])] },
          select: { employee: { select: { id: true } } },
        });
        if (holders.some((h) => !h.employee || !reach.includes(h.employee.id))) {
          return fail("Some people with this role are outside your team or branches, so you can't change it. Ask someone who reaches everyone.");
        }
      }
    }
    const branches = before.systemKey === "SUPER_ADMIN" ? { ok: true as const, ids: [] } : await roleBranches(actor, v.branchIds ?? []);
    if (!branches.ok) return fail(branches.error, "branchIds");

    const after = await prisma.$transaction(async (tx) => {
      const updated = await tx.accessRole.update({
        where: { id: roleId },
        // The Super Admin role is never office-only (it must always be able to fix things).
        data: { name: v.name, description: v.description, scope: v.scope, permissions: cleanPermissions(v.permissions), dailyReports: v.dailyReports, officeOnly: before.systemKey === "SUPER_ADMIN" ? false : v.officeOnly },
      });
      await tx.accessRoleBranch.deleteMany({ where: { roleId } });
      if (branches.ids.length) await tx.accessRoleBranch.createMany({ data: branches.ids.map((branchId) => ({ roleId, branchId })) });
      const { added, removed } = diffPermissions(cleanPermissions(before.permissions), cleanPermissions(updated.permissions));
      await writeAudit(
        {
          actorId: actor.id,
          action: "ROLE_UPDATE",
          entity: "AccessRole",
          entityId: roleId,
          before: roleSnapshot(before, before.branches.map((b) => b.branchId)),
          after: { ...roleSnapshot(updated, branches.ids), added, removed },
        },
        tx,
      );
      return updated;
    });
    revalidate();
    return { ok: true, id: after.id, message: `Role "${after.name}" saved. People with it get the change on their next click.` };
  } catch (err) {
    return handle(err, "updateRole");
  }
}

/** Deletes a custom role. When people still have it, `moveToRoleId` says where they go (in the same transaction). */
export async function deleteRole(roleId: number, moveToRoleId?: number | null): Promise<AccessResult> {
  try {
    const actor = await actionUser("access.manage");
    id.parse(roleId);
    if (moveToRoleId != null) id.parse(moveToRoleId);

    const moved = await prisma.$transaction(async (tx) => {
      const role = await tx.accessRole.findUnique({ where: { id: roleId }, include: { users: { select: { id: true } } } });
      if (!role) throw new GuardError("This role no longer exists.");
      if (!actor.isSuperAdmin && role.users.some((u) => u.id === actor.id)) throw new GuardError(OWN_ROLE);
      const moveTo = moveToRoleId ? await tx.accessRole.findUnique({ where: { id: moveToRoleId }, include: { branches: { select: { branchId: true } } } }) : null;
      if (moveToRoleId && !moveTo) throw new GuardError("The role to move people to no longer exists.");
      const error = roleDeleteError({ id: role.id, systemKey: role.systemKey, userCount: role.users.length }, moveTo, actor);
      if (error) throw new GuardError(error);
      // Moving people off a role wider than your own would change accounts above you.
      if (role.users.length && grantError(actor, cleanPermissions(role.permissions), role.scope)) {
        throw new GuardError("People with this role have access you don't have. Ask someone with wider access to move them.");
      }
      if (role.users.length && moveTo && moveTo.systemKey !== "SUPER_ADMIN") {
        const grant = grantError(actor, cleanPermissions(moveTo.permissions), moveTo.scope);
        const branch = branchAssignError(actor.isSuperAdmin ? null : actor.branchIds, { scope: moveTo.scope, branchIds: moveTo.branches.map((b) => b.branchId) });
        if (grant || branch) throw new GuardError(grant ?? branch!);
      }

      for (const u of role.users) {
        await assignAccessRole(tx, u.id, moveTo!.id);
        await writeAudit({ actorId: actor.id, action: "USER_ROLE", entity: "User", entityId: u.id, before: { role: role.name }, after: { role: moveTo!.name }, reason: `Role "${role.name}" deleted` }, tx);
      }
      // Remove its branch limits first: not every MySQL install enforces the cascade.
      await tx.accessRoleBranch.deleteMany({ where: { roleId } });
      await tx.accessRole.delete({ where: { id: roleId } });
      await writeAudit(
        { actorId: actor.id, action: "ROLE_DELETE", entity: "AccessRole", entityId: roleId, before: roleSnapshot(role), after: moveTo ? { movedUsers: role.users.length, movedTo: moveTo.name } : undefined },
        tx,
      );
      return { name: role.name, count: role.users.length, to: moveTo?.name };
    });
    revalidate();
    return { ok: true, message: moved.count ? `Role "${moved.name}" deleted; ${moved.count} moved to ${moved.to}` : `Role "${moved.name}" deleted` };
  } catch (err) {
    return handle(err, "deleteRole");
  }
}

// ---- Users --------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

/**
 * Loads the target and applies the guard rails for `op`, inside the transaction that makes the change:
 * the target must be in the actor's team/branches and hold no more access than the actor.
 */
async function guardedTarget(tx: Tx, actor: SessionUser, userId: number, op: UserOp, newRoleIsSuperAdmin?: boolean) {
  const target = await tx.user.findUnique({
    where: { id: userId },
    include: {
      accessRole: { select: { name: true, permissions: true, scope: true, branches: { select: { branchId: true } } } },
      employee: { select: { id: true, fullName: true } },
    },
  });
  if (!target) throw new GuardError("This account no longer exists.");
  const activeSuperAdmins = await tx.user.count({ where: { role: "SUPER_ADMIN", isActive: true } });
  const error = userActionError(actor, { id: target.id, isSuperAdmin: target.role === "SUPER_ADMIN", isActive: target.isActive }, op, { activeSuperAdmins, newRoleIsSuperAdmin });
  if (error) throw new GuardError(error);
  if (!actor.isSuperAdmin) {
    // Team / branch reach: accounts without an employee record are only for people who reach everyone.
    const inReach = target.employee ? await canReachEmployee(actor, target.employee.id) : (await scopeEmployeeIds(actor)) === null;
    if (!inReach) throw new GuardError("This person is outside your team or branches.");
    const rank = accountRankError(actor, {
      isSuperAdmin: target.role === "SUPER_ADMIN",
      permissions: cleanPermissions(target.accessRole?.permissions),
      scope: target.accessRole?.scope ?? "SELF",
      branchIds: target.accessRole?.branches.map((b) => b.branchId) ?? [],
    });
    if (rank) throw new GuardError(rank);
  }
  const name = target.employee?.fullName || target.name || target.username || target.email || `User #${target.id}`;
  const roleName = target.role === "SUPER_ADMIN" ? "Super Admin" : (target.accessRole?.name ?? "Employee");
  return { target, name, roleName };
}

export async function changeUserRole(userId: number, roleId: number): Promise<AccessResult> {
  try {
    const actor = await actionUser("access.manage");
    id.parse(userId);
    id.parse(roleId);
    const result = await prisma.$transaction(async (tx) => {
      const role = await tx.accessRole.findUnique({ where: { id: roleId }, include: { branches: { select: { branchId: true } } } });
      if (!role) throw new GuardError("This role no longer exists.");
      const branchError = branchAssignError(actor.isSuperAdmin ? null : actor.branchIds, { scope: role.scope, branchIds: role.branches.map((b) => b.branchId) });
      if (branchError) throw new GuardError(branchError);
      // The new role may hold only what the actor holds (Super Admin is handled by guardedTarget).
      const grant = role.systemKey === "SUPER_ADMIN" ? null : grantError(actor, cleanPermissions(role.permissions), role.scope);
      if (grant) throw new GuardError(grant);
      const { target, name, roleName } = await guardedTarget(tx, actor, userId, "role", role.systemKey === "SUPER_ADMIN");
      if (target.accessRoleId === role.id) return { name, role: role.name, unchanged: true };
      await assignAccessRole(tx, userId, role.id);
      await writeAudit({ actorId: actor.id, action: "USER_ROLE", entity: "User", entityId: userId, before: { role: roleName }, after: { role: role.name } }, tx);
      return { name, role: role.name, unchanged: false };
    });
    revalidate(userId);
    return { ok: true, message: result.unchanged ? `${result.name} already has ${result.role}` : `${result.name} is now ${result.role}` };
  } catch (err) {
    return handle(err, "changeUserRole");
  }
}

/** Disabling also bumps the session version, so re-enabling later doesn't revive old sessions. */
export async function setUserActive(userId: number, active: boolean): Promise<AccessResult> {
  try {
    const actor = await actionUser("access.manage");
    id.parse(userId);
    z.boolean().parse(active);
    const name = await prisma.$transaction(async (tx) => {
      const { target, name } = await guardedTarget(tx, actor, userId, active ? "enable" : "disable");
      if (target.isActive === active) return name;
      await tx.user.update({ where: { id: userId }, data: active ? { isActive: true } : { isActive: false, sessionVersion: { increment: 1 } } });
      await writeAudit({ actorId: actor.id, action: active ? "USER_ENABLE" : "USER_DISABLE", entity: "User", entityId: userId, before: { isActive: target.isActive }, after: { isActive: active } }, tx);
      return name;
    });
    revalidate(userId);
    return { ok: true, message: active ? `${name} can sign in again` : `${name} can no longer sign in and was signed out` };
  } catch (err) {
    return handle(err, "setUserActive");
  }
}

export async function unlockUser(userId: number): Promise<AccessResult> {
  try {
    const actor = await actionUser("access.manage");
    id.parse(userId);
    const name = await prisma.$transaction(async (tx) => {
      const { target, name } = await guardedTarget(tx, actor, userId, "unlock");
      await tx.user.update({ where: { id: userId }, data: { lockedUntil: null, failedLoginCount: 0 } });
      clearLoginBlocks(target);
      await writeAudit(
        { actorId: actor.id, action: "USER_UNLOCK", entity: "User", entityId: userId, before: { lockedUntil: target.lockedUntil, failedLoginCount: target.failedLoginCount }, after: { lockedUntil: null, failedLoginCount: 0 } },
        tx,
      );
      return name;
    });
    revalidate(userId);
    return { ok: true, message: `${name} is unlocked` };
  } catch (err) {
    return handle(err, "unlockUser");
  }
}

/** New temporary password (shown once), forced change on next sign-in, unlocked, and signed out everywhere. */
export async function resetUserPassword(userId: number): Promise<AccessResult> {
  try {
    const actor = await actionUser("access.manage");
    id.parse(userId);
    const password = tempPassword();
    const passwordHash = await hashPassword(password);
    const name = await prisma.$transaction(async (tx) => {
      const { target, name } = await guardedTarget(tx, actor, userId, "reset");
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, mustChangePassword: true, lockedUntil: null, failedLoginCount: 0, sessionVersion: { increment: 1 } },
      });
      // A new password makes every reset link still waiting in the mailbox useless.
      await tx.passwordResetToken.updateMany({ where: { userId: userId, usedAt: null }, data: { usedAt: new Date() } });
      clearLoginBlocks(target);
      await writeAudit(
        {
          actorId: actor.id,
          action: "PASSWORD_RESET_BY_ADMIN",
          entity: "User",
          entityId: userId,
          before: { mustChangePassword: target.mustChangePassword, locked: !!(target.lockedUntil && target.lockedUntil > new Date()), sessionVersion: target.sessionVersion },
          after: { mustChangePassword: true, locked: false, sessionVersion: target.sessionVersion + 1 },
        },
        tx,
      );
      return name;
    });
    revalidate(userId);
    return { ok: true, message: `New temporary password for ${name}`, tempPassword: password };
  } catch (err) {
    return handle(err, "resetUserPassword");
  }
}

export async function signOutEverywhere(userId: number): Promise<AccessResult> {
  try {
    const actor = await actionUser("access.manage");
    id.parse(userId);
    const name = await prisma.$transaction(async (tx) => {
      const { target, name } = await guardedTarget(tx, actor, userId, "signout");
      await tx.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
      await writeAudit({ actorId: actor.id, action: "SIGN_OUT_EVERYWHERE", entity: "User", entityId: userId, before: { sessionVersion: target.sessionVersion }, after: { sessionVersion: target.sessionVersion + 1 } }, tx);
      return name;
    });
    revalidate(userId);
    return { ok: true, message: `${name} was signed out on every device` };
  } catch (err) {
    return handle(err, "signOutEverywhere");
  }
}

/**
 * "Reset phone": signs the mobile app out on every phone of this account, so the person can sign
 * in on a new phone (one phone per employee). Their password and website sessions don't change.
 */
export async function resetUserPhone(userId: number): Promise<AccessResult> {
  try {
    const actor = await actionUser("access.manage");
    id.parse(userId);
    const { name, phones } = await prisma.$transaction(async (tx) => {
      const { name } = await guardedTarget(tx, actor, userId, "phone");
      const devices = await tx.mobileDevice.findMany({ where: { userId, revokedAt: null }, select: { name: true } });
      return { name, phones: devices.map((d) => d.name) };
    });
    if (!phones.length) return fail(`${name} isn't signed in to the app on any phone.`);
    await resetDevices(userId);
    await writeAudit({ actorId: actor.id, action: "MOBILE_PHONE_RESET", entity: "User", entityId: userId, before: { phones }, after: { phones: [] } });
    revalidate(userId);
    return { ok: true, message: `${name} can now sign in to the app on a new phone` };
  } catch (err) {
    return handle(err, "resetUserPhone");
  }
}

/**
 * For someone who lost the phone with their authenticator app (and their recovery codes): turns
 * their two-step sign-in off so their password works alone again. Turning it on is only ever their
 * own choice, so there is no admin "turn on".
 */
export async function resetUserTwoStep(userId: number): Promise<AccessResult> {
  try {
    const actor = await actionUser("access.manage");
    id.parse(userId);
    const name = await prisma.$transaction(async (tx) => {
      const { target, name } = await guardedTarget(tx, actor, userId, "twostep");
      if (!target.twoStepEnabledAt) throw new GuardError(`${name} doesn't have two-step sign-in on.`);
      await tx.user.update({ where: { id: userId }, data: TWO_STEP_OFF });
      return name;
    });
    await writeAudit({ actorId: actor.id, action: "TWO_STEP_RESET_BY_ADMIN", entity: "User", entityId: userId, before: { twoStep: "on" }, after: { twoStep: "off" } });
    await prisma.notification.create({
      data: {
        userId,
        title: "Two-step sign-in was turned off",
        body: `${actor.name} turned off two-step sign-in for your account. Your password alone signs you in now; turn it on again in Sign-in security.`,
        link: "/security",
      },
    });
    revalidate(userId);
    return { ok: true, message: `Two-step sign-in is off for ${name}. Their password alone signs them in now.` };
  } catch (err) {
    return handle(err, "resetUserTwoStep");
  }
}
