/**
 * Pure payroll maths: one person, one month. No server imports, so the salary form can show the
 * same numbers live in the browser and every rule is unit-tested (tests/unit/payroll-calculate.test.ts).
 *
 * Rules (DESIGN of the module, kept in plain words):
 * - Month days: the days in the month (CALENDAR) or a fixed 30 / 26.
 * - Paid days = month days − loss-of-pay days − days not employed (joined late / left early),
 *   never below 0. Factor = paid days / month days.
 * - Earnings: FIXED = the person's full amount; PERCENT of BASIC = percent of the full Basic;
 *   PERCENT of GROSS = percent of the full FIXED earnings. Each × factor when "prorate" is on.
 * - Overtime (multiplier > 0): hours × full gross / month days / hours per day × multiplier.
 * - Deductions: skipped when the full gross is above the part's gross limit (ESI); PERCENT of
 *   BASIC uses the earned Basic, of GROSS the earned gross, capped at the most (PF 1,800);
 *   SLAB = the amount for the earned gross (professional tax); FIXED = the person's amount
 *   (× factor only when prorate is on).
 * - Every line is rounded to paise; net = gross − deductions, to the rupee when roundNet, never < 0.
 * - Employer parts (kind EMPLOYER) are worked out like earnings but paid by the company: they add to
 *   cost to company, not to gross or deductions.
 * - With government rules (input.statutory), PF, ESI, professional tax, LWF, bonus, gratuity and TDS
 *   come from statutory.ts, and salary parts with those codes are skipped (see replacedCodes).
 */
import type { StatutoryRules } from "@/lib/validations/payroll-statutory";
import { applyStatutory, replacedCodes, type StatContext, type StatFacts } from "./statutory";

export type PayKind = "EARNING" | "DEDUCTION" | "EMPLOYER";
export type PayCalcKey = "FIXED" | "PERCENT" | "SLAB";
export type PayBaseKey = "BASIC" | "GROSS";

export interface Slab {
  /** Applies while gross ≤ upTo; null = and above */
  upTo: number | null;
  amount: number;
}

export interface CalcComponent {
  id: number;
  code: string;
  name: string;
  kind: PayKind;
  calc: PayCalcKey;
  percent: number | null;
  percentOf: PayBaseKey | null;
  maxAmount: number | null;
  grossLimit: number | null;
  slabs: Slab[] | null;
  prorate: boolean;
  isBasic: boolean;
  /** Counts as wages (PF, bonus, gratuity base). Missing in payslips made before the government rules. */
  inWages?: boolean;
  /** Counts for ESI (default yes) */
  inEsiWages?: boolean;
  /** Counts as taxable income (default yes) */
  taxable?: boolean;
  sortOrder: number;
}

export interface Adjustment {
  kind: "EARNING" | "DEDUCTION";
  label: string;
  amount: number;
  note?: string | null;
}

export interface PayLine {
  /** null for the overtime line */
  componentId: number | null;
  code: string;
  name: string;
  kind: PayKind;
  /** Full-month amount (no loss of pay) */
  full: number;
  /** Amount for this month */
  amount: number;
}

export interface PayAttendance {
  /** Days in the calendar month (28–31) */
  calendarDays: number;
  /** Days of the month the person was employed */
  employedDays: number;
  lopDays: number;
  overtimeHours: number;
}

export interface CalcSettings {
  dayBasis: "CALENDAR" | "30" | "26";
  hoursPerDay: number;
  overtimeMultiplier: number;
  roundNet: boolean;
}

export interface PayInput {
  components: CalcComponent[];
  /** The person's full-month amount for each FIXED part, by component id */
  amounts: Record<number, number>;
  attendance: PayAttendance;
  settings: CalcSettings;
  adjustments?: Adjustment[];
  /** Government rules and what they need about the person and the year so far */
  statutory?: { rules: StatutoryRules; ctx: StatContext };
}

