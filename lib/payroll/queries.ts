import "server-only";
import type { PayComponent, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSetting } from "@/lib/settings";
import { dbToYmd, istDate, monthDates, ymdToDb } from "@/lib/time";
import { calculatePay, type CalcComponent, type Slab } from "./calculate";
// statutory-context imports structuresOn from here; both only call each other inside functions.
import { personFrom } from "./statutory-context";
import { toPayslipView } from "./types";

// ---- Salary parts ------------------------------------------------------------------

export function readSlabs(json: unknown): Slab[] | null {
  if (!Array.isArray(json)) return null;
  return json.map((s: Record<string, unknown>) => ({ upTo: s.upTo === null || s.upTo === undefined || s.upTo === "" ? null : Number(s.upTo), amount: Number(s.amount) || 0 }));
}

export const toCalcComponent = (c: PayComponent): CalcComponent => ({
  id: c.id,
  code: c.code,
  name: c.name,
  kind: c.kind,
  calc: c.calc,
  percent: c.percent === null ? null : Number(c.percent),
  percentOf: c.percentOf,
  maxAmount: c.maxAmount === null ? null : Number(c.maxAmount),
  grossLimit: c.grossLimit === null ? null : Number(c.grossLimit),
  slabs: readSlabs(c.slabs),
  prorate: c.prorate,
  isBasic: c.isBasic,
  inWages: c.inWages,
  inEsiWages: c.inEsiWages,
  taxable: c.taxable,
  sortOrder: c.sortOrder,
});

/** How many payslips print this part (lines are JSON, so this asks MySQL directly). */
export async function payslipsUsing(componentId: number): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: bigint | number }[]>`SELECT COUNT(*) AS n FROM \`Payslip\` WHERE JSON_CONTAINS(\`lines\`, JSON_OBJECT('componentId', ${componentId}))`;
  return Number(rows[0]?.n ?? 0);
}

export async function componentRows() {
  const rows = await prisma.payComponent.findMany({ orderBy: [{ isActive: "desc" }, { kind: "asc" }, { sortOrder: "asc" }, { id: "asc" }], include: { _count: { select: { lines: true } } } });
  const used = await Promise.all(rows.map((c) => payslipsUsing(c.id)));
  return rows.map((c, i) => ({ ...toCalcComponent(c), isActive: c.isActive, salaries: c._count.lines, payslips: used[i] ?? 0 }));
}
export type ComponentRow = Awaited<ReturnType<typeof componentRows>>[number];

export const activeCalcComponents = async () =>
  (await prisma.payComponent.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] })).map(toCalcComponent);

export const payrollSettings = () => getSetting("payroll");

// ---- Employment within a month -----------------------------------------------------

/** Days of `month` between joining and exit (inclusive). */
export function employedDaysIn(month: string, joining: string, exit: string | null): number {
  const dates = monthDates(month);
  return dates.filter((d) => d >= joining && (!exit || d <= exit)).length;
}

/** Employees employed at some point in `month`, within reach. */
export function employedInMonthWhere(month: string, reach: number[] | null): Prisma.EmployeeWhereInput {
  const dates = monthDates(month);
  return {
    deletedAt: null,
    joiningDate: { lte: ymdToDb(dates.at(-1)!) },
    OR: [{ exitDate: null }, { exitDate: { gte: ymdToDb(dates[0]!) } }],
    ...(reach && { id: { in: reach } }),
  };
}

// ---- Salaries ----------------------------------------------------------------------

