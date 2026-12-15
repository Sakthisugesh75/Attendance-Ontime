import "server-only";
import type { Prisma } from "@prisma/client";
import { payrollFigures, toHours } from "@/lib/reports/aggregate";
import { loadEmployeeDays } from "@/lib/reports/data";
import { prisma } from "@/lib/prisma";
import { dbToYmd, formatDate, monthDates } from "@/lib/time";
import { calculatePay, type Adjustment, type PayResult } from "./calculate";
import { blendAmounts } from "./blend";
import { activeCalcComponents, employedDaysIn, employedInMonthWhere, payrollSettings, salaryHistoryTo, structuresOn } from "./queries";
import { statutoryContexts } from "./statutory-context";
import type { PayslipDetails } from "./types";

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

/** Payslip columns from a calculation result. */
export function payslipData(r: PayResult) {
  return {
    monthDays: r.monthDays,
    employedDays: r.employedDays,
    payableDays: r.payableDays,
    lopDays: r.lopDays,
    overtimeHours: r.overtimeHours,
    gross: r.gross,
    deductions: r.deductions,
    net: r.net,
    lines: json(r.lines),
    adjustments: r.adjustments.length ? json(r.adjustments) : undefined,
  };
}

/** Name, job and bank numbers as printed on the payslip (a snapshot). */
export async function detailsFor(ids: number[]) {
  const rows = await prisma.employee.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      code: true,
      fullName: true,
      joiningDate: true,
      exitDate: true,
      userId: true,
      designation: { select: { name: true } },
      department: { select: { name: true } },
      payInfo: true,
    },
  });
  return new Map(
    rows.map((e) => [
      e.id,
      {
        joining: dbToYmd(e.joiningDate),
        exit: e.exitDate ? dbToYmd(e.exitDate) : null,
        userId: e.userId,
        details: {
          name: e.fullName,
          code: e.code,
          designation: e.designation?.name ?? null,
          department: e.department?.name ?? null,
          joiningDate: dbToYmd(e.joiningDate),
          pan: e.payInfo?.pan ?? null,
          uan: e.payInfo?.uan ?? null,
          esiNumber: e.payInfo?.esiNumber ?? null,
          bankName: e.payInfo?.bankName ?? null,
          accountNumber: e.payInfo?.accountNumber ?? null,
          ifsc: e.payInfo?.ifsc ?? null,
        } satisfies PayslipDetails,
      },
    ]),
  );
}

/**
 * Works out every payslip of a month for the people in reach who have a salary by the month's last
 * day. Returns the rows to write; the caller writes them (in a transaction, with the audit).
 */
export async function computeMonth(month: string, reach: number[] | null, keepAdjustments: Map<number, Adjustment[]>) {
  const dates = monthDates(month);
  const last = dates.at(-1)!;
  const employed = await prisma.employee.findMany({ where: employedInMonthWhere(month, reach), select: { id: true } });
  const ids = employed.map((e) => e.id);
  const [structures, history, components, settings] = await Promise.all([structuresOn(ids, last), salaryHistoryTo(ids, last), activeCalcComponents(), payrollSettings()]);
  const withSalary = ids.filter((id) => structures.has(id));
  if (!withSalary.length) return { slips: [], missing: ids.length };

  const [people, attendance, stat] = await Promise.all([
    detailsFor(withSalary),
    loadEmployeeDays({ from: dates[0]!, to: last, employees: withSalary, reach }),
    statutoryContexts(month, withSalary, components, settings),
  ]);
  const figures = new Map(attendance.map((a) => [a.employee.id, payrollFigures(a.days)]));

  const slips = withSalary.flatMap((employeeId) => {
    const person = people.get(employeeId);
    if (!person) return [];
    // A salary change inside the month is paid day by day (lib/payroll/blend.ts).
    const blended = blendAmounts(
      dates,
      (history.get(employeeId) ?? []).filter((v, i, all) => v.from >= dates[0]! || !all[i + 1] || all[i + 1]!.from > dates[0]!),
    );
    const amounts = blended.amounts;
    const f = figures.get(employeeId);
    const input = {
      components,
      amounts,
      attendance: {
        calendarDays: dates.length,
        employedDays: employedDaysIn(month, person.joining, person.exit),
        lopDays: f?.lop ?? 0,
        overtimeHours: f ? toHours(f.overtimeMinutes) : 0,
      },
      settings,
      statutory: stat?.contexts.has(employeeId) ? { rules: stat.rules, ctx: stat.contexts.get(employeeId)! } : undefined,
    };
    const adjustments = keepAdjustments.get(employeeId) ?? [];
    const result = calculatePay({ ...input, adjustments });
    if (blended.changes.length > 1) {
      result.notes.push(`Salary changed during the month: ${blended.changes.map((c) => `${c.days} day${c.days === 1 ? "" : "s"} at the salary from ${formatDate(c.from)}`).join(", ")}.`);
    }
    const details: PayslipDetails = { ...person.details, notes: result.notes, statutory: result.statutory, calc: input };
    return [{ employeeId, result, details }];
  });
  return { slips, missing: ids.length - withSalary.length };
}

/** Recalculates one payslip from its saved inputs with new adjustments. */
export function recalculate(details: PayslipDetails, adjustments: Adjustment[]) {
  if (!details.calc) return null;
  const result = calculatePay({ ...details.calc, adjustments });
  return { result, details: { ...details, notes: result.notes, statutory: result.statutory } };
}

export { json as toJson };