export interface PayResult {
  monthDays: number;
  employedDays: number;
  payableDays: number;
  lopDays: number;
  overtimeHours: number;
  factor: number;
  lines: PayLine[];
  adjustments: Adjustment[];
  /** Sum of the full-month earnings (no overtime, no adjustments) */
  fullGross: number;
  gross: number;
  deductions: number;
  net: number;
  /** Paid by the company on top (employer PF, ESI, LWF, provisions, employer parts) */
  employer: number;
  /** Cost to company this month: gross + employer */
  ctc: number;
  /** What the government rules worked with (PF / ESI wages, state, tax sheet); null without them */
  statutory: StatFacts | null;
  /** Plain-words notes for HR (e.g. net would have been below zero) */
  notes: string[];
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const pct = (percent: number | null) => (percent ?? 0) / 100;
const cap = (n: number, max: number | null) => (max !== null && max >= 0 ? Math.min(n, max) : n);

export function monthDaysFor(dayBasis: CalcSettings["dayBasis"], calendarDays: number): number {
  return dayBasis === "30" ? 30 : dayBasis === "26" ? 26 : calendarDays;
}

/** The slab amount for a gross: the first slab whose upTo is ≥ gross (null = and above). */
export function slabAmount(slabs: Slab[] | null, gross: number): number {
  if (!slabs?.length) return 0;
  const sorted = [...slabs].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity));
  const hit = sorted.find((s) => s.upTo === null || gross <= s.upTo);
  return hit ? hit.amount : 0;
}

const bySort = (a: CalcComponent, b: CalcComponent) => a.sortOrder - b.sortOrder || a.id - b.id;

