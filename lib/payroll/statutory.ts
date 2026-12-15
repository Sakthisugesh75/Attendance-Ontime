/**
 * Indian government payroll rules for one person and one month. Pure (no server imports), like
 * calculate.ts, which calls it; tested in tests/unit/payroll-statutory.test.ts.
 *
 * In plain words:
 * - Wages (Labour Codes): the earned parts marked "counts as wages" (Basic, DA). When everything
 *   else is more than half of the pay, the excess also counts as wages.
 * - PF: employee 12% of wages up to ₹15,000 (or of full wages for people who opted for higher PF),
 *   plus voluntary PF. Employer 12%, of which pension (EPS) 8.33% of wages up to ₹15,000 (none from
 *   58), the rest to EPF. EDLI 0.5% (up to ₹15,000) and admin 0.5% are employer costs too.
 * - ESI: covered while the full-month gross is at most ₹21,000, judged at the start of the
 *   contribution period (Apr–Sep, Oct–Mar) so a raise mid-period doesn't end it. Employee 0.75% and
 *   employer 3.25% of the month's ESI wages (overtime included), rounded up to the rupee. The
 *   employee pays nothing when the average daily wage is ₹176 or less.
 * - Professional tax: the branch state's schedule: monthly slabs, or half-yearly slabs deducted in
 *   the listed months (Tamil Nadu: September and March) or a sixth each month.
 * - Labour Welfare Fund: the state's fixed employee and employer shares in its months.
 * - Bonus (Payment of Bonus Act): 8.33% of wages up to ₹7,000 for people with wages up to ₹21,000,
 *   paid monthly or shown as an employer cost. Gratuity: 4.81% of wages as an employer cost.
 * - TDS: the year's taxable salary (paid so far + this month + this month's full pay for the
 *   remaining months + previous employer), less the standard deduction (and, in the old regime,
 *   HRA exemption, 80C with employee PF, 80D, home-loan interest, professional tax), taxed by the
 *   regime's slabs with the rebate, surcharge and cess. What's left after TDS already deducted is
 *   spread over the remaining months. A fixed monthly TDS set for the person replaces this.
 */
import type { Declarations, StatutoryPerson, StatutoryRules, TaxRegimeRules } from "@/lib/validations/payroll-statutory";
import { monthsLeftInFy } from "@/lib/validations/payroll-statutory";

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const rupee = (n: number) => Math.round(n + Number.EPSILON);
const up = (n: number) => Math.ceil(r2(n) - 1e-9);
const pct = (p: number) => p / 100;

export interface StatLine {
  code: string;
  name: string;
  kind: "EARNING" | "DEDUCTION" | "EMPLOYER";
  full: number;
  amount: number;
}

/** What the rules need beyond the month's pay. */
export interface StatContext {
  month: string;
  /** State code of the person's branch (null = the rules' default state) */
  state: string | null;
  /** Age at the start of the month, when the date of birth is known */
  age: number | null;
  person: StatutoryPerson;
  /** ESI: full-month ESI gross at the start of the contribution period (null = use this month's) */
  esiPeriodGross: number | null;
  /** Professional tax: gross and PT of this half-year's earlier months */
  ptHalfGrossBefore: number;
  ptHalfPaidBefore: number;
  /** Leaves this month: a half-yearly professional tax is collected now, not in Sept / March */
  exiting?: boolean;
  /** The financial year so far, before this month */
  ytd: { taxableGross: number; tds: number; pf: number; pt: number; hra: number; basic: number; months: number };
}

/** The month's pay as calculate.ts worked it out, before the government rules. */
export interface StatPay {
  /** Days paid on the pay basis (26 / 30 / calendar); only tested for > 0 */
  payableDays: number;
  /** Calendar days paid (for ESI's daily-wage test); defaults to payableDays */
  paidCalendarDays?: number;
  /** Earned and full-month amounts of the parts marked as wages / ESI wages / taxable */
  wages: { earned: number; full: number };
  esiWages: { earned: number; full: number };
  taxable: { earned: number; full: number };
  /** Earned and full Basic, and HRA (for the old regime's HRA exemption) */
  basic: { earned: number; full: number };
  hra: { earned: number; full: number };
  /** The month's gross so far (earnings, overtime, earning adjustments) and the full-month gross */
  gross: number;
  fullGross: number;
  overtime: number;
}

