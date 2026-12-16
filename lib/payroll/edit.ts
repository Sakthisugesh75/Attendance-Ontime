/**
 * Editing a payslip by hand (Payroll → Monthly run → a payslip → Edit). Pure: the form and the
 * server action share the schema and the totals, so what HR sees is what gets saved.
 *
 * Totals always come from the lines and the adjustments:
 * gross = earning lines + earning adjustments; deductions = deduction lines + deduction adjustments;
 * net = gross − deductions, never below 0. Lines paid by the company (EMPLOYER) count for neither.
 */
import { z } from "zod";
import type { Adjustment, PayLine } from "./calculate";

/** Same rounding as calculate.ts (kept here so this file pulls in nothing at runtime but zod). */
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const MAX_PAY = 1_00_00_000;
const money = (label: string) =>
  z.coerce
    .number<number>({ error: `Enter the ${label}` })
    .min(0, `The ${label} can't be negative`)
    .max(MAX_PAY, `The ${label} is too large`)
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Use at most 2 decimals");
const dayCount = (label: string, max = 31) =>
  z.coerce
    .number<number>({ error: `Enter the ${label}` })
    .min(0, `The ${label} can't be negative`)
    .max(max, `The ${label} can be at most ${max}`)
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Use at most 2 decimals");
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters`)
    .transform((s) => s || null)
    .nullable()
    .default(null);

export const payslipLineSchema = z.object({
  componentId: z.number().int().positive().nullable().default(null),
  code: z.string().trim().max(20, "Keep the code under 20 characters").default(""),
  name: z.string().trim().min(1, "Give every line a name").max(60, "Keep line names under 60 characters"),
  kind: z.enum(["EARNING", "DEDUCTION", "EMPLOYER"]),
  full: money("full-month amount"),
  amount: money("amount"),
});

export const payslipEditSchema = z
  .object({
    monthDays: dayCount("month days"),
    employedDays: dayCount("days employed"),
    payableDays: dayCount("paid days"),
    lopDays: dayCount("loss-of-pay days"),
    overtimeHours: dayCount("overtime hours", 1000),
    lines: z.array(payslipLineSchema).max(100, "A payslip can have up to 100 lines"),
    details: z.object({
      name: z.string().trim().min(1, "Enter the name").max(150, "Keep the name under 150 characters"),
      code: z.string().trim().max(30, "Keep the code under 30 characters").default(""),
      designation: text(100),
      department: text(100),
      joiningDate: z
        .string()
        .trim()
        .refine((s) => !s || /^\d{4}-\d{2}-\d{2}$/.test(s), "Pick a date")
        .transform((s) => s || null)
        .nullable()
        .default(null),
      pan: text(20),
      uan: text(20),
      esiNumber: text(20),
      bankName: text(100),
      accountNumber: text(30),
      ifsc: text(15),
    }),
    reason: z.string().trim().max(500, "Keep the reason under 500 characters").default(""),
  })
  .superRefine((v, ctx) => {
    if (v.payableDays > v.monthDays) ctx.addIssue({ code: "custom", message: "Paid days can't be more than the month days", path: ["payableDays"] });
    if (v.lopDays > v.monthDays) ctx.addIssue({ code: "custom", message: "Loss-of-pay days can't be more than the month days", path: ["lopDays"] });
  });
export type PayslipEditInput = z.input<typeof payslipEditSchema>;
export type PayslipEdit = z.output<typeof payslipEditSchema>;

/** Gross, deductions and net of a payslip from its lines and adjustments. */
export function payslipTotals(lines: Pick<PayLine, "kind" | "amount">[], adjustments: Pick<Adjustment, "kind" | "amount">[]) {
  const of = (k: "EARNING" | "DEDUCTION") => lines.filter((l) => l.kind === k).reduce((s, l) => s + l.amount, 0) + adjustments.filter((a) => a.kind === k).reduce((s, a) => s + a.amount, 0);
  const gross = round2(of("EARNING"));
  const deductions = round2(of("DEDUCTION"));
  return { gross, deductions, net: Math.max(0, round2(gross - deductions)) };
}

/**
 * The lines to start the edit form with. An imported payslip's gross or deductions may not be the
 * sum of its lines (the sheet had a gross column but not every part): the difference becomes an
 * "Other" line, so saving without changes keeps the payslip as it is.
 */
export function editableLines(p: { lines: PayLine[]; adjustments: Adjustment[]; gross: number; deductions: number }): PayLine[] {
  const lines = [...p.lines];
  const sum = (k: "EARNING" | "DEDUCTION") => lines.filter((l) => l.kind === k).reduce((s, l) => s + l.amount, 0) + p.adjustments.filter((a) => a.kind === k).reduce((s, a) => s + a.amount, 0);
  const earn = round2(p.gross - sum("EARNING"));
  if (earn > 0) lines.push({ componentId: null, code: "", name: "Other earnings", kind: "EARNING", full: earn, amount: earn });
  const ded = round2(p.deductions - sum("DEDUCTION"));
  if (ded > 0) lines.push({ componentId: null, code: "", name: "Other deductions", kind: "DEDUCTION", full: ded, amount: ded });
  return lines;
}
