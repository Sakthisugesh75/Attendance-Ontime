import "server-only";
import type { Role } from "@prisma/client";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { OfficeState } from "@/lib/access/office";
import { loadOfficeState } from "@/lib/access/office-gate";
import { accessOf, branchLimitOf, can, canAny, type Permission, type Scope } from "@/lib/access/permissions";
import { reachIds } from "@/lib/access/team";
import { limitToBranches } from "@/lib/branch-rules";
import { auth } from "@/lib/auth";
import { bearerClaims } from "@/lib/mobile/devices";
import { isAndroidPhoneBrowser } from "@/lib/phone-browser";
import { websiteOnPhoneFor } from "@/lib/phone-web";
import { prisma } from "@/lib/prisma";
import { appRequest } from "@/lib/request-scope";

export type SessionUser = {
  id: number;
  name: string;
  email: string;
  role: Role;
  employeeId: number | null;
  isSuperAdmin: boolean;
  permissions: Permission[];
  scope: Scope;
  roleName: string;
  /** Branches the role is limited to (null = every branch) */
  branchIds: number[] | null;
  /** Has an employee record and is expected to send daily reports (own setting, else the role's switch). */
  writesReports: boolean;
  /**
   * Office-only roles: where they stand. When "outside", permissions above are already cut to the
   * plain employee's (none, own records only) for this request.
   */
  office: OfficeState;
};

/** Thrown by server actions when the caller may not do something. */
export class Forbidden extends Error {
  constructor(message = "You don't have permission to do that.") {
    super(message);
  }
}

/**
 * The signed-in user with their CURRENT access, read from the database once per request.
 * A role change, disabled sign-in or "sign out everywhere" takes effect on the next request,
 * not at the next sign-in. Returns null when there is no valid session.
 */
const currentUser = cache(async (): Promise<(SessionUser & { mustChangePassword: boolean }) | null> => {
  const who = await signedIn();
  if (!who) return null;
  const row = await prisma.user.findUnique({
    where: { id: who.userId },
    include: {
      accessRole: { include: { branches: { select: { branchId: true } } } },
      employee: { select: { id: true, fullName: true, deletedAt: true, reportRequired: true, remoteAllowedUntil: true, phoneWeb: true, department: { select: { phoneWeb: true } } } },
    },
  });
  if (!row || !row.isActive || row.sessionVersion !== who.sessionVersion) return null;
  // People who must use the app on an Android phone (own, department or role setting): a website
  // session from a phone browser is not valid (the proxy sends those pages to /app; this also
  // closes server actions and API routes).
  if (who.via === "web" && isAndroidPhoneBrowser(await requestHeaders()) && !(await websiteOnPhoneFor(row))) return null;
  const employeeId = row.employee && !row.employee.deletedAt ? row.employee.id : null;
  const full = accessOf(row);
  const office = await loadOfficeState({
    isSuperAdmin: full.isSuperAdmin,
    officeOnly: !!row.accessRole?.officeOnly,
    employeeId,
    remoteAllowedUntil: row.employee?.remoteAllowedUntil ?? null,
    officeOkUntil: row.officeOkUntil,
    officeCheckedAt: row.officeCheckedAt,
  });
  // Outside the office: self-service only. Every page, action and route checks these, so this one
  // place closes the HR parts of the app; the role name stays so people know what they'll get back.
  const access = office.mode === "outside" ? { ...full, permissions: [] as Permission[], scope: "SELF" as Scope } : full;
  return {
    id: row.id,
    name: row.employee?.fullName || row.name || row.email || "User",
    email: row.email ?? "",
    role: row.role,
    employeeId,
    writesReports: !!row.employee && !row.employee.deletedAt && (row.employee.reportRequired ?? row.accessRole?.dailyReports ?? true),
    mustChangePassword: row.mustChangePassword,
    branchIds: branchLimitOf(row),
    ...access,
    office,
  };
});

async function requestHeaders() {
  try {
    return await headers();
  } catch {
    return null;
  }
}

/**
 * Who is calling: the website's session cookie, or the mobile app's `Authorization: Bearer` token
 * (lib/mobile/devices.ts). Everything after this is the same for both, so the app follows every
 * permission, scope, branch and office-only rule of the website.
 */
