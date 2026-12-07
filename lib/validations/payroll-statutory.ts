import { z } from "zod";

/**
 * Indian government payroll rules (Payroll → Setup → Government rules). Every rule can be switched
 * off, and every rate, ceiling and state schedule is editable, because the government changes them
 * and companies with an exemption or a better-than-law policy need to follow their own numbers.
 *
 * The defaults are the rules as of FY 2025-26 (PF, ESI, income tax after the 2025 Budget, the
 * Labour Codes in force from 21 Nov 2025) and the main states' professional tax and Labour Welfare
 * Fund. HR should check them against the latest notifications each April.
 */

const pct = (label: string) => z.coerce.number({ invalid_type_error: `Enter the ${label}` }).min(0, `The ${label} can't be negative`).max(100, `The ${label} can't be above 100`);
const amount = (label: string) => z.coerce.number({ invalid_type_error: `Enter the ${label}` }).min(0, `The ${label} can't be negative`).max(1_00_00_00_000, `The ${label} is too large`);
const nullableAmount = (label: string) => z.preprocess((v) => (v === "" || v === undefined ? null : v), amount(label).nullable()) as z.ZodType<number | null, z.ZodTypeDef, number | string | null>;
const month = z.coerce.number().int().min(1).max(12);

/** Applies while the income is ≤ upTo (null = and above). */
export const ptSlabSchema = z.object({ upTo: nullableAmount("slab limit"), amount: amount("amount") });
export const taxSlabSchema = z.object({ upTo: nullableAmount("slab limit"), rate: pct("rate") });

export const ptScheduleSchema = z.object({
  name: z.string().trim().min(2).max(40),
  enabled: z.boolean().default(true),
  /**
   * MONTHLY: slabs on the month's gross.
   * HALF_YEARLY: slabs on the half-year's gross (Apr–Sep, Oct–Mar), as in Tamil Nadu and Kerala.
   */
  basis: z.enum(["MONTHLY", "HALF_YEARLY"]),
  /** HALF_YEARLY only. LUMP: the half-year's tax in the months listed below. SPREAD: a sixth each month. */
  collect: z.enum(["LUMP", "SPREAD"]).default("LUMP"),
  /** HALF_YEARLY + LUMP: the months it's deducted in (9 = September, 3 = March) */
  months: z.array(month).max(12).default([9, 3]),
  slabs: z.array(ptSlabSchema).min(1, "Add at least one slab").max(20),
  /** A month whose top-slab amount differs (Karnataka and Maharashtra: ₹300 in February) */
  special: z.object({ month, amount: amount("amount") }).nullable().default(null),
});
export type PtSchedule = z.output<typeof ptScheduleSchema>;

export const lwfScheduleSchema = z.object({
  name: z.string().trim().min(2).max(40),
  enabled: z.boolean().default(true),
  employee: amount("employee share"),
  employer: amount("employer share"),
  /** Months it's collected in (1 = January) */
  months: z.array(month).min(1, "Pick at least one month").max(12),
});
export type LwfSchedule = z.output<typeof lwfScheduleSchema>;

export const taxRegimeSchema = z.object({
  standardDeduction: amount("standard deduction"),
  slabs: z.array(taxSlabSchema).min(1).max(15),
  /** Tax is fully waived while taxable income ≤ rebateUpTo, up to rebateMax (with marginal relief just above) */
  rebateUpTo: amount("rebate limit"),
  rebateMax: amount("most rebate"),
  /** Surcharge on tax above these incomes, highest first applies */
  surcharge: z.array(z.object({ above: amount("income"), rate: pct("rate") })).max(10),
});
export type TaxRegimeRules = z.output<typeof taxRegimeSchema>;

const regNo = (label: string, max: number) => z.string().trim().max(max, `Keep the ${label} under ${max} characters`).default("");

