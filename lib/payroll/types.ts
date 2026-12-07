/**
 * Shapes shared by the payroll server code and the screens (no server imports).
 * A Payslip row's JSON columns are read through these helpers so old or odd rows never crash a page.
 */
import type { Adjustment, CalcComponent, CalcSettings, PayAttendance, PayInput, PayKind, PayLine } from "./calculate";
import type { StatFacts } from "./statutory";

/** What the payslip prints about the person, as it was when the payslip was made. */
export interface PayslipDetails {
  name: string;
  code: string;
  designation: string | null;
  department: string | null;
  joiningDate: string | null;
  pan: string | null;
  uan: string | null;
  esiNumber: string | null;
  bankName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  /** Plain-words notes from the calculation (net below zero, no payable days) */
  notes?: string[];
  /** What the government rules worked with (PF / ESI wages, state, income-tax sheet) */
  statutory?: StatFacts | null;
  /** Inputs of the calculation, so an adjustment can recalculate this payslip alone */
  calc?: { components: CalcComponent[]; amounts: Record<number, number>; attendance: PayAttendance; settings: CalcSettings; statutory?: PayInput["statutory"] };
}

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const kind = (v: unknown): PayKind => (v === "DEDUCTION" ? "DEDUCTION" : v === "EMPLOYER" ? "EMPLOYER" : "EARNING");

export function readLines(json: unknown): PayLine[] {
  if (!Array.isArray(json)) return [];
  return json.map((l: Record<string, unknown>) => ({
    componentId: typeof l.componentId === "number" ? l.componentId : null,
    code: String(l.code ?? ""),
    name: String(l.name ?? l.code ?? ""),
    kind: kind(l.kind),
    full: num(l.full),
    amount: num(l.amount),
  }));
}

export function readAdjustments(json: unknown): Adjustment[] {
  if (!Array.isArray(json)) return [];
  return json.map((a: Record<string, unknown>) => ({ kind: a.kind === "DEDUCTION" ? ("DEDUCTION" as const) : ("EARNING" as const), label: String(a.label ?? ""), amount: num(a.amount), note: str(a.note) }));
}

export function readDetails(json: unknown): PayslipDetails {
  const d = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  return {
    name: String(d.name ?? ""),
    code: String(d.code ?? ""),
    designation: str(d.designation),
    department: str(d.department),
    joiningDate: str(d.joiningDate),
    pan: str(d.pan),
    uan: str(d.uan),
    esiNumber: str(d.esiNumber),
    bankName: str(d.bankName),
    accountNumber: str(d.accountNumber),
    ifsc: str(d.ifsc),
    notes: Array.isArray(d.notes) ? d.notes.map(String) : [],
    statutory: d.statutory && typeof d.statutory === "object" ? (d.statutory as StatFacts) : null,
    calc: d.calc && typeof d.calc === "object" ? (d.calc as PayslipDetails["calc"]) : undefined,
  };
}

/** One payslip as the screens and the PDF see it (no calculation inputs, account number as given). */
export interface PayslipView {
  id: number;
  runId: number;
  month: string;
  status: "DRAFT" | "LOCKED";
  source: "CALCULATED" | "IMPORTED";
  employeeId: number;
  monthDays: number;
  employedDays: number;
  payableDays: number;
  lopDays: number;
  overtimeHours: number;
  gross: number;
  deductions: number;
  net: number;
  /** Paid by the company on top (employer PF, ESI, LWF, provisions) and gross + that */
  employer: number;
  ctc: number;
  lines: PayLine[];
  adjustments: Adjustment[];
  details: Omit<PayslipDetails, "calc">;
}

type PayslipRow = {
  id: number;
  runId: number;
  employeeId: number;
  monthDays: unknown;
  employedDays: unknown;
  payableDays: unknown;
  lopDays: unknown;
  overtimeHours: unknown;
  gross: unknown;
  deductions: unknown;
  net: unknown;
  lines: unknown;
  adjustments: unknown;
  details: unknown;
  source: "CALCULATED" | "IMPORTED";
  run: { month: string; status: "DRAFT" | "LOCKED" };
};

const employerOf = (lines: unknown) => Math.round(readLines(lines).filter((l) => l.kind === "EMPLOYER").reduce((s, l) => s + l.amount, 0) * 100) / 100;

export function toPayslipView(p: PayslipRow): PayslipView {
  const details: PayslipDetails = readDetails(p.details);
  delete details.calc;
  return {
    id: p.id,
    runId: p.runId,
    month: p.run.month,
    status: p.run.status,
    source: p.source,
    employeeId: p.employeeId,
    monthDays: Number(p.monthDays),
    employedDays: Number(p.employedDays),
    payableDays: Number(p.payableDays),
    lopDays: Number(p.lopDays),
    overtimeHours: Number(p.overtimeHours),
    gross: Number(p.gross),
    deductions: Number(p.deductions),
    net: Number(p.net),
    employer: employerOf(p.lines),
    ctc: Number(p.gross) + employerOf(p.lines),
    lines: readLines(p.lines),
    adjustments: readAdjustments(p.adjustments),
    details,
  };
}

/** ₹1,25,000 for whole rupees, ₹1,25,000.50 otherwise (always 2 decimals when there are paise). */
export function rupees(n: number): string {
  const whole = Math.abs(n % 1) < 0.005;
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** 30 → "30", 27.5 → "27.5" */
export const days = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