/** Each person in reach (still working, or left in the last 3 months) with their salary today. */
export async function salaryList(reach: number[] | null) {
  const today = istDate();
  const since = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  since.setUTCMonth(since.getUTCMonth() - 3);
  const [employees, components] = await Promise.all([
    prisma.employee.findMany({
      where: { deletedAt: null, OR: [{ exitDate: null }, { exitDate: { gte: since } }], ...(reach && { id: { in: reach } }) },
      select: {
        id: true,
        code: true,
        fullName: true,
        exitDate: true,
        department: { select: { name: true } },
        designation: { select: { name: true } },
        payInfo: { select: { accountNumber: true, ifsc: true } },
        salaries: { orderBy: { effectiveFrom: "desc" }, take: 3, include: { lines: { select: { componentId: true, amount: true } } } },
      },
      orderBy: [{ fullName: "asc" }, { code: "asc" }],
    }),
    activeCalcComponents(),
  ]);
  const settings = await payrollSettings();
  // The full-month gross as a payslip works it out (percent parts and caps included), not just the typed amounts.
  return employees.map((e) => {
    const current = e.salaries.find((s) => dbToYmd(s.effectiveFrom) <= today) ?? null;
    const upcoming = e.salaries.find((s) => dbToYmd(s.effectiveFrom) > today) ?? null;
    const fixedGross = (s: (typeof e.salaries)[number] | null) =>
      s
        ? calculatePay({
            components: components.filter((c) => c.kind === "EARNING"),
            amounts: Object.fromEntries(s.lines.map((l) => [l.componentId, Number(l.amount)])),
            attendance: { calendarDays: 30, employedDays: 30, lopDays: 0, overtimeHours: 0 },
            settings: { ...settings, overtimeMultiplier: 0 },
          }).fullGross
        : null;
    return {
      id: e.id,
      code: e.code,
      name: e.fullName,
      department: e.department?.name ?? null,
      designation: e.designation?.name ?? null,
      exited: e.exitDate ? dbToYmd(e.exitDate) : null,
      fixedGross: fixedGross(current),
      since: current ? dbToYmd(current.effectiveFrom) : null,
      upcoming: upcoming ? { from: dbToYmd(upcoming.effectiveFrom), fixedGross: fixedGross(upcoming) } : null,
      bankReady: !!(e.payInfo?.accountNumber && e.payInfo.ifsc),
    };
  });
}
export type SalaryListRow = Awaited<ReturnType<typeof salaryList>>[number];

/** One person's salary history (newest first) and bank details. */
export async function employeePay(employeeId: number, { superAdmin = false } = {}) {
  const e = await prisma.employee.findFirst({
    where: { id: employeeId, deletedAt: null },
    select: {
      id: true,
      code: true,
      fullName: true,
      joiningDate: true,
      payInfo: true,
      branch: { select: { state: true } },
      salaries: { orderBy: { effectiveFrom: "desc" }, include: { lines: { include: { component: { select: { name: true, code: true, kind: true } } } } } },
    },
  });
  if (!e) return null;
  const lastLocked = await prisma.payrollRun.findFirst({ where: { status: "LOCKED", payslips: { some: { employeeId } } }, orderBy: { month: "desc" }, select: { month: true } });
  return {
    id: e.id,
    code: e.code,
    /** Branch state for professional tax (null = the rules' default state) */
    state: e.branch?.state ?? null,
    name: e.fullName,
    joiningDate: dbToYmd(e.joiningDate),
    payInfo: {
      bankName: e.payInfo?.bankName ?? "",
      accountNumber: e.payInfo?.accountNumber ?? "",
      ifsc: e.payInfo?.ifsc ?? "",
      pan: e.payInfo?.pan ?? "",
      uan: e.payInfo?.uan ?? "",
      esiNumber: e.payInfo?.esiNumber ?? "",
    },
    /** PF, ESI, professional tax, LWF and income-tax choices (the defaults when none are saved) */
    statutory: personFrom(e.payInfo),
    structures: e.salaries.map((s) => ({
      id: s.id,
      effectiveFrom: dbToYmd(s.effectiveFrom),
      note: s.note,
      by: s.createdByName,
      at: s.createdAt.toISOString(),
      // A structure whose month is already in a locked payroll stays (it explains those payslips),
      // except for a Super Admin: locked payslips are copies and don't change.
      removable: superAdmin || !lastLocked || dbToYmd(s.effectiveFrom).slice(0, 7) > lastLocked.month,
      /** In a month that is already locked (removing it needs a Super Admin) */
      locked: !!lastLocked && dbToYmd(s.effectiveFrom).slice(0, 7) <= lastLocked.month,
      lines: s.lines.map((l) => ({ componentId: l.componentId, name: l.component.name, code: l.component.code, kind: l.component.kind, amount: Number(l.amount) })),
    })),
  };
}
export type EmployeePay = NonNullable<Awaited<ReturnType<typeof employeePay>>>;

/** The salary in force on a day for each employee (latest effectiveFrom on or before it). */
export async function structuresOn(ids: number[], ymd: string) {
  const rows = await prisma.salaryStructure.findMany({
    where: { employeeId: { in: ids }, effectiveFrom: { lte: ymdToDb(ymd) } },
    orderBy: { effectiveFrom: "desc" },
    include: { lines: { select: { componentId: true, amount: true } } },
  });
  const map = new Map<number, (typeof rows)[number]>();
  for (const r of rows) if (!map.has(r.employeeId)) map.set(r.employeeId, r);
  return map;
}