export const statutorySchema = z.object({
  /** State used for people whose branch has no state (Indian state code) */
  defaultState: z.string().trim().max(5).default("TN"),
  /** The company's registrations, printed on payslips and used in the EPFO / ESIC files */
  employer: z
    .object({
      pfCode: regNo("PF establishment code", 30),
      esiCode: regNo("ESI employer code", 30),
      pan: regNo("PAN", 10),
      tan: regNo("TAN", 10),
      ptNumber: regNo("professional tax number", 40),
    })
    .default({}),
  pf: z.object({
    enabled: z.boolean(),
    employeeRate: pct("employee rate"),
    employerRate: pct("employer rate"),
    /** PF wages above this aren't counted (₹15,000) unless the person opted for full wages */
    wageCeiling: amount("wage ceiling"),
    capAtCeiling: z.boolean(),
    /** Pension scheme share of the employer's contribution, always on wages up to the ceiling */
    epsRate: pct("pension rate"),
    edliRate: pct("EDLI rate"),
    adminRate: pct("admin charge"),
    /** No pension share from this age (58) */
    epsAgeLimit: z.coerce.number().int().min(0).max(100),
    /** Labour Codes: when allowances are more than half of pay, the excess counts as wages */
    labourCodeWages: z.boolean(),
  }),
  esi: z.object({
    enabled: z.boolean(),
    employeeRate: pct("employee rate"),
    employerRate: pct("employer rate"),
    /** Covered while monthly gross is at most this (₹21,000) */
    wageLimit: amount("wage limit"),
    /** Someone covered at the start of a contribution period (Apr–Sep, Oct–Mar) stays covered to its end */
    contributionPeriods: z.boolean(),
    /** Average daily wage at or below this: the employee pays nothing, the employer still does (₹176) */
    lowWageDaily: amount("daily wage"),
  }),
  pt: z.object({ enabled: z.boolean(), states: z.record(z.string().max(5), ptScheduleSchema) }),
  lwf: z.object({ enabled: z.boolean(), states: z.record(z.string().max(5), lwfScheduleSchema) }),
  tds: z.object({
    enabled: z.boolean(),
    /** Health and education cess on tax + surcharge (4%) */
    cess: pct("cess"),
    NEW: taxRegimeSchema,
    OLD: taxRegimeSchema,
    /** Old regime: most for section 80C (₹1,50,000) and home-loan interest (₹2,00,000) */
    limit80C: amount("80C limit"),
    limitHomeLoan: amount("home-loan limit"),
  }),
  bonus: z.object({
    enabled: z.boolean(),
    /** PROVISION: shown as an employer cost each month. MONTHLY: paid with the salary as an earning. */
    mode: z.enum(["PROVISION", "MONTHLY"]),
    rate: pct("bonus rate"),
    /** Only people with wages at most this get it (₹21,000) */
    eligibleUpTo: amount("eligibility limit"),
    /** Bonus is worked out on wages up to this (₹7,000 or the minimum wage, whichever is higher) */
    calcCeiling: amount("calculation ceiling"),
  }),
  gratuity: z.object({
    enabled: z.boolean(),
    /** Monthly provision as a percent of wages (15/26 days a year ≈ 4.81%) */
    rate: pct("gratuity rate"),
  }),
});
export type StatutoryRules = z.output<typeof statutorySchema>;
export type StatutoryRulesInput = z.input<typeof statutorySchema>;

export const STATES: Record<string, string> = {
  AN: "Andaman & Nicobar",
  AP: "Andhra Pradesh",
  AR: "Arunachal Pradesh",
  AS: "Assam",
  BR: "Bihar",
  CH: "Chandigarh",
  CG: "Chhattisgarh",
  DL: "Delhi",
  GA: "Goa",
  GJ: "Gujarat",
  HR: "Haryana",
  HP: "Himachal Pradesh",
  JK: "Jammu & Kashmir",
  JH: "Jharkhand",
  KA: "Karnataka",
  KL: "Kerala",
  LA: "Ladakh",
  MP: "Madhya Pradesh",
  MH: "Maharashtra",
  MN: "Manipur",
  ML: "Meghalaya",
  MZ: "Mizoram",
  NL: "Nagaland",
  OD: "Odisha",
  PY: "Puducherry",
  PB: "Punjab",
  RJ: "Rajasthan",
  SK: "Sikkim",
  TN: "Tamil Nadu",
  TS: "Telangana",
  TR: "Tripura",
  UP: "Uttar Pradesh",
  UK: "Uttarakhand",
  WB: "West Bengal",
};