export interface TaxSheet {
  regime: "NEW" | "OLD";
  /** Fixed monthly TDS set for the person: the rest of the sheet is empty */
  fixed: boolean;
  salary: number;
  previousEmployer: number;
  otherIncome: number;
  standardDeduction: number;
  hraExemption: number;
  professionalTax: number;
  deductions: number;
  taxableIncome: number;
  tax: number;
  rebate: number;
  surcharge: number;
  cess: number;
  annualTax: number;
  paidSoFar: number;
  monthsLeft: number;
  thisMonth: number;
}

export interface StatFacts {
  state: string;
  wages: number;
  pfWage: number;
  epsWage: number;
  edliWage: number;
  esiWage: number;
  esiCovered: boolean;
  ptGross: number;
  taxableGross: number;
  /** Employee PF + VPF this month (old-regime 80C, ECR) */
  pfEmployee: number;
  pt: number;
  tax: TaxSheet | null;
}

export interface StatResult {
  lines: StatLine[];
  facts: StatFacts;
}

/** Slab lookup: first slab whose upTo ≥ value (null = and above). */
function slab<T extends { upTo: number | null }>(slabs: T[], value: number): T | undefined {
  const sorted = [...slabs].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity));
  return sorted.find((s) => s.upTo === null || value <= s.upTo);
}

/** Progressive tax on income through the slabs (each rate on the part of income inside its band). */
export function slabTax(slabs: TaxRegimeRules["slabs"], income: number): number {
  const sorted = [...slabs].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity));
  let tax = 0;
  let from = 0;
  for (const s of sorted) {
    const to = s.upTo ?? Infinity;
    if (income > from) tax += (Math.min(income, to) - from) * pct(s.rate);
    from = to;
    if (income <= to) break;
  }
  return tax;
}

/** Tax for a year's taxable income under a regime: slabs, rebate (with marginal relief in the new regime), surcharge, cess. */
export function annualTax(rules: TaxRegimeRules, regime: "NEW" | "OLD", cessRate: number, taxable: number) {
  const base = slabTax(rules.slabs, taxable);
  let rebate = 0;
  if (taxable <= rules.rebateUpTo) rebate = Math.min(base, rules.rebateMax);
  else if (regime === "NEW") rebate = Math.max(0, base - (taxable - rules.rebateUpTo)); // marginal relief
  const afterRebate = base - rebate;
  const tier = [...rules.surcharge].sort((a, b) => b.above - a.above).find((t) => taxable > t.above);
  const surcharge = tier ? afterRebate * pct(tier.rate) : 0;
  const cess = (afterRebate + surcharge) * pct(cessRate);
  return { tax: rupee(base), rebate: rupee(rebate), surcharge: rupee(surcharge), cess: rupee(cess), total: rupee(afterRebate + surcharge + cess) };
}

function taxSheet(rules: StatutoryRules["tds"], ctx: StatContext, pay: StatPay, thisPf: number, fullPf: number, thisPt: number, fullPt: number): TaxSheet {
  const regime = ctx.person.taxRegime;
  const R = rules[regime];
  const d: Declarations = ctx.person.declarations;
  const left = monthsLeftInFy(ctx.month);
  const future = left - 1;
  const monthsInYear = ctx.ytd.months + left;

  const salary = r2(ctx.ytd.taxableGross + pay.taxable.earned + pay.taxable.full * future);
  const gross = salary + d.previousEmployerIncome;
  const standardDeduction = Math.min(R.standardDeduction, gross);
  const professionalTax = regime === "OLD" ? Math.min(2500, r2(ctx.ytd.pt + thisPt + fullPt * future)) : 0;

  let hraExemption = 0;
  let deductions = 0;
  if (regime === "OLD") {
    const hra = ctx.ytd.hra + pay.hra.earned + pay.hra.full * future;
    const basic = ctx.ytd.basic + pay.basic.earned + pay.basic.full * future;
    const rent = d.rentMonthly * monthsInYear;
    if (hra > 0 && rent > 0) hraExemption = r2(Math.max(0, Math.min(hra, rent - 0.1 * basic, (d.metro ? 0.5 : 0.4) * basic)));
    const pf = ctx.ytd.pf + thisPf + fullPf * future;
    deductions = r2(Math.min(rules.limit80C, d.sec80C + pf) + d.sec80D + Math.min(rules.limitHomeLoan, d.homeLoanInterest) + d.otherDeductions);
  }
  const taxableIncome = Math.max(0, rupee(gross - standardDeduction - professionalTax - hraExemption - deductions + d.otherIncome));
  const t = annualTax(R, regime, rules.cess, taxableIncome);
  const paidSoFar = r2(ctx.ytd.tds + d.previousEmployerTds);
  const thisMonth = Math.max(0, rupee((t.total - paidSoFar) / Math.max(1, left)));
  return {
    regime,
    fixed: false,
    salary,
    previousEmployer: d.previousEmployerIncome,
    otherIncome: d.otherIncome,
    standardDeduction,
    hraExemption,
    professionalTax,
    deductions,
    taxableIncome,
    tax: t.tax,
    rebate: t.rebate,
    surcharge: t.surcharge,
    cess: t.cess,
    annualTax: t.total,
    paidSoFar,
    monthsLeft: left,
    thisMonth,
  };
}

