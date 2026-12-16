import { ImportPanel } from "@/components/payroll/import-panel";
import { PayrollFrame } from "@/components/payroll/payroll-view";
import { RunPanel } from "@/components/payroll/run-panel";
import { SalariesPanel } from "@/components/payroll/salaries-panel";
import { SetupPanel } from "@/components/payroll/setup-panel";
import { activeCalcComponents, componentRows, missingSalaries, payrollSettings, recentRuns, runForMonth, salaryList } from "@/lib/payroll/queries";
import { lockNotBefore } from "@/lib/payroll/lock";
import { prisma } from "@/lib/prisma";
import { requirePermission, scopeEmployeeIds } from "@/lib/session";
import { getSetting } from "@/lib/settings";
import { istDate } from "@/lib/time";
import { payrollParams } from "@/lib/validations/payroll";

export const metadata = { title: "Payroll" };

export default async function PayrollPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("payroll.manage");
  const sp = await searchParams;
  const { view, month: asked } = payrollParams.parse(sp);
  const reach = await scopeEmployeeIds(user);
  const current = istDate().slice(0, 7);
  const month = asked && asked <= current ? asked : current;

  if (view === "salaries") {
    const [rows, parts, components, settings, rules] = await Promise.all([
      salaryList(reach),
      prisma.payComponent.findMany({ where: { isActive: true, calc: "FIXED" }, orderBy: [{ kind: "asc" }, { sortOrder: "asc" }, { id: "asc" }], select: { id: true, name: true, code: true, kind: true, prorate: true } }),
      activeCalcComponents(),
      payrollSettings(),
      getSetting("statutory"),
    ]);
    const emp = Number(sp.emp);
    return (
      <PayrollFrame view={view}>
        <SalariesPanel rows={rows} fixedParts={parts} components={components} settings={settings} rules={rules} initialEmp={Number.isInteger(emp) && emp > 0 && rows.some((r) => r.id === emp) ? emp : null} />
      </PayrollFrame>
    );
  }

  if (view === "setup") {
    const [components, settings, rules] = await Promise.all([componentRows(), payrollSettings(), getSetting("statutory")]);
    return (
      <PayrollFrame view={view}>
        <SetupPanel components={components} settings={settings} rules={rules} superAdmin={user.isSuperAdmin} />
      </PayrollFrame>
    );
  }

  if (view === "import") {
    const components = await prisma.payComponent.findMany({ orderBy: [{ isActive: "desc" }, { kind: "asc" }, { sortOrder: "asc" }], select: { id: true, code: true, name: true, kind: true, isBasic: true } });
    return (
      <PayrollFrame view={view}>
        <ImportPanel components={components} />
      </PayrollFrame>
    );
  }

  const [run, missing, recent, settings] = await Promise.all([runForMonth(month, reach), missingSalaries(month, reach), recentRuns(), payrollSettings()]);
  return (
    <PayrollFrame view="run">
      <RunPanel month={month} current={current} run={run} missing={missing} recent={recent} lockFrom={lockNotBefore(month, istDate(), settings.lockFromDay)} superAdmin={user.isSuperAdmin} />
    </PayrollFrame>
  );
}