/** Professional tax by state. States not listed have none (Delhi, Haryana, UP, Rajasthan…) or need a custom schedule. */
export const DEFAULT_PT: Record<string, PtSchedule> = {
  TN: {
    name: "Tamil Nadu",
    enabled: true,
    basis: "HALF_YEARLY",
    collect: "LUMP",
    months: [9, 3],
    slabs: [
      { upTo: 21000, amount: 0 },
      { upTo: 30000, amount: 180 },
      { upTo: 45000, amount: 425 },
      { upTo: 60000, amount: 930 },
      { upTo: 75000, amount: 1025 },
      { upTo: null, amount: 1250 },
    ],
    special: null,
  },
  KL: {
    name: "Kerala",
    enabled: true,
    basis: "HALF_YEARLY",
    collect: "LUMP",
    months: [9, 3],
    slabs: [
      { upTo: 11999.99, amount: 0 },
      { upTo: 17999.99, amount: 320 },
      { upTo: 29999.99, amount: 450 },
      { upTo: 44999.99, amount: 600 },
      { upTo: 99999.99, amount: 750 },
      { upTo: 124999.99, amount: 1000 },
      { upTo: null, amount: 1250 },
    ],
    special: null,
  },
  KA: { name: "Karnataka", enabled: true, basis: "MONTHLY", collect: "LUMP", months: [], slabs: [{ upTo: 24999.99, amount: 0 }, { upTo: null, amount: 200 }], special: { month: 2, amount: 300 } },
  MH: {
    name: "Maharashtra",
    enabled: true,
    basis: "MONTHLY",
    collect: "LUMP",
    months: [],
    slabs: [
      { upTo: 7500, amount: 0 },
      { upTo: 10000, amount: 175 },
      { upTo: null, amount: 200 },
    ],
    special: { month: 2, amount: 300 },
  },
  TS: { name: "Telangana", enabled: true, basis: "MONTHLY", collect: "LUMP", months: [], slabs: [{ upTo: 15000, amount: 0 }, { upTo: 20000, amount: 150 }, { upTo: null, amount: 200 }], special: null },
  AP: { name: "Andhra Pradesh", enabled: true, basis: "MONTHLY", collect: "LUMP", months: [], slabs: [{ upTo: 15000, amount: 0 }, { upTo: 20000, amount: 150 }, { upTo: null, amount: 200 }], special: null },
  WB: {
    name: "West Bengal",
    enabled: true,
    basis: "MONTHLY",
    collect: "LUMP",
    months: [],
    slabs: [
      { upTo: 10000, amount: 0 },
      { upTo: 15000, amount: 110 },
      { upTo: 25000, amount: 130 },
      { upTo: 40000, amount: 150 },
      { upTo: null, amount: 200 },
    ],
    special: null,
  },
  GJ: { name: "Gujarat", enabled: true, basis: "MONTHLY", collect: "LUMP", months: [], slabs: [{ upTo: 11999.99, amount: 0 }, { upTo: null, amount: 200 }], special: null },
};

/** Labour Welfare Fund by state (employee / employer share, collection months). */
export const DEFAULT_LWF: Record<string, LwfSchedule> = {
  TN: { name: "Tamil Nadu", enabled: true, employee: 20, employer: 40, months: [1] },
  KA: { name: "Karnataka", enabled: true, employee: 50, employer: 100, months: [1] },
  MH: { name: "Maharashtra", enabled: true, employee: 25, employer: 75, months: [6, 12] },
  GJ: { name: "Gujarat", enabled: true, employee: 6, employer: 12, months: [6, 12] },
  WB: { name: "West Bengal", enabled: true, employee: 3, employer: 15, months: [6, 12] },
  TS: { name: "Telangana", enabled: true, employee: 2, employer: 5, months: [1] },
  AP: { name: "Andhra Pradesh", enabled: true, employee: 30, employer: 70, months: [1] },
};

export const DEFAULT_STATUTORY: StatutoryRules = {
  defaultState: "TN",
  employer: { pfCode: "", esiCode: "", pan: "", tan: "", ptNumber: "" },
  pf: { enabled: true, employeeRate: 12, employerRate: 12, wageCeiling: 15000, capAtCeiling: true, epsRate: 8.33, edliRate: 0.5, adminRate: 0.5, epsAgeLimit: 58, labourCodeWages: true },
  esi: { enabled: true, employeeRate: 0.75, employerRate: 3.25, wageLimit: 21000, contributionPeriods: true, lowWageDaily: 176 },
  pt: { enabled: true, states: DEFAULT_PT },
  lwf: { enabled: true, states: DEFAULT_LWF },
  tds: {
    enabled: true,
    cess: 4,
    NEW: {
      standardDeduction: 75000,
      slabs: [
        { upTo: 400000, rate: 0 },
        { upTo: 800000, rate: 5 },
        { upTo: 1200000, rate: 10 },
        { upTo: 1600000, rate: 15 },
        { upTo: 2000000, rate: 20 },
        { upTo: 2400000, rate: 25 },
        { upTo: null, rate: 30 },
      ],
      rebateUpTo: 1200000,
      rebateMax: 60000,
      surcharge: [
        { above: 20000000, rate: 25 },
        { above: 10000000, rate: 15 },
        { above: 5000000, rate: 10 },
      ],
    },
    OLD: {
      standardDeduction: 50000,
      slabs: [
        { upTo: 250000, rate: 0 },
        { upTo: 500000, rate: 5 },
        { upTo: 1000000, rate: 20 },
        { upTo: null, rate: 30 },
      ],
      rebateUpTo: 500000,
      rebateMax: 12500,
      surcharge: [
        { above: 50000000, rate: 37 },
        { above: 20000000, rate: 25 },
        { above: 10000000, rate: 15 },
        { above: 5000000, rate: 10 },
      ],
    },
    limit80C: 150000,
    limitHomeLoan: 200000,
  },
  bonus: { enabled: false, mode: "PROVISION", rate: 8.33, eligibleUpTo: 21000, calcCeiling: 7000 },
  gratuity: { enabled: false, rate: 4.81 },
};

