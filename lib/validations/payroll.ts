import { z } from "zod";

/**
 * Payroll settings (Settings → Payroll / the Payroll page's setup).
 * - dayBasis: what a month's salary is divided by to get one day's pay. CALENDAR = the days in that
 *   month (28–31), or a fixed 30 or 26 days, as many Indian companies do.
 * - overtimeMultiplier: overtime pay per hour = (full-month gross / dayBasis / hoursPerDay) × this;
 *   0 = overtime isn't paid.
 * - roundNet: round net pay to the nearest rupee.
 * - lockFromDay: when a month can be locked. null = after the month ends; 1–31 = from that day of
 *   the month (for companies that pay before month end). See lib/payroll/lock.ts.
 */
export const payrollSettingsSchema = z.object({
  dayBasis: z.enum(["CALENDAR", "30", "26"]).default("CALENDAR"),
  hoursPerDay: z.coerce.number<number>().min(1).max(24).default(8),
  overtimeMultiplier: z.coerce.number<number>().min(0).max(5).default(0),
  roundNet: z.boolean().default(true),
  lockFromDay: z.coerce.number<number>().int("Pick a whole day").min(1, "Pick a day from 1 to 31").max(31, "Pick a day from 1 to 31").nullable().default(null),
});
export type PayrollSettings = z.output<typeof payrollSettingsSchema>;
export const DEFAULT_PAYROLL_SETTINGS: PayrollSettings = { dayBasis: "CALENDAR", hoursPerDay: 8, overtimeMultiplier: 0, roundNet: true, lockFromDay: null };

export const DAY_BASIS_LABEL: Record<PayrollSettings["dayBasis"], string> = {
  CALENDAR: "Days in the month (28 to 31)",
  "30": "Always 30 days",
  "26": "Always 26 days",
};

// ---- Salary parts ------------------------------------------------------------------

const MAX_PAY = 1_00_00_000;
const money = (label: string) =>
  z.coerce
    .number<number>({ error: `Enter the ${label}` })
    .min(0, `The ${label} can't be negative`)
    .max(MAX_PAY, `The ${label} is too large`)
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Use at most 2 decimals");
const blankToNull = (v: unknown) => (v === "" || v === undefined ? null : v);
const optionalMoney = (label: string) => z.preprocess(blankToNull, money(label).nullable()) as z.ZodType<number | null, number | string | null>;

export const slabSchema = z.object({
  upTo: optionalMoney("slab limit"),
  amount: money("slab amount"),
});

export const componentSchema = z
  .object({
    name: z.string().trim().min(2, "Enter a name").max(60, "Keep the name under 60 characters"),
    code: z
      .string()
      .trim()
      .min(1, "Enter a short code")
      .max(20, "Keep the code under 20 characters")
      .regex(/^[A-Za-z0-9_-]+$/, "Use letters, numbers, - or _ in the code")
      .transform((s) => s.toUpperCase()),
    /** EMPLOYER: paid by the company on top (insurance, meal card): in cost to company, not in gross or deductions */
    kind: z.enum(["EARNING", "DEDUCTION", "EMPLOYER"]),
    calc: z.enum(["FIXED", "PERCENT", "SLAB"]),
    percent: z.preprocess(blankToNull, z.coerce.number<number>().min(0, "Enter a percent from 0 to 100").max(100, "Enter a percent from 0 to 100").nullable()) as z.ZodType<number | null, number | string | null>,
    percentOf: z.enum(["BASIC", "GROSS"]).nullable().default(null),
    maxAmount: optionalMoney("most per month"),
    grossLimit: optionalMoney("gross limit"),
    slabs: z.array(slabSchema).max(20).nullable().default(null),
    prorate: z.boolean(),
    isBasic: z.boolean(),
    /** Earnings only: counts as wages (PF, bonus, gratuity base) / for ESI / as taxable income */
    inWages: z.boolean().default(false),
    inEsiWages: z.boolean().default(true),
    taxable: z.boolean().default(true),
    sortOrder: z.coerce.number<number>().int().min(0).max(999).default(0),
    isActive: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.calc === "PERCENT") {
      if (v.percent === null) ctx.addIssue({ code: "custom", message: "Enter the percent", path: ["percent"] });
      if (!v.percentOf) ctx.addIssue({ code: "custom", message: "Pick what the percent is of", path: ["percentOf"] });
      if (v.isBasic && v.percentOf === "BASIC") ctx.addIssue({ code: "custom", message: "Basic can't be a percent of itself", path: ["percentOf"] });
    }
    if (v.calc === "SLAB") {
      if (v.kind !== "DEDUCTION") ctx.addIssue({ code: "custom", message: "Slabs are only for deductions such as professional tax", path: ["calc"] });
      if (!v.slabs?.length) ctx.addIssue({ code: "custom", message: "Add at least one slab", path: ["slabs"] });
    }
    if (v.isBasic && v.kind !== "EARNING") ctx.addIssue({ code: "custom", message: "Basic must be an earning", path: ["isBasic"] });
  })
  .transform((v) => ({
    ...v,
    percent: v.calc === "PERCENT" ? v.percent : null,
    percentOf: v.calc === "PERCENT" ? v.percentOf : null,
    slabs: v.calc === "SLAB" ? [...(v.slabs ?? [])].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity)) : null,
    inWages: v.kind === "EARNING" && (v.inWages || v.isBasic),
    inEsiWages: v.kind === "EARNING" && v.inEsiWages,
    taxable: v.kind === "EARNING" && v.taxable,
  }));
