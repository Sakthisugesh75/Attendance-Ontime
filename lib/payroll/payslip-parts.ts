/**
 * What a payslip prints, worked out once for the HR sheet, the employee's view and the PDF
 * (no server imports, so the screens can use it). Money stays as numbers: each place formats it
 * its own way (₹ on screen, "Rs." in the PDF, whose font has no rupee sign).
 */
import type { StatutoryRules } from "@/lib/validations/payroll-statutory";
import type { TaxSheet } from "./statutory";
import type { PayslipView } from "./types";

export type Registrations = StatutoryRules["employer"];

/** A labelled value: a number is money, a string is printed as it is. */
export type SlipFact = { label: string; value: number | string };

export interface SlipItem {
  name: string;
  /** Full-month amount (null for adjustments, which have none) */
  full: number | null;
  amount: number;
  note?: string | null;
}

type SlipSource = Pick<PayslipView, "lines" | "adjustments" | "details" | "gross" | "employer">;

/** Earnings, deductions and the company's own contributions. Company lines never count as pay. */
export function payslipItems(p: SlipSource) {
  const earnings: SlipItem[] = [
    ...p.lines.filter((l) => l.kind === "EARNING").map((l) => ({ name: l.name, full: l.full, amount: l.amount })),
    ...p.adjustments.filter((a) => a.kind === "EARNING").map((a) => ({ name: a.label, full: null, amount: a.amount, note: a.note })),
  ];
  const deductions: SlipItem[] = [
    ...p.lines.filter((l) => l.kind === "DEDUCTION").map((l) => ({ name: l.name, full: l.full, amount: l.amount })),
    ...p.adjustments.filter((a) => a.kind === "DEDUCTION").map((a) => ({ name: a.label, full: null, amount: a.amount, note: a.note })),
  ];
  const employer: SlipItem[] = p.lines.filter((l) => l.kind === "EMPLOYER").map((l) => ({ name: l.name, full: l.full, amount: l.amount }));
  return { earnings, deductions, employer };
}

/** The person's government numbers and the month's PF / ESI wages, only the ones that exist. */
export function statutoryFacts(p: SlipSource): SlipFact[] {
  const d = p.details;
  const s = d.statutory;
  const out: SlipFact[] = [];
  if (d.uan) out.push({ label: "UAN (PF)", value: d.uan });
  if (d.esiNumber) out.push({ label: "ESI number", value: d.esiNumber });
  if (d.pan) out.push({ label: "PAN", value: d.pan });
  if (s && s.pfWage > 0) out.push({ label: "PF wages", value: s.pfWage });
  if (s && s.esiCovered && s.esiWage > 0) out.push({ label: "ESI wages", value: s.esiWage });
  return out;
}

/** The company's registrations that are set, for the payslip header. */
export function registrationFacts(r: Registrations | null | undefined): SlipFact[] {
  if (!r) return [];
  const out: SlipFact[] = [];
  if (r.pfCode) out.push({ label: "PF code", value: r.pfCode });
  if (r.esiCode) out.push({ label: "ESI code", value: r.esiCode });
  if (r.pan) out.push({ label: "PAN", value: r.pan });
  if (r.tan) out.push({ label: "TAN", value: r.tan });
  return out;
}

export const regimeName = (r: TaxSheet["regime"]) => (r === "OLD" ? "Old regime" : "New regime");

/** The income-tax summary everyone sees. A fixed monthly TDS has no yearly working. */
export function taxSummary(t: TaxSheet): SlipFact[] {
  if (t.fixed) return [{ label: "Regime", value: regimeName(t.regime) }, { label: "This month (fixed by HR)", value: t.thisMonth }];
  return [
    { label: "Regime", value: regimeName(t.regime) },
    { label: "Taxable income for the year (projected)", value: t.taxableIncome },
    { label: "Tax for the year", value: t.annualTax },
    { label: "Paid so far this year", value: t.paidSoFar },
    { label: "This month", value: t.thisMonth },
  ];
}

/** The full working, for HR: how the taxable income and the year's tax were reached. */
export function taxWorking(t: TaxSheet): SlipFact[] {
  if (t.fixed) return [];
  const rows: (SlipFact | false)[] = [
    { label: "Salary for the year (projected)", value: t.salary },
    t.previousEmployer > 0 && { label: "Previous employer's salary", value: t.previousEmployer },
    t.otherIncome > 0 && { label: "Other income", value: t.otherIncome },
    { label: "Less standard deduction", value: t.standardDeduction },
    t.hraExemption > 0 && { label: "Less HRA exemption", value: t.hraExemption },
    t.professionalTax > 0 && { label: "Less professional tax", value: t.professionalTax },
    t.deductions > 0 && { label: "Less deductions (80C, 80D, home loan, other)", value: t.deductions },
    { label: "Taxable income", value: t.taxableIncome },
    { label: "Tax on the slabs", value: t.tax },
    t.rebate > 0 && { label: "Less rebate (section 87A)", value: t.rebate },
    t.surcharge > 0 && { label: "Plus surcharge", value: t.surcharge },
    { label: "Plus health and education cess", value: t.cess },
    { label: "Tax for the year", value: t.annualTax },
    { label: "Paid so far (incl. previous employer)", value: t.paidSoFar },
    { label: "Months left, this one included", value: String(t.monthsLeft) },
    { label: "This month", value: t.thisMonth },
  ];
  return rows.filter((r): r is SlipFact => !!r);
}