// ---- A person's income-tax declarations --------------------------------------------

const declAmount = (label: string) => z.preprocess((v) => (v === "" || v === null || v === undefined ? 0 : v), amount(label)) as z.ZodType<number, z.ZodTypeDef, number | string | null | undefined>;

/** What a person declares for the year (yearly amounts). Rent, 80C, 80D and home loan count only in the old regime. */
export const declarationsSchema = z.object({
  rentMonthly: declAmount("monthly rent"),
  metro: z.boolean().default(false),
  sec80C: declAmount("80C investments"),
  sec80D: declAmount("health insurance (80D)"),
  homeLoanInterest: declAmount("home-loan interest"),
  otherDeductions: declAmount("other deductions"),
  otherIncome: declAmount("other income"),
  previousEmployerIncome: declAmount("previous employer's salary"),
  previousEmployerTds: declAmount("previous employer's TDS"),
});
export type Declarations = z.output<typeof declarationsSchema>;
export const EMPTY_DECLARATIONS: Declarations = {
  rentMonthly: 0,
  metro: false,
  sec80C: 0,
  sec80D: 0,
  homeLoanInterest: 0,
  otherDeductions: 0,
  otherIncome: 0,
  previousEmployerIncome: 0,
  previousEmployerTds: 0,
};

export function readDeclarations(json: unknown): Declarations {
  const r = declarationsSchema.safeParse(json ?? {});
  return r.success ? r.data : EMPTY_DECLARATIONS;
}

/** A person's government-rule settings (EmployeePayInfo). */
export const statutoryPersonSchema = z.object({
  pfEnabled: z.boolean(),
  pfFullWage: z.boolean(),
  vpfPercent: z.preprocess((v) => (v === "" || v === undefined ? null : v), pct("voluntary PF").nullable()) as z.ZodType<number | null, z.ZodTypeDef, number | string | null>,
  esiEnabled: z.boolean(),
  ptEnabled: z.boolean(),
  lwfEnabled: z.boolean(),
  taxRegime: z.enum(["NEW", "OLD"]),
  tdsMonthly: nullableAmount("monthly TDS"),
  declarations: declarationsSchema,
});
export type StatutoryPerson = z.output<typeof statutoryPersonSchema>;
export type StatutoryPersonInput = z.input<typeof statutoryPersonSchema>;

export const DEFAULT_PERSON: StatutoryPerson = {
  pfEnabled: true,
  pfFullWage: false,
  vpfPercent: null,
  esiEnabled: true,
  ptEnabled: true,
  lwfEnabled: true,
  taxRegime: "NEW",
  tdsMonthly: null,
  declarations: EMPTY_DECLARATIONS,
};

/** Codes the government rules produce. A salary part with one of these codes is replaced while its rule is on. */
export const STATUTORY_CODES = {
  PF: "pf",
  VPF: "pf",
  ESI: "esi",
  PT: "pt",
  LWF: "lwf",
  TDS: "tds",
  BONUS: "bonus",
} as const;

/** The financial year (April–March) a month belongs to, as its first month: "2026-11" → "2026-04". */
export function fyStart(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return `${m >= 4 ? y : y - 1}-04`;
}

/** Months left in the financial year, counting this one: November → 5 (Nov–Mar). */
export function monthsLeftInFy(month: string): number {
  const m = Number(month.slice(5, 7));
  return m >= 4 ? 12 - m + 4 : 4 - m;
}

/** ESI contribution period start for a month: Apr–Sep → "YYYY-04", Oct–Mar → "YYYY-10". */
export function esiPeriodStart(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  if (m >= 4 && m <= 9) return `${y}-04`;
  return m >= 10 ? `${y}-10` : `${y - 1}-10`;
}

/** Half-year for professional tax (Apr–Sep, Oct–Mar), same as the ESI period. */
export const ptHalfStart = esiPeriodStart;
