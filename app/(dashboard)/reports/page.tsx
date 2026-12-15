import { ReportsView } from "@/components/reports/reports-view";
import { branchOptions } from "@/lib/branches";
import { reportHistory } from "@/lib/daily-reports";
import { prisma } from "@/lib/prisma";
import { PAGE_SIZE, parseReportParams, HISTORY_REPORT } from "@/lib/reports/params";
import { runReport } from "@/lib/reports/run";
import { hasPermission, requirePermission, scopeEmployeeIds } from "@/lib/session";
import { istDate } from "@/lib/time";

export const metadata = { title: "Reports" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermission("reports.view");
  const reach = await scopeEmployeeIds(user);
  const today = istDate();
  const search = await searchParams;
  // "Daily report history" reads daily work reports, not attendance days, so it has its own loader.
  const history = search.report === HISTORY_REPORT;
  const params = parseReportParams(search, today);

  const [departments, employees, branches] = await Promise.all([
    prisma.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.employee.findMany({
      where: { deletedAt: null, ...(reach && { id: { in: reach } }) },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, code: true, departmentId: true, branchId: true },
    }),
    branchOptions(),
  ]);
  const shared = {
    today,
    departments,
    // Branch filter only when there's a choice (a branch HR sees just their branches).
    branches: user.branchIds && !user.isSuperAdmin ? branches.filter((b) => user.branchIds!.includes(b.id)) : branches,
    canExport: hasPermission(user, "reports.export"),
    canReview: hasPermission(user, "dailyreports.review"),
    employees: employees.map((e) => ({ id: e.id, name: e.fullName, code: e.code, departmentId: e.departmentId, branchId: e.branchId })),
  };

  if (history) {
    const data = await reportHistory({ from: params.from, to: params.to, department: params.dept, branch: params.branch, employees: params.emp, reach, page: params.page, pageSize: PAGE_SIZE });
    return <ReportsView {...shared} active={HISTORY_REPORT} params={{ ...params, page: data.page }} history={data} />;
  }

  const result = await runReport(params, reach);
  // Server-side pagination: only the page's rows go to the browser.
  const total = result.rows.length;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const rows = result.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <ReportsView
      {...shared}
      active={params.report}
      params={{ ...params, page, sort: result.sort }}
      report={{ title: result.title, description: result.description, columns: result.columns, rows, totals: result.totals, total, pageCount }}
    />
  );
}