/** Every salary of these people that applies by `ymd`, oldest first (for months with a change). */
export async function salaryHistoryTo(ids: number[], ymd: string) {
  const rows = await prisma.salaryStructure.findMany({
    where: { employeeId: { in: ids }, effectiveFrom: { lte: ymdToDb(ymd) } },
    orderBy: { effectiveFrom: "asc" },
    select: { employeeId: true, effectiveFrom: true, lines: { select: { componentId: true, amount: true } } },
  });
  const map = new Map<number, { from: string; amounts: Record<number, number> }[]>();
  for (const r of rows) {
    const list = map.get(r.employeeId) ?? [];
    list.push({ from: dbToYmd(r.effectiveFrom), amounts: Object.fromEntries(r.lines.map((l) => [l.componentId, Number(l.amount)])) });
    map.set(r.employeeId, list);
  }
  return map;
}

// ---- Monthly run -------------------------------------------------------------------

const payslipInclude = {
  run: { select: { month: true, status: true } },
  employee: { select: { id: true, code: true, fullName: true, department: { select: { name: true } } } },
} satisfies Prisma.PayslipInclude;

/** The month's run with its payslips for the people in reach. */
export async function runForMonth(month: string, reach: number[] | null) {
  const run = await prisma.payrollRun.findUnique({ where: { month } });
  if (!run) return null;
  const [payslips, outside] = await Promise.all([
    prisma.payslip.findMany({ where: { runId: run.id, ...(reach && { employeeId: { in: reach } }) }, include: payslipInclude, orderBy: [{ employee: { fullName: "asc" } }, { id: "asc" }] }),
    reach ? prisma.payslip.count({ where: { runId: run.id, employeeId: { notIn: reach } } }) : 0,
  ]);
  return {
    id: run.id,
    month: run.month,
    status: run.status,
    source: run.source,
    calculatedAt: run.calculatedAt?.toISOString() ?? null,
    locked: run.lockedAt ? { at: run.lockedAt.toISOString(), by: run.lockedByName ?? "" } : null,
    note: run.note,
    outside,
    payslips: payslips.map((p) => ({
      ...toPayslipView(p),
      notes: (p.details as { notes?: string[] } | null)?.notes ?? [],
      /** Can be worked out again from its saved inputs (false once imported or edited by hand: adjustments then change the totals directly) */
      recalculable: !!(p.details as { calc?: unknown } | null)?.calc,
    })),
  };
}
export type RunView = NonNullable<Awaited<ReturnType<typeof runForMonth>>>;
export type RunPayslip = RunView["payslips"][number];

/** People employed in the month (in reach) with no salary in force by its last day. */
export async function missingSalaries(month: string, reach: number[] | null) {
  const last = monthDates(month).at(-1)!;
  const rows = await prisma.employee.findMany({
    where: { ...employedInMonthWhere(month, reach), salaries: { none: { effectiveFrom: { lte: ymdToDb(last) } } } },
    select: { id: true, code: true, fullName: true },
    orderBy: { fullName: "asc" },
  });
  return rows.map((e) => ({ id: e.id, code: e.code, name: e.fullName }));
}

/** Recent runs, for the month list. */
export async function recentRuns() {
  const rows = await prisma.payrollRun.findMany({ orderBy: { month: "desc" }, take: 24, select: { month: true, status: true, source: true, _count: { select: { payslips: true } } } });
  return rows.map((r) => ({ month: r.month, status: r.status, source: r.source, count: r._count.payslips }));
}

// ---- Employee's own ------------------------------------------------------------------

/** An employee's payslips from locked months, newest first. */
export async function myPayslips(employeeId: number) {
  const rows = await prisma.payslip.findMany({
    where: { employeeId, run: { status: "LOCKED" } },
    include: payslipInclude,
    orderBy: { run: { month: "desc" } },
    take: 120,
  });
  return rows.map(toPayslipView);
}

// ---- Exports -----------------------------------------------------------------------

/** A month's payslips (people in reach) for the register, bank list and PDFs, by name. */
export async function monthPayslips(month: string, reach: number[] | null) {
  const run = await prisma.payrollRun.findUnique({ where: { month }, select: { id: true, status: true } });
  if (!run) return null;
  const rows = await prisma.payslip.findMany({
    where: { runId: run.id, ...(reach && { employeeId: { in: reach } }) },
    include: { ...payslipInclude, employee: { select: { id: true, code: true, fullName: true, department: { select: { name: true } }, payInfo: true } } },
    orderBy: [{ employee: { fullName: "asc" } }, { id: "asc" }],
  });
  return {
    status: run.status,
    slips: rows.map((p) => ({ view: toPayslipView(p), payInfo: p.employee.payInfo })),
  };
}

/** One payslip with its run, for the PDF route's checks. */
export async function payslipById(id: number) {
  const p = await prisma.payslip.findUnique({ where: { id }, include: payslipInclude });
  return p ? toPayslipView(p) : null;
}
