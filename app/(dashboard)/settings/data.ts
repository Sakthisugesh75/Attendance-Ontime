import "server-only";
import { ruleInForce, type WeeklyOffPattern } from "@/lib/attendance/weekly-off";
import { permissionHolders } from "@/lib/access/recipients";
import { prisma } from "@/lib/prisma";
import { scopeEmployeeIds, type SessionUser } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { dbToYmd, istDate } from "@/lib/time";
import { describePattern, detectPolicy } from "@/lib/validations/settings";
import { officeNetworkSuggestions } from "@/lib/office-sightings";

/** View models for each settings tab; only the open tab's data is loaded. */

export async function companyData() {
  return (await getSettings("company")).company;
}

export async function workingWeekData() {
  const today = istDate();
  const rows = await prisma.weeklyOffRule.findMany({
    orderBy: { effectiveFrom: "desc" },
    include: { shift: { select: { name: true } }, department: { select: { name: true } }, designation: { select: { name: true } } },
  });
  const rules = rows.map((r) => {
    const pattern = r.pattern as WeeklyOffPattern;
    return {
      id: r.id,
      shiftId: r.shiftId,
      shiftName: r.shift?.name ?? null,
      departmentId: r.departmentId,
      designationId: r.designationId,
      groupName: r.designation?.name ?? r.department?.name ?? null,
      inherit: r.inherit,
      effectiveFrom: dbToYmd(r.effectiveFrom),
      pattern,
      policy: detectPolicy(pattern),
      label: describePattern(pattern),
      customOffDates: (r.customOffDates as string[] | null) ?? [],
      customWorkDates: (r.customWorkDates as string[] | null) ?? [],
    };
  });
  const company = rules.filter((r) => r.shiftId === null && !r.departmentId && !r.designationId);
  const current = ruleInForce(company, today, null);

  // Department / designation policies, one entry per group with its current and upcoming rules.
  const [departments, designations] = await Promise.all([
    prisma.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, _count: { select: { employees: { where: { deletedAt: null, status: { not: "EXITED" } } } } } } }),
    prisma.designation.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, _count: { select: { employees: { where: { deletedAt: null, status: { not: "EXITED" } } } } } } }),
  ]);
  const groupOf = (target: "department" | "designation", g: { id: number; name: string; _count: { employees: number } }) => {
    const own = rules.filter((r) => (target === "designation" ? r.designationId === g.id : r.departmentId === g.id && !r.designationId)).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    if (!own.length) return null;
    const inForce = own.find((r) => r.effectiveFrom <= today) ?? null;
    return {
      key: `${target}:${g.id}`,
      target,
      targetId: g.id,
      name: g.name,
      employees: g._count.employees,
      /** null or an "inherit" rule = following the company policy today */
      current: inForce && !inForce.inherit ? inForce : null,
      upcoming: own.filter((r) => r.effectiveFrom > today).reverse(),
      history: own,
    };
  };
  const groups = [...designations.map((d) => groupOf("designation", d)), ...departments.map((d) => groupOf("department", d))].filter((g): g is NonNullable<typeof g> => !!g);
  const holidays = await prisma.holiday.findMany({
    where: { date: { gte: new Date(`${today.slice(0, 4)}-01-01T00:00:00.000Z`) } },
    select: { date: true, name: true },
    orderBy: { date: "asc" },
  });
  return {
    today,
    rules: company,
    shiftRules: rules.filter((r) => r.shiftId !== null),
    currentId: current?.id ?? null,
    groups,
    departments: departments.map((d) => ({ id: d.id, name: d.name, employees: d._count.employees })),
    designations: designations.map((d) => ({ id: d.id, name: d.name, employees: d._count.employees })),
    holidays: holidays.map((h) => ({ date: dbToYmd(h.date), name: h.name })),
  };
}
export type WorkingWeekData = Awaited<ReturnType<typeof workingWeekData>>;

export async function shiftsData() {
  const today = new Date(`${istDate()}T00:00:00.000Z`);
  const shifts = await prisma.shift.findMany({
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    include: {
      days: { orderBy: { weekday: "asc" } },
      _count: { select: { assignments: true } },
      assignments: { where: { effectiveFrom: { lte: today }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }], employee: { deletedAt: null } }, select: { employeeId: true } },
    },
  });
  return shifts.map((s) => ({
    id: s.id,
    name: s.name,
    isDefault: s.isDefault,
    graceMinutes: s.graceMinutes,
    fullDayMinutes: s.fullDayMinutes,
    halfDayMinutes: s.halfDayMinutes,
    earlyLeaveMinutes: s.earlyLeaveMinutes,
    overtimeAfterMinutes: s.overtimeAfterMinutes,
    days: s.days.map((d) => ({ weekday: d.weekday, startTime: d.startTime, endTime: d.endTime, fullDayMinutes: d.fullDayMinutes })),
    assignments: s._count.assignments,
    currentEmployees: new Set(s.assignments.map((a) => a.employeeId)).size,
  }));
}
export type ShiftRow = Awaited<ReturnType<typeof shiftsData>>[number];