/** Professional tax for the month under a state's schedule. */
export function professionalTax(
  s: NonNullable<StatutoryRules["pt"]["states"][string]>,
  month: string,
  gross: number,
  fullGross: number,
  halfGrossBefore: number,
  halfPaidBefore: number,
  /** Someone leaving this month: the half-year's tax is collected now (they won't be here in Sept / March) */
  exiting = false,
) {
  const m = Number(month.slice(5, 7));
  const top = [...s.slabs].sort((a, b) => (b.upTo ?? Infinity) - (a.upTo ?? Infinity))[0]?.amount ?? 0;
  if (s.basis === "MONTHLY") {
    let amount = slab(s.slabs, gross)?.amount ?? 0;
    if (s.special && s.special.month === m && amount > 0 && amount === top) amount = s.special.amount;
    let full = slab(s.slabs, fullGross)?.amount ?? 0;
    if (s.special && s.special.month === m && full > 0 && full === top) full = s.special.amount;
    return { amount, full };
  }
  if (s.collect === "SPREAD") {
    return { amount: rupee((slab(s.slabs, gross * 6)?.amount ?? 0) / 6), full: rupee((slab(s.slabs, fullGross * 6)?.amount ?? 0) / 6) };
  }
  // Outside the collection months nothing is deducted, but `full` stays the half-year's tax so the income-tax
  // projection still counts it.
  if (!s.months.includes(m) && !exiting) return { amount: 0, full: slab(s.slabs, fullGross * 6)?.amount ?? 0 };
  const due = slab(s.slabs, halfGrossBefore + gross)?.amount ?? 0;
  return { amount: Math.max(0, due - halfPaidBefore), full: slab(s.slabs, fullGross * 6)?.amount ?? 0 };
}

