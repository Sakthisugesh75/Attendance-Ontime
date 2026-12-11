import "server-only";
import { prisma } from "@/lib/prisma";
import { websiteOnPhoneAllowed } from "@/lib/phone-web-rule";

/** What a user lookup needs for the phone browser rule (lib/phone-web-rule.ts). */
export const PHONE_WEB_SELECT = {
  role: true,
  accessRole: { select: { phoneWeb: true } },
  employee: { select: { phoneWeb: true, deletedAt: true, department: { select: { phoneWeb: true } } } },
} as const;

type PhoneWebRow = {
  role: string;
  accessRole: { phoneWeb: boolean } | null;
  employee: { phoneWeb: boolean | null; deletedAt: Date | null; department: { phoneWeb: boolean | null } | null } | null;
};

// People without a role linked count as "Employee" everywhere else, so the Employee role's switch applies to them too.
let employeeRole: { value: boolean; at: number } | null = null;
async function employeeRoleSwitch(): Promise<boolean> {
  if (employeeRole && Date.now() - employeeRole.at < 30_000) return employeeRole.value;
  const row = await prisma.accessRole.findFirst({ where: { systemKey: "EMPLOYEE" }, select: { phoneWeb: true } });
  employeeRole = { value: row?.phoneWeb ?? true, at: Date.now() };
  return employeeRole.value;
}

/** The rule for a user row loaded with PHONE_WEB_SELECT: may they use the website in an Android phone's browser? */
export async function websiteOnPhoneFor(row: PhoneWebRow): Promise<boolean> {
  const employee = row.employee && !row.employee.deletedAt ? row.employee : null;
  const role = row.accessRole ? row.accessRole.phoneWeb : row.role === "SUPER_ADMIN" ? true : await employeeRoleSwitch();
  return websiteOnPhoneAllowed({ role, department: employee?.department?.phoneWeb ?? null, person: employee?.phoneWeb ?? null });
}

/** True when this user must use the app on an Android phone. */
export async function appOnlyOnPhone(userId: number): Promise<boolean> {
  const row = await prisma.user.findUnique({ where: { id: userId }, select: PHONE_WEB_SELECT });
  return !!row && !(await websiteOnPhoneFor(row));
}