export async function leaveTypesData() {
  const year = Number(istDate().slice(0, 4));
  const [types, balances, activeEmployees, rules, designations, employees] = await Promise.all([
    prisma.leaveType.findMany({ orderBy: [{ isActive: "desc" }, { code: "asc" }], include: { _count: { select: { requests: true } }, designations: { select: { designationId: true } } } }),
    prisma.leaveBalance.groupBy({ by: ["year"], _count: { _all: true }, where: { year: { in: [year, year + 1] } } }),
    prisma.employee.count({ where: { deletedAt: null, status: { not: "EXITED" } } }),
    prisma.leaveQuotaRule.findMany({
      include: { leaveType: { select: { code: true, name: true } }, designation: { select: { name: true, employees: { where: { deletedAt: null, status: { not: "EXITED" } }, select: { id: true } } } }, employee: { select: { fullName: true, code: true, deletedAt: true } } },
    }),
    prisma.designation.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, employees: { where: { deletedAt: null, status: { not: "EXITED" } }, select: { id: true } } } }),
    prisma.employee.findMany({ where: { deletedAt: null, status: { not: "EXITED" } }, orderBy: { fullName: "asc" }, select: { id: true, fullName: true, code: true, designation: { select: { name: true } } } }),
  ]);
  return {
    year,
    activeEmployees,
    allocated: Object.fromEntries(balances.map((b) => [b.year, b._count._all])) as Record<number, number>,
    types: types.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      yearlyQuota: Number(t.yearlyQuota),
      isPaid: t.isPaid,
      carryForward: t.carryForward,
      maxCarryForward: Number(t.maxCarryForward),
      isActive: t.isActive,
      sandwichWeeklyOffs: t.sandwichWeeklyOffs,
      sandwichHolidays: t.sandwichHolidays,
      prorateJoiners: t.prorateJoiners,
      requests: t._count.requests,
      /** Designations allowed to use it; empty = everyone */
      designationIds: t.designations.map((d) => d.designationId),
    })),
    /** Custom quotas: people first, then designations, each by name. */
    rules: rules
      .filter((r) => !r.employee?.deletedAt)
      .map((r) => ({
        id: r.id,
        leaveTypeId: r.leaveTypeId,
        leaveCode: r.leaveType.code,
        leaveName: r.leaveType.name,
        appliesTo: r.employeeId ? ("employee" as const) : ("designation" as const),
        targetId: (r.employeeId ?? r.designationId)!,
        targetName: r.employee?.fullName ?? r.designation?.name ?? "—",
        detail: r.employee ? r.employee.code : `${r.designation?.employees.length ?? 0} employee${r.designation?.employees.length === 1 ? "" : "s"}`,
        yearlyQuota: Number(r.yearlyQuota),
      }))
      .sort((a, b) => (a.appliesTo === b.appliesTo ? a.targetName.localeCompare(b.targetName) || a.leaveCode.localeCompare(b.leaveCode) : a.appliesTo === "employee" ? -1 : 1)),
    designations: designations.map((d) => ({ id: d.id, name: d.name, employees: d.employees.length })),
    employees: employees.map((e) => ({ id: e.id, name: e.fullName, code: e.code, designation: e.designation?.name ?? null })),
  };
}
export type LeaveTypesData = Awaited<ReturnType<typeof leaveTypesData>>;
export type LeaveTypeRow = LeaveTypesData["types"][number];
export type QuotaRuleRow = LeaveTypesData["rules"][number];

/** Caps, the approval flow per request type, and who counts as an admin or a team lead approver. */
export async function policiesData() {
  const [{ caps, approvals, wfhHours }, holders] = await Promise.all([getSettings("caps", "approvals", "wfhHours"), permissionHolders("requests.approve")]);
  const users = await prisma.user.findMany({ where: { id: { in: holders.map((h) => h.userId) } }, select: { id: true, name: true, employee: { select: { fullName: true } } } });
  const name = new Map(users.map((u) => [u.id, u.employee?.fullName || u.name]));
  const names = (admin: boolean) => holders.filter((h) => h.admin === admin).map((h) => name.get(h.userId) ?? "").filter(Boolean).sort();
  return { caps, approvals, wfhHours, approvers: { admins: names(true), leads: names(false) } };
}

export async function punchingData() {
  return getSettings("geofence", "punch");
}

export async function organisationData() {
  const [departments, designations] = await Promise.all([
    prisma.department.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { employees: true } }, employees: { where: { deletedAt: null }, select: { id: true } } } }),
    prisma.designation.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { employees: true } }, employees: { where: { deletedAt: null }, select: { id: true } } } }),
  ]);
  const map = (rows: { id: number; name: string; employees: { id: number }[]; _count: { employees: number } }[]) => rows.map((r) => ({ id: r.id, name: r.name, employees: r.employees.length, references: r._count.employees }));
  return { departments: map(departments), designations: map(designations) };
}
export type LookupRow = Awaited<ReturnType<typeof organisationData>>["departments"][number];