export function applyStatutory(rules: StatutoryRules, ctx: StatContext, pay: StatPay): StatResult {
  const p = ctx.person;
  const state = (ctx.state || rules.defaultState || "").toUpperCase();
  const lines: StatLine[] = [];
  const add = (code: string, name: string, kind: StatLine["kind"], full: number, amount: number) => {
    // Only what applies this month is printed (no ₹0 lines for half-yearly tax or exempt people).
    if (amount > 0) lines.push({ code, name, kind, full: r2(full), amount: r2(amount) });
  };

  // Wages under the Labour Codes: allowances beyond half the pay count as wages.
  let wages = pay.wages.earned;
  let fullWages = pay.wages.full;
  if (rules.pf.labourCodeWages) {
    const total = pay.gross; // all remuneration this month
    if (total - wages > total / 2) wages = total / 2;
    const fullTotal = pay.fullGross;
    if (fullTotal - fullWages > fullTotal / 2) fullWages = fullTotal / 2;
  }
  wages = r2(wages);
  fullWages = r2(fullWages);

  // Bonus first: paid monthly it is part of the month's gross for PT and TDS.
  let bonusPaid = 0;
  if (rules.bonus.enabled && fullWages > 0 && fullWages <= rules.bonus.eligibleUpTo) {
    const amount = rupee(pct(rules.bonus.rate) * Math.min(wages, rules.bonus.calcCeiling));
    const full = rupee(pct(rules.bonus.rate) * Math.min(fullWages, rules.bonus.calcCeiling));
    if (rules.bonus.mode === "MONTHLY") {
      add("BONUS", "Statutory bonus", "EARNING", full, amount);
      bonusPaid = amount;
    } else add("BONUS_PROV", "Bonus provision", "EMPLOYER", full, amount);
  }
  const gross = r2(pay.gross + bonusPaid);

  // PF
  let pfEmployee = 0;
  let fullPfEmployee = 0;
  let pfWage = 0;
  let epsWage = 0;
  let edliWage = 0;
  if (rules.pf.enabled && p.pfEnabled && wages > 0) {
    const c = rules.pf.wageCeiling;
    const capped = rules.pf.capAtCeiling && !p.pfFullWage;
    pfWage = capped ? Math.min(wages, c) : wages;
    const fullPfWage = capped ? Math.min(fullWages, c) : fullWages;
    epsWage = ctx.age !== null && ctx.age >= rules.pf.epsAgeLimit ? 0 : Math.min(wages, c);
    edliWage = Math.min(wages, c);
    const ee = rupee(pct(rules.pf.employeeRate) * pfWage);
    const eeFull = rupee(pct(rules.pf.employeeRate) * fullPfWage);
    add("PF", "Provident fund", "DEDUCTION", eeFull, ee);
    const vpf = p.vpfPercent ? rupee(pct(p.vpfPercent) * pfWage) : 0;
    const vpfFull = p.vpfPercent ? rupee(pct(p.vpfPercent) * fullPfWage) : 0;
    add("VPF", "Voluntary PF", "DEDUCTION", vpfFull, vpf);
    pfEmployee = ee + vpf;
    fullPfEmployee = eeFull + vpfFull;
    const er = rupee(pct(rules.pf.employerRate) * pfWage);
    const eps = Math.min(er, rupee(pct(rules.pf.epsRate) * epsWage));
    add("EPS", "Employer pension (EPS)", "EMPLOYER", 0, eps);
    add("EPF_ER", "Employer PF (EPF)", "EMPLOYER", 0, er - eps);
    add("EDLI", "EDLI insurance", "EMPLOYER", 0, rupee(pct(rules.pf.edliRate) * edliWage));
    add("PF_ADMIN", "PF admin charges", "EMPLOYER", 0, rupee(pct(rules.pf.adminRate) * pfWage));
  }

  // ESI
  const esiWage = r2(pay.esiWages.earned + pay.overtime);
  let esiCovered = false;
  if (rules.esi.enabled && p.esiEnabled && esiWage > 0 && pay.payableDays > 0) {
    const judgedOn = rules.esi.contributionPeriods && ctx.esiPeriodGross !== null ? ctx.esiPeriodGross : pay.esiWages.full;
    esiCovered = judgedOn <= rules.esi.wageLimit;
    if (esiCovered) {
      // The daily wage is per calendar day paid, not per day on a 26 / 30-day pay basis.
      const lowWage = esiWage / (pay.paidCalendarDays || pay.payableDays) <= rules.esi.lowWageDaily;
      add("ESI", "ESI", "DEDUCTION", up(pct(rules.esi.employeeRate) * pay.esiWages.full), lowWage ? 0 : up(pct(rules.esi.employeeRate) * esiWage));
      add("ESI_ER", "Employer ESI", "EMPLOYER", 0, up(pct(rules.esi.employerRate) * esiWage));
    }
  }

  // Professional tax
  let pt = 0;
  let fullPt = 0;
  const ptSchedule = rules.pt.states[state];
  if (rules.pt.enabled && p.ptEnabled && ptSchedule?.enabled) {
    const r = professionalTax(ptSchedule, ctx.month, gross, pay.fullGross, ctx.ptHalfGrossBefore, ctx.ptHalfPaidBefore, ctx.exiting ?? false);
    pt = r.amount;
    fullPt = ptSchedule.basis === "HALF_YEARLY" && ptSchedule.collect === "LUMP" ? r.full / 6 : r.full;
    add("PT", "Professional tax", "DEDUCTION", r.full, r.amount);
  }

  // Labour Welfare Fund
  const lwf = rules.lwf.states[state];
  if (rules.lwf.enabled && p.lwfEnabled && lwf?.enabled && lwf.months.includes(Number(ctx.month.slice(5, 7))) && pay.payableDays > 0) {
    add("LWF", "Labour welfare fund", "DEDUCTION", lwf.employee, lwf.employee);
    add("LWF_ER", "Employer LWF", "EMPLOYER", 0, lwf.employer);
  }

  // Gratuity provision
  if (rules.gratuity.enabled && wages > 0) add("GRATUITY", "Gratuity provision", "EMPLOYER", rupee(pct(rules.gratuity.rate) * fullWages), rupee(pct(rules.gratuity.rate) * wages));

  // Income tax
  const taxableGross = r2(pay.taxable.earned + bonusPaid);
  let tax: TaxSheet | null = null;
  if (rules.tds.enabled && p.tdsMonthly !== null) {
    add("TDS", "Income tax (TDS)", "DEDUCTION", p.tdsMonthly, p.tdsMonthly);
    tax = { ...emptySheet(p.taxRegime, monthsLeftInFy(ctx.month)), fixed: true, thisMonth: p.tdsMonthly };
  } else if (rules.tds.enabled) {
    tax = taxSheet(rules.tds, ctx, { ...pay, taxable: { earned: taxableGross, full: pay.taxable.full } }, pfEmployee, fullPfEmployee, pt, fullPt);
    add("TDS", "Income tax (TDS)", "DEDUCTION", tax.thisMonth, tax.thisMonth);
  }

  return {
    lines,
    facts: { state, wages, pfWage: r2(pfWage), epsWage: r2(epsWage), edliWage: r2(edliWage), esiWage, esiCovered, ptGross: gross, taxableGross, pfEmployee, pt, tax },
  };
}