export type ComponentInput = z.input<typeof componentSchema>;

export const CALC_LABEL = { FIXED: "Each person's amount", PERCENT: "Percent", SLAB: "Slabs by gross" } as const;

/**
 * The usual Indian salary parts, offered when none exist yet. While the government rules are on
 * (Payroll → Setup), PF, ESI, professional tax and TDS are worked out by those rules and these
 * deduction parts are skipped; they apply only if a rule is switched off.
 */
export const DEFAULT_COMPONENTS: z.input<typeof componentSchema>[] = [
  { name: "Basic", code: "BASIC", kind: "EARNING", calc: "FIXED", percent: null, percentOf: null, maxAmount: null, grossLimit: null, slabs: null, prorate: true, isBasic: true, inWages: true, sortOrder: 10, isActive: true },
  { name: "House rent allowance", code: "HRA", kind: "EARNING", calc: "FIXED", percent: null, percentOf: null, maxAmount: null, grossLimit: null, slabs: null, prorate: true, isBasic: false, sortOrder: 20, isActive: true },
  { name: "Special allowance", code: "SPECIAL", kind: "EARNING", calc: "FIXED", percent: null, percentOf: null, maxAmount: null, grossLimit: null, slabs: null, prorate: true, isBasic: false, sortOrder: 30, isActive: true },
  { name: "Provident fund", code: "PF", kind: "DEDUCTION", calc: "PERCENT", percent: 12, percentOf: "BASIC", maxAmount: 1800, grossLimit: null, slabs: null, prorate: true, isBasic: false, sortOrder: 110, isActive: true },
  { name: "ESI", code: "ESI", kind: "DEDUCTION", calc: "PERCENT", percent: 0.75, percentOf: "GROSS", maxAmount: null, grossLimit: 21000, slabs: null, prorate: true, isBasic: false, sortOrder: 120, isActive: true },
  {
    name: "Professional tax",
    code: "PT",
    kind: "DEDUCTION",
    calc: "SLAB",
    percent: null,
    percentOf: null,
    maxAmount: null,
    grossLimit: null,
    // Tamil Nadu's half-yearly slabs (revised Oct 2024: ₹0 / 180 / 425 / 930 / 1,025 / 1,250) as a monthly sixth.
    // Only used when the Government rules' professional tax is switched off.
    slabs: [
      { upTo: 3500, amount: 0 },
      { upTo: 5000, amount: 30 },
      { upTo: 7500, amount: 70.83 },
      { upTo: 10000, amount: 155 },
      { upTo: 12500, amount: 170.83 },
      { upTo: null, amount: 208.33 },
    ],
    prorate: true,
    isBasic: false,
    sortOrder: 130,
    isActive: true,
  },
  { name: "Income tax (TDS)", code: "TDS", kind: "DEDUCTION", calc: "FIXED", percent: null, percentOf: null, maxAmount: null, grossLimit: null, slabs: null, prorate: false, isBasic: false, sortOrder: 140, isActive: true },
];