async function signedIn(): Promise<{ userId: number; sessionVersion: number; via: "web" | "app" } | null> {
  let authorization: string | null = null;
  try {
    const h = await headers();
    // The app's token counts only in the app's routes (withUser, the picture route): there its
    // phone's signature is checked. A copied app token must not reach server actions or the
    // website's other routes (backups, exports, payroll files).
    authorization = h.get("next-action") || !appRequest.getStore() ? null : h.get("authorization");
  } catch {
    // Outside a request (scripts, build): only a session could apply
  }
  // A request carrying the app's token is the app's, whatever cookie the client also sends.
  if (authorization?.startsWith("Bearer ")) {
    const claims = await bearerClaims(authorization);
    return claims ? { userId: claims.uid, sessionVersion: claims.sv, via: "app" } : null;
  }
  const session = await auth();
  return session?.user ? { userId: Number(session.user.id), sessionVersion: session.user.sessionVersion ?? 0, via: "web" } : null;
}

/** For pages: the signed-in user, or a redirect to /login. */
export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  return user;
}

/** For pages: the signed-in user holding at least one of `permissions`, or a redirect to the dashboard. */
export async function requirePermission(...permissions: Permission[]): Promise<SessionUser> {
  const user = await requireUser();
  if (permissions.length && !canAny(user, ...permissions)) redirect("/dashboard");
  return user;
}

/** For server actions and route handlers: the user (holding at least one of `permissions`) or a thrown Forbidden. */
export async function actionUser(...permissions: Permission[]): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) throw new Forbidden("Your session has ended. Sign in again.");
  if (permissions.length && !canAny(user, ...permissions)) throw new Forbidden();
  return user;
}

/** Same as actionUser, for route handlers that answer with a status code instead of throwing. */
export async function routeUser(...permissions: Permission[]): Promise<{ user: SessionUser } | { status: 401 | 403 }> {
  const user = await currentUser();
  if (!user) return { status: 401 };
  // Until the new password is set, nothing that needs a permission (exports, backups, payroll files).
  if (user.mustChangePassword && permissions.length) return { status: 403 };
  if (permissions.length && !canAny(user, ...permissions)) return { status: 403 };
  return { user };
}

export const hasPermission = (user: Pick<SessionUser, "isSuperAdmin" | "permissions">, permission: Permission) => can(user, permission);

/**
 * Which employees a user's permissions reach: null = everyone (scope ALL); otherwise a list of
 * employee ids: TEAM = themselves + everyone reporting to them, directly or through others;
 * SELF = only themselves. Add `id: { in: ids }` / `employeeId: { in: ids }` to queries when not null.
 */
type ReachUser = Pick<SessionUser, "scope" | "employeeId" | "isSuperAdmin"> & { branchIds?: number[] | null };

/**
 * A branch-limited role (e.g. "Chennai HR") narrows this further to the people in its branches,
 * always keeping the user's own record.
 */
export const scopeEmployeeIds = cache(async (user: ReachUser): Promise<number[] | null> => {
  const branchIds = user.isSuperAdmin ? null : (user.branchIds ?? null);
  const needsLinks = !user.isSuperAdmin && user.scope === "TEAM" && !!user.employeeId;
  const staff =
    needsLinks || branchIds
      ? await prisma.employee.findMany({ where: { deletedAt: null }, select: { id: true, managerId: true, branchId: true } })
      : [];
  const reach = reachIds(user, user.employeeId, needsLinks ? staff : []);
  return limitToBranches(reach, branchIds, staff, user.employeeId);
});

/** True when the employee is within the user's reach. */
export async function canReachEmployee(user: ReachUser, employeeId: number): Promise<boolean> {
  const ids = await scopeEmployeeIds(user);
  return ids === null || ids.includes(employeeId);
}

/** Prisma filter for employees in reach (spread into a where clause). */
export async function employeeScopeWhere(user: ReachUser): Promise<{ id?: { in: number[] } }> {
  const ids = await scopeEmployeeIds(user);
  return ids === null ? {} : { id: { in: ids } };
}