export function calculatePay(input: PayInput): PayResult {
  const { attendance: a, settings } = input;
  const adjustments = (input.adjustments ?? []).map((x) => ({ ...x, amount: round2(Math.max(0, x.amount)) }));
  const monthDays = monthDaysFor(settings.dayBasis, a.calendarDays);
  // Days outside employment are calendar days; on a 26/30-day basis they are scaled to that basis, so a joiner
  // on the 20th of a 30-day month is paid 11/30 of the month, not 7/26.
  const outside = Math.max(0, a.calendarDays - a.employedDays);
  const notEmployed = a.calendarDays > 0 && monthDays !== a.calendarDays ? (outside * monthDays) / a.calendarDays : outside;
  const payableDays = Math.min(monthDays, Math.max(0, monthDays - a.lopDays - notEmployed));
  const factor = monthDays > 0 ? payableDays / monthDays : 0;
  const amountOf = (c: CalcComponent) => Math.max(0, input.amounts[c.id] ?? 0);

  const replaced = input.statutory ? replacedCodes(input.statutory.rules) : new Set<string>();
  const earnings = input.components.filter((c) => c.kind === "EARNING" && !replaced.has(c.code.toUpperCase())).sort(bySort);
  const employerParts = input.components.filter((c) => c.kind === "EMPLOYER" && !replaced.has(c.code.toUpperCase())).sort(bySort);
  const deductionParts = input.components.filter((c) => c.kind === "DEDUCTION" && !replaced.has(c.code.toUpperCase())).sort(bySort);

  // 1. Full-month earnings. FIXED first, then percent of gross (of the FIXED total), then percent of Basic.
  const full = new Map<number, number>();
  for (const c of earnings) if (c.calc === "FIXED") full.set(c.id, cap(amountOf(c), c.maxAmount));
  const fixedGross = [...full.values()].reduce((s, n) => s + n, 0);
  for (const c of earnings) if (c.calc === "PERCENT" && c.percentOf === "GROSS") full.set(c.id, cap(pct(c.percent) * fixedGross, c.maxAmount));
  const basic = earnings.find((c) => c.isBasic);
  const fullBasic = basic ? (full.get(basic.id) ?? 0) : 0;
  for (const c of earnings) {
    if (full.has(c.id)) continue;
    // PERCENT of BASIC (Basic can't be a percent of itself); SLAB earnings aren't allowed: 0.
    full.set(c.id, c.calc === "PERCENT" && c.percentOf === "BASIC" && !c.isBasic ? cap(pct(c.percent) * fullBasic, c.maxAmount) : 0);
  }

  const lines: PayLine[] = [];
  let earnedBasic = 0;
  for (const c of earnings) {
    const f = round2(full.get(c.id) ?? 0);
    const amount = round2(c.prorate ? f * factor : f);
    if (c.isBasic) earnedBasic = amount;
    lines.push({ componentId: c.id, code: c.code, name: c.name, kind: "EARNING", full: f, amount });
  }
  const fullGross = round2(lines.reduce((s, l) => s + l.full, 0));

  if (settings.overtimeMultiplier > 0 && a.overtimeHours > 0 && monthDays > 0 && settings.hoursPerDay > 0) {
    const ot = round2(a.overtimeHours * (fullGross / monthDays / settings.hoursPerDay) * settings.overtimeMultiplier);
    if (ot > 0) lines.push({ componentId: null, code: "OT", name: "Overtime", kind: "EARNING", full: ot, amount: ot });
  }

  let gross = round2(lines.reduce((s, l) => s + l.amount, 0) + adjustments.filter((x) => x.kind === "EARNING").reduce((s, x) => s + x.amount, 0));

  // Employer parts: like earnings (fixed, or percent of the full Basic / the full gross of all earnings), never in gross.
  const employerLines: PayLine[] = [];
  for (const c of employerParts) {
    const f = round2(cap(c.calc === "FIXED" ? amountOf(c) : c.calc === "PERCENT" ? pct(c.percent) * (c.percentOf === "GROSS" ? fullGross : fullBasic) : 0, c.maxAmount));
    const amount = round2(c.prorate ? f * factor : f);
    if (f > 0 || amount > 0) employerLines.push({ componentId: c.id, code: c.code, name: c.name, kind: "EMPLOYER", full: f, amount });
  }

  // Government rules
  let statutory: StatFacts | null = null;
  const statDeductions: PayLine[] = [];
  if (input.statutory) {
    const byFlag = (test: (c: CalcComponent) => boolean) => {
      const ids = new Set(earnings.filter(test).map((c) => c.id));
      const hit = lines.filter((l) => l.componentId !== null && ids.has(l.componentId));
      return { earned: round2(hit.reduce((s, l) => s + l.amount, 0)), full: round2(hit.reduce((s, l) => s + l.full, 0)) };
    };
    const ot = lines.find((l) => l.code === "OT")?.amount ?? 0;
    const earningAdjustments = adjustments.filter((x) => x.kind === "EARNING").reduce((s, x) => s + x.amount, 0);
    const taxable = byFlag((c) => c.taxable !== false);
    const res = applyStatutory(input.statutory.rules, input.statutory.ctx, {
      payableDays,
      paidCalendarDays: factor * a.calendarDays,
      wages: byFlag((c) => c.inWages ?? c.isBasic),
      esiWages: byFlag((c) => c.inEsiWages !== false),
      taxable: { earned: round2(taxable.earned + ot + earningAdjustments), full: taxable.full },
      basic: byFlag((c) => c.isBasic),
      hra: byFlag((c) => c.code.toUpperCase() === "HRA"),
      gross,
      fullGross,
      overtime: ot,
    });
    statutory = res.facts;
    for (const l of res.lines) {
      const line: PayLine = { componentId: null, code: l.code, name: l.name, kind: l.kind, full: l.full, amount: l.amount };
      if (l.kind === "EARNING") {
        lines.push(line);
        gross = round2(gross + l.amount);
      } else if (l.kind === "EMPLOYER") employerLines.push(line);
      else statDeductions.push(line);
    }
  }

  // 2. Deductions, from the earned figures.
  for (const c of deductionParts) {
    if (c.grossLimit !== null && fullGross > c.grossLimit) continue;
    let f = 0;
    let amount = 0;
    if (c.calc === "PERCENT") {
      const base = c.percentOf === "GROSS" ? { full: fullGross, earned: gross } : { full: fullBasic, earned: earnedBasic };
      f = cap(pct(c.percent) * base.full, c.maxAmount);
      amount = cap(pct(c.percent) * base.earned, c.maxAmount);
    } else if (c.calc === "SLAB") {
      f = slabAmount(c.slabs, fullGross);
      amount = slabAmount(c.slabs, gross);
    } else {
      f = cap(amountOf(c), c.maxAmount);
      amount = c.prorate ? f * factor : f;
    }
    f = round2(f);
    amount = round2(amount);
    // A part that is nothing for this person (no TDS, ESI above its limit) isn't printed.
    if (f === 0 && amount === 0) continue;
    lines.push({ componentId: c.id, code: c.code, name: c.name, kind: "DEDUCTION", full: f, amount });
  }
  lines.push(...statDeductions, ...employerLines);

  let deductions = round2(
    lines.filter((l) => l.kind === "DEDUCTION").reduce((s, l) => s + l.amount, 0) + adjustments.filter((x) => x.kind === "DEDUCTION").reduce((s, x) => s + x.amount, 0),
  );
  const notes: string[] = [];
  let net = round2(gross - deductions);
  if (settings.roundNet && net > 0 && net !== Math.round(net)) {
    // A "Rounding off" line keeps gross − deductions = net on the payslip and in the register.
    const diff = round2(Math.round(net) - net);
    if (diff > 0) {
      lines.push({ componentId: null, code: "ROUND", name: "Rounding off", kind: "EARNING", full: 0, amount: diff });
      gross = round2(gross + diff);
    } else {
      lines.push({ componentId: null, code: "ROUND", name: "Rounding off", kind: "DEDUCTION", full: 0, amount: -diff });
      deductions = round2(deductions - diff);
    }
    net = round2(gross - deductions);
  }
  if (net < 0) {
    notes.push("Deductions are more than the pay for this month, so net pay is ₹0.");
    net = 0;
  }
  if (payableDays === 0 && a.employedDays > 0) notes.push("No payable days this month.");
  const employer = round2(employerLines.reduce((s, l) => s + l.amount, 0));

  return {
    monthDays,
    employedDays: a.employedDays,
    payableDays: round2(payableDays),
    lopDays: a.lopDays,
    overtimeHours: a.overtimeHours,
    factor,
    lines,
    adjustments,
    fullGross,
    gross,
    deductions,
    net,
    employer,
    ctc: round2(gross + employer),
    statutory,
    notes,
  };
}

// ---- Amount in words (Indian numbering) -----------------------------------------------

const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n]!;
  const t = TENS[Math.floor(n / 10)]!;
  return n % 10 ? `${t} ${ONES[n % 10]}` : t;
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} hundred` : "", rest ? belowHundred(rest) : ""].filter(Boolean).join(" ");
}

/** 125000 -> "one lakh twenty five thousand" (crore, lakh, thousand, hundred). */
export function numberInWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 1_00_00_000);
  n %= 1_00_00_000;
  const lakh = Math.floor(n / 1_00_000);
  n %= 1_00_000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${numberInWords(crore)} crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} thousand`);
  if (n) parts.push(belowThousand(n));
  return parts.join(" ");
}

/** 125000.5 -> "Rupees one lakh twenty five thousand and fifty paise only" */
export function amountInWords(amount: number): string {
  const paiseTotal = Math.round(Math.abs(amount) * 100);
  const rupees = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  return `Rupees ${numberInWords(rupees)}${paise ? ` and ${belowHundred(paise)} paise` : ""} only`;
}