// ---- A person's salary and bank details --------------------------------------------

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");

export const salarySchema = z.object({
  effectiveFrom: ymd,
  note: z.string().trim().max(200, "Keep the note under 200 characters").default(""),
  amounts: z.array(z.object({ componentId: z.number().int().positive(), amount: money("amount") })).max(100),
});
export type SalaryInput = z.input<typeof salarySchema>;

const optionalText = (max: number, re?: RegExp, message?: string) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters`)
    .transform((s) => s.toUpperCase().replace(/\s+/g, ""))
    .refine((s) => !s || !re || re.test(s), message ?? "Check this value")
    .transform((s) => s || null);

export const payInfoSchema = z.object({
  bankName: z
    .string()
    .trim()
    .max(100, "Keep the bank name under 100 characters")
    .transform((s) => s || null),
  accountNumber: optionalText(30, /^[0-9A-Z]{6,30}$/, "Enter the account number (digits only)"),
  ifsc: optionalText(15, /^[A-Z]{4}0[A-Z0-9]{6}$/, "IFSC is 11 characters, like SBIN0001234"),
  pan: optionalText(10, /^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN is 10 characters, like ABCDE1234F"),
  uan: optionalText(20, /^[0-9]{12}$/, "UAN is 12 digits"),
  esiNumber: optionalText(20, /^[0-9]{10,17}$/, "ESI number is 10 to 17 digits"),
});
export type PayInfoInput = z.input<typeof payInfoSchema>;

/** "XXXXXX1234": only the last 4 digits. */
export const maskAccount = (n: string | null | undefined) => (n ? `${"X".repeat(Math.max(0, Math.min(8, n.length - 4)))}${n.slice(-4)}` : null);

// ---- Monthly run -------------------------------------------------------------------

export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a month");

export const adjustmentSchema = z.object({
  kind: z.enum(["EARNING", "DEDUCTION"]),
  label: z.string().trim().min(2, "Say what it is, e.g. Bonus").max(60, "Keep it under 60 characters"),
  amount: money("amount").refine((n) => n > 0, "Enter the amount"),
  note: z.string().trim().max(200, "Keep the note under 200 characters").default(""),
});
export type AdjustmentInput = z.input<typeof adjustmentSchema>;

export const unlockSchema = z.string().trim().min(3, "Say why it's being unlocked").max(500, "Keep the reason under 500 characters");

export const PAYROLL_VIEWS = ["run", "salaries", "setup", "import"] as const;
export type PayrollView = (typeof PAYROLL_VIEWS)[number];

export const payrollParams = z.object({
  view: z.enum(PAYROLL_VIEWS).catch("run"),
  month: monthSchema.optional().catch(undefined),
});

// ---- Import ------------------------------------------------------------------------

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

export const COLUMN_ROLES = ["ignore", "code", "name", "payable", "lop", "gross", "net", "component", "newEarning", "newDeduction"] as const;
export type ColumnRole = (typeof COLUMN_ROLES)[number];

export const columnMapSchema = z.object({
  role: z.enum(COLUMN_ROLES),
  componentId: z.number().int().positive().nullable().default(null),
});
export type ColumnMap = z.input<typeof columnMapSchema>;

export const importSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{24}$/),
  sheet: z.number().int().min(0).max(100),
  headerRow: z.number().int().min(1).max(50),
  month: monthSchema,
  columns: z.array(columnMapSchema).max(200),
  /** Pick an employee for rows the file's name or code didn't match: row number → employee id */
  picks: z.record(z.string(), z.number().int().positive()).default({}),
});
export type ImportInput = z.input<typeof importSchema>;

export const ROLE_LABEL: Record<ColumnRole, string> = {
  ignore: "Ignore",
  code: "Employee code",
  name: "Employee name",
  payable: "Payable days",
  lop: "Loss-of-pay days",
  gross: "Gross",
  net: "Net pay",
  component: "Salary part",
  newEarning: "New earning",
  newDeduction: "New deduction",
};