/** Export format settings plus the columns each export has (for the "columns" picker). */
export async function exportFormatData() {
  const { buildReport, REPORT_KEYS, REPORT_META } = await import("@/lib/reports/definitions");
  const { EXPENSE_COLUMNS } = await import("@/lib/reports/columns");
  const { exportFormat, company } = await getSettings("exportFormat", "company");
  const reports = [
    ...REPORT_KEYS.map((key) => ({ key: key as string, title: REPORT_META[key].title, columns: buildReport(key, []).columns.map((c) => ({ key: c.key, label: c.label })) })),
    { key: "expenses", title: "Expense claims", columns: EXPENSE_COLUMNS.map((c) => ({ key: c.key, label: c.label })) },
  ];
  return { format: exportFormat, reports, hasLogo: !!company.logoPath, hasAddress: !!company.address };
}
export type ExportFormatData = Awaited<ReturnType<typeof exportFormatData>>;

/** Daily report forms plus the designations and departments they can be for. */
export async function reportFormsData() {
  const { allReportForms } = await import("@/lib/report-forms");
  const [forms, designations, departments] = await Promise.all([
    allReportForms(),
    prisma.designation.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return { forms, designations, departments };
}
export type ReportFormsData = Awaited<ReturnType<typeof reportFormsData>>;

/** Settings → Branches: every branch with what uses it (people, branch-only holidays, limited roles). */
export async function branchesData() {
  const branches = await prisma.branch.findMany({
    orderBy: [{ isMain: "desc" }, { active: "desc" }, { name: "asc" }],
    include: {
      _count: { select: { holidays: true, roles: true } },
      employees: { where: { deletedAt: null, status: { not: "EXITED" } }, select: { id: true } },
    },
  });
  const suggestions = await officeNetworkSuggestions(branches);
  return branches.map((b) => ({
    id: b.id,
    name: b.name,
    code: b.code ?? "",
    address: b.address,
    lat: b.lat,
    lng: b.lng,
    radiusMeters: b.radiusMeters,
    /** Indian state code; null = the company's default state (payroll) */
    state: b.state,
    officeIps: b.officeIps,
    /** Office networks seen on GPS-checked punches that aren't listed yet */
    suggestions: suggestions.get(b.id) ?? [],
    isMain: b.isMain,
    active: b.active,
    people: b.employees.length,
    holidays: b._count.holidays,
    roles: b._count.roles,
  }));
}
export type BranchRow = Awaited<ReturnType<typeof branchesData>>[number];

/** Settings → Mobile app → Phone browser: every role, whether its people may use the website on an Android phone, and how many have it. */
export async function phoneWebData() {
  const roles = await prisma.accessRole.findMany({
    select: { id: true, name: true, systemKey: true, phoneWeb: true, _count: { select: { users: { where: { isActive: true } } } } },
    orderBy: [{ systemKey: { sort: "asc", nulls: "last" } }, { name: "asc" }],
  });
  return roles.map((r) => ({ id: r.id, name: r.name, systemKey: r.systemKey, phoneWeb: r.phoneWeb, people: r._count.users }));
}

export type PhoneWebRole = Awaited<ReturnType<typeof phoneWebData>>[number];

/**
 * Settings → Mobile app → Phone browser, by department and by person: every department with its
 * setting, and everyone with a sign-in (within the viewer's reach) with theirs and their role's.
 */
export async function phoneWebPeopleData(user: SessionUser) {
  const reach = await scopeEmployeeIds(user);
  const [departments, people, employeeRole] = await Promise.all([
    prisma.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, phoneWeb: true } }),
    prisma.employee.findMany({
      where: { deletedAt: null, status: { not: "EXITED" }, userId: { not: null }, user: { isActive: true }, ...(reach ? { id: { in: reach } } : {}) },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, code: true, departmentId: true, phoneWeb: true, user: { select: { role: true, accessRole: { select: { id: true, name: true, phoneWeb: true } } } } },
    }),
    prisma.accessRole.findFirst({ where: { systemKey: "EMPLOYEE" }, select: { id: true, phoneWeb: true } }),
  ]);
  return {
    departments: departments.map((d) => ({ id: d.id, name: d.name, phoneWeb: d.phoneWeb })),
    people: people.map((p) => {
      const superAdmin = p.user?.role === "SUPER_ADMIN";
      return {
        id: p.id,
        name: p.fullName,
        code: p.code,
        departmentId: p.departmentId,
        phoneWeb: p.phoneWeb,
        superAdmin,
        /** For the live answer when a role switch changes on the same screen (null: no role, Super Admin) */
        roleId: p.user?.accessRole?.id ?? (superAdmin ? null : (employeeRole?.id ?? null)),
        roleName: superAdmin ? "Super Admin" : (p.user?.accessRole?.name ?? "Employee"),
        // Same as lib/phone-web.ts: no role linked = the Employee role's switch.
        rolePhoneWeb: p.user?.accessRole ? p.user.accessRole.phoneWeb : superAdmin ? true : (employeeRole?.phoneWeb ?? true),
      };
    }),
    canEditDepartments: reach === null,
  };
}
export type PhoneWebPeople = Awaited<ReturnType<typeof phoneWebPeopleData>>;