function emptySheet(regime: "NEW" | "OLD", monthsLeft: number): TaxSheet {
  return {
    regime,
    fixed: false,
    salary: 0,
    previousEmployer: 0,
    otherIncome: 0,
    standardDeduction: 0,
    hraExemption: 0,
    professionalTax: 0,
    deductions: 0,
    taxableIncome: 0,
    tax: 0,
    rebate: 0,
    surcharge: 0,
    cess: 0,
    annualTax: 0,
    paidSoFar: 0,
    monthsLeft,
    thisMonth: 0,
  };
}

/**
 * Codes of salary parts the active rules replace (a part with one of these codes is skipped), so a
 * deduction, a company-paid share or a monthly bonus the rules work out is never counted twice.
 */
export function replacedCodes(rules: StatutoryRules): Set<string> {
  const s = new Set<string>();
  if (rules.pf.enabled) ["PF", "VPF", "EPF", "PF_ER", "EPF_ER", "EPS", "EDLI", "PF_ADMIN"].forEach((c) => s.add(c));
  if (rules.esi.enabled) ["ESI", "ESI_ER"].forEach((c) => s.add(c));
  if (rules.pt.enabled) s.add("PT");
  if (rules.lwf.enabled) ["LWF", "LWF_ER"].forEach((c) => s.add(c));
  if (rules.gratuity.enabled) s.add("GRATUITY");
  if (rules.bonus.enabled) s.add(rules.bonus.mode === "MONTHLY" ? "BONUS" : "BONUS_PROV");
  if (rules.tds.enabled) ["TDS", "IT", "INCOMETAX"].forEach((c) => s.add(c));
  return s;
}


/**
 * Rules and context for a "typical month" preview of a salary (the salary form): income tax spread
 * evenly over a full year and half-yearly professional tax shown as its monthly sixth, with no
 * earlier payslips. Monthly pay then reads the same whatever month it is.
 */
export function typicalMonth(rules: StatutoryRules, person: StatContext["person"], state: string | null, year: number): { rules: StatutoryRules; ctx: StatContext } {
  const pt = Object.fromEntries(Object.entries(rules.pt.states).map(([k, s]) => [k, s.basis === "HALF_YEARLY" ? { ...s, collect: "SPREAD" as const } : s]));
  return {
    rules: { ...rules, pt: { ...rules.pt, states: pt }, lwf: { ...rules.lwf, enabled: false } },
    ctx: {
      month: `${year}-04`,
      state,
      age: null,
      person,
      esiPeriodGross: null,
      ptHalfGrossBefore: 0,
      ptHalfPaidBefore: 0,
      ytd: { taxableGross: 0, tds: 0, pf: 0, pt: 0, hra: 0, basic: 0, months: 0 },
    },
  };
}
