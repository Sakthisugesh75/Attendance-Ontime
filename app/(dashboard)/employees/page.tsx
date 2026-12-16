import { EmployeesView } from "@/components/employees/employees-view";
import { employeeFormOptions, listEmployees } from "@/lib/employees";
import { branchOptions } from "@/lib/branches";
import { leaveSummaries, leaveYears, pickYear } from "@/lib/leave-summary";
import { prisma } from "@/lib/prisma";
import { hasPermission, requirePermission, scopeEmployeeIds } from "@/lib/session";
import { employeeListParams } from "@/lib/validations/employee";

export const metadata = { title: "Employees" };

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("employees.view");
  const parsed = employeeListParams.parse(await searchParams);
  const reach = await scopeEmployeeIds(user);
  // The removed list is for people who manage the whole company.
  const canSeeRemoved = hasPermission(user, "employees.manage") && reach === null;
  const params = parsed.status === "REMOVED" && !canSeeRemoved ? { ...parsed, status: "ALL" as const } : parsed;
  const [list, options, departments, allBranches] = await Promise.all([
    listEmployees(params, reach),
    employeeFormOptions(undefined, reach),
    prisma.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    branchOptions(),
  ]);
  const branches = user.branchIds && !user.isSuperAdmin ? allBranches.filter((b) => user.branchIds!.includes(b.id)) : allBranches;
  // Leave taken (from the muster roll) against leave allocated, for the people on this page.
  const sp = await searchParams;
  const leaveYearList = await leaveYears();
  const leaveYear = pickYear(sp.year, leaveYearList);
  const leave = params.status === "REMOVED" ? {} : await leaveSummaries(list.rows.map((r) => r.id), leaveYear);

  return (
    <EmployeesView
      list={list}
      leave={leave}
      leaveYear={{ year: leaveYear, years: leaveYearList }}
      params={params}
      options={options}
      departments={departments}
      branches={branches}
      canManage={hasPermission(user, "employees.manage")}
      canSeeRemoved={canSeeRemoved}
      canViewAttendance={hasPermission(user, "attendance.view")}
      access={{ canAssignRoles: hasPermission(user, "access.manage"), isSuperAdmin: user.isSuperAdmin, userId: user.id }}
    />
  );
}
