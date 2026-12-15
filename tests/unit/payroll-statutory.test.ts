import { describe, expect, it } from "vitest";
import { calculatePay, type CalcComponent } from "@/lib/payroll/calculate";
import { annualTax, professionalTax, replacedCodes, typicalMonth, type StatContext } from "@/lib/payroll/statutory";
import { DEFAULT_PERSON, DEFAULT_STATUTORY, esiPeriodStart, monthsLeftInFy, type StatutoryRules } from "@/lib/validations/payroll-statutory";

const comp = (id: number, code: string, extra: Partial<CalcComponent> = {}): CalcComponent => ({
  id,
  code,
  name: code,
  kind: "EARNING",
  calc: "FIXED",
  percent: null,
  percentOf: null,
  maxAmount: null,
  grossLimit: null,
  slabs: null,
  prorate: true,
  isBasic: false,
  sortOrder: id,
  ...extra,
});

const COMPONENTS: CalcComponent[] = [
  comp(1, "BASIC", { isBasic: true, inWages: true }),
  comp(2, "HRA"),
  comp(3, "SPECIAL"),
  // A plain PF part: skipped while the PF rule is on.
  comp(4, "PF", { kind: "DEDUCTION", calc: "PERCENT", percent: 12, percentOf: "BASIC", maxAmount: 1800 }),
  comp(5, "INSURANCE", { kind: "EMPLOYER" }),
];

/** Rules with only the named parts on (so each test sees one rule at a time). */
function only(...on: ("pf" | "esi" | "pt" | "lwf" | "tds" | "bonus" | "gratuity")[]): StatutoryRules {
  const r = structuredClone(DEFAULT_STATUTORY);
  for (const k of ["pf", "esi", "pt", "lwf", "tds", "bonus", "gratuity"] as const) r[k].enabled = on.includes(k);
  return r;
}

function ctx(over: Partial<StatContext> = {}): StatContext {
  return {
    month: "2026-11",
    state: "TN",
    age: 30,
    person: DEFAULT_PERSON,
    esiPeriodGross: null,
    ptHalfGrossBefore: 0,
    ptHalfPaidBefore: 0,
    ytd: { taxableGross: 0, tds: 0, pf: 0, pt: 0, hra: 0, basic: 0, months: 0 },
    ...over,
  };
}

function pay(basic: number, hra: number, special: number, rules: StatutoryRules, c: Partial<StatContext> = {}, lopDays = 0, extra: Record<number, number> = {}) {
  return calculatePay({
    components: COMPONENTS,
    amounts: { 1: basic, 2: hra, 3: special, ...extra },
    attendance: { calendarDays: 30, employedDays: 30, lopDays, overtimeHours: 0 },
    settings: { dayBasis: "CALENDAR", hoursPerDay: 8, overtimeMultiplier: 0, roundNet: true },
    statutory: { rules, ctx: ctx(c) },
  });
}
const line = (r: ReturnType<typeof pay>, code: string) => r.lines.find((l) => l.code === code)?.amount;

describe("calendar helpers", () => {
  it("counts the months left in the financial year", () => {
    expect(monthsLeftInFy("2026-04")).toBe(12);
    expect(monthsLeftInFy("2026-11")).toBe(5);
    expect(monthsLeftInFy("2027-03")).toBe(1);
  });
  it("finds the ESI contribution period", () => {
    expect(esiPeriodStart("2026-05")).toBe("2026-04");
    expect(esiPeriodStart("2026-11")).toBe("2026-10");
    expect(esiPeriodStart("2027-02")).toBe("2026-10");
  });
});

describe("PF", () => {
  it("takes 12% of wages up to ₹15,000 and splits the employer share", () => {
    const r = pay(30000, 12000, 18000, only("pf"));
    expect(line(r, "PF")).toBe(1800);
    expect(r.lines.filter((l) => l.code === "PF")).toHaveLength(1); // the plain PF part is skipped
    expect(line(r, "EPS")).toBe(1250);
    expect(line(r, "EPF_ER")).toBe(550);
    expect(line(r, "EDLI")).toBe(75);
    expect(line(r, "PF_ADMIN")).toBe(75);
    expect(r.net).toBe(60000 - 1800);
  });

  it("counts allowances beyond half the pay as wages (Labour Codes)", () => {
    const r = pay(9000, 6000, 9000, only("pf"));
    expect(r.statutory?.wages).toBe(12000);
    expect(line(r, "PF")).toBe(1440);
  });

  it("uses full wages for higher PF and adds voluntary PF", () => {
    const r = pay(30000, 12000, 18000, only("pf"), { person: { ...DEFAULT_PERSON, pfFullWage: true, vpfPercent: 5 } });
    expect(line(r, "PF")).toBe(3600);
    expect(line(r, "VPF")).toBe(1500);
    expect(line(r, "EPS")).toBe(1250);
    expect(line(r, "EPF_ER")).toBe(2350);
  });

  it("stops the pension share at 58", () => {
    const r = pay(30000, 12000, 18000, only("pf"), { age: 58 });
    expect(line(r, "EPS")).toBeUndefined();
    expect(line(r, "EPF_ER")).toBe(1800);
  });

  it("skips people switched off", () => {
    const r = pay(30000, 12000, 18000, only("pf"), { person: { ...DEFAULT_PERSON, pfEnabled: false } });
    expect(line(r, "PF")).toBeUndefined();
  });
});

describe("ESI", () => {
  it("covers gross up to ₹21,000 and rounds up", () => {
    const r = pay(10000, 4000, 6000, only("esi"));
    expect(line(r, "ESI")).toBe(150);
    expect(line(r, "ESI_ER")).toBe(650);
  });

  it("doesn't cover higher pay", () => {
    expect(line(pay(12500, 5000, 7500, only("esi")), "ESI")).toBeUndefined();
  });

  it("keeps someone covered until the period ends after a raise", () => {
    const r = pay(12500, 5000, 7500, only("esi"), { esiPeriodGross: 20000 });
    expect(line(r, "ESI")).toBe(188);
    expect(line(r, "ESI_ER")).toBe(813);
  });

  it("charges only the employer when the daily wage is ₹176 or less", () => {
    const r = pay(2500, 1000, 1500, only("esi"));
    expect(line(r, "ESI")).toBeUndefined();
    expect(line(r, "ESI_ER")).toBe(163);
  });
});

describe("professional tax", () => {
  const tn = DEFAULT_STATUTORY.pt.states.TN!;
  it("Tamil Nadu: the half-year's tax in September and March", () => {
    expect(professionalTax(tn, "2026-09", 20000, 20000, 100000, 0).amount).toBe(1250);
    expect(professionalTax(tn, "2026-08", 20000, 20000, 80000, 0).amount).toBe(0);
    expect(professionalTax(tn, "2027-03", 4000, 4000, 20000, 0).amount).toBe(180);
  });
  it("Tamil Nadu: someone leaving before September pays the half-year's tax in their last month", () => {
    // Leaves 31 Jul on ₹40,000 a month: Apr–Jul = ₹1,60,000 → ₹1,250
    expect(professionalTax(tn, "2026-07", 40000, 40000, 120000, 0, true).amount).toBe(1250);
  });
  it("Tamil Nadu: the half-year's tax is still known outside the collection months (for the income-tax projection)", () => {
    const r = professionalTax(tn, "2026-11", 50000, 50000, 50000, 0);
    expect(r.amount).toBe(0);
    expect(r.full).toBe(1250);
  });
  it("Tamil Nadu spread over the months", () => {
    expect(professionalTax({ ...tn, collect: "SPREAD" }, "2026-11", 20000, 20000, 0, 0).amount).toBe(208);
  });
  it("Karnataka: ₹200, ₹300 in February, none below ₹25,000", () => {
    const ka = DEFAULT_STATUTORY.pt.states.KA!;
    expect(professionalTax(ka, "2026-11", 30000, 30000, 0, 0).amount).toBe(200);
    expect(professionalTax(ka, "2027-02", 30000, 30000, 0, 0).amount).toBe(300);
    expect(professionalTax(ka, "2026-11", 24999.5, 24999.5, 0, 0).amount).toBe(0);
  });
  it("follows the branch state, and states without a schedule pay none", () => {
    expect(line(pay(15000, 6000, 9000, only("pt"), { state: "KA" }), "PT")).toBe(200);
    expect(line(pay(15000, 6000, 9000, only("pt"), { state: "DL" }), "PT")).toBeUndefined();
  });
});

describe("Labour Welfare Fund", () => {
  it("Tamil Nadu collects in January", () => {
    const jan = pay(15000, 6000, 9000, only("lwf"), { month: "2027-01" });
    expect(line(jan, "LWF")).toBe(20);
    expect(line(jan, "LWF_ER")).toBe(40);
    expect(line(pay(15000, 6000, 9000, only("lwf")), "LWF")).toBeUndefined();
  });
});

describe("income tax", () => {
  const NEW = DEFAULT_STATUTORY.tds.NEW;
  it("waives tax up to ₹12 lakh taxable (new regime)", () => {
    expect(annualTax(NEW, "NEW", 4, 1125000).total).toBe(0);
  });
  it("gives marginal relief just above ₹12 lakh", () => {
    expect(annualTax(NEW, "NEW", 4, 1210000).total).toBe(10400);
  });
  it("taxes ₹15 lakh salary and spreads it over the year", () => {
    const r = pay(62500, 25000, 37500, only("tds"), { month: "2026-04" });
    expect(r.statutory?.tax?.annualTax).toBe(97500);
    expect(line(r, "TDS")).toBe(8125);
  });
  it("takes what's left after TDS already deducted this year", () => {
    const r = pay(62500, 25000, 37500, only("tds"), { ytd: { taxableGross: 875000, tds: 56875, pf: 0, pt: 0, hra: 0, basic: 0, months: 7 } });
    expect(line(r, "TDS")).toBe(8125);
  });
  it("old regime: 80C (with PF) capped at ₹1.5 lakh", () => {
    const person = { ...DEFAULT_PERSON, taxRegime: "OLD" as const, declarations: { ...DEFAULT_PERSON.declarations, sec80C: 150000 } };
    const r = pay(50000, 20000, 30000, only("tds", "pf"), { month: "2026-04", state: "DL", person });
    expect(r.statutory?.tax?.deductions).toBe(150000);
    expect(r.statutory?.tax?.taxableIncome).toBe(1000000);
    expect(r.statutory?.tax?.annualTax).toBe(117000);
    expect(line(r, "TDS")).toBe(9750);
  });
  it("old regime: HRA exemption", () => {
    const person = { ...DEFAULT_PERSON, taxRegime: "OLD" as const, declarations: { ...DEFAULT_PERSON.declarations, rentMonthly: 15000, metro: true } };
    const r = pay(25000, 10000, 15000, only("tds"), { month: "2026-04", state: "DL", person });
    expect(r.statutory?.tax?.hraExemption).toBe(120000);
    expect(line(r, "TDS")).toBeUndefined(); // under the rebate limit
  });
  it("a fixed monthly TDS replaces the working", () => {
    const r = pay(62500, 25000, 37500, only("tds"), { person: { ...DEFAULT_PERSON, tdsMonthly: 5000 } });
    expect(line(r, "TDS")).toBe(5000);
  });
});

describe("bonus, gratuity and employer parts", () => {
  it("pays 8.33% of wages up to ₹7,000 monthly to eligible people", () => {
    const rules = only("bonus");
    rules.bonus.mode = "MONTHLY";
    const r = pay(12000, 4000, 4000, rules);
    expect(line(r, "BONUS")).toBe(583);
    expect(r.gross).toBe(20583);
  });
  it("shows gratuity and employer parts as cost to company, not pay", () => {
    const r = pay(30000, 12000, 18000, only("gratuity"), {}, 0, { 5: 500 });
    expect(line(r, "GRATUITY")).toBe(1443);
    expect(line(r, "INSURANCE")).toBe(500);
    expect(r.gross).toBe(60000);
    expect(r.employer).toBe(1943);
    expect(r.ctc).toBe(61943);
  });
  it("loss of pay reduces the PF wages", () => {
    const r = pay(10000, 4000, 6000, only("pf"), {}, 3);
    expect(r.statutory?.wages).toBe(9000);
    expect(line(r, "PF")).toBe(1080);
  });
});

describe("typical month (salary form summary)", () => {
  it("spreads half-yearly professional tax and a full year's income tax", () => {
    const statutory = typicalMonth(DEFAULT_STATUTORY, DEFAULT_PERSON, "TN", 2026);
    const r = calculatePay({
      components: COMPONENTS,
      amounts: { 1: 62500, 2: 25000, 3: 37500 },
      attendance: { calendarDays: 30, employedDays: 30, lopDays: 0, overtimeHours: 0 },
      settings: { dayBasis: "CALENDAR", hoursPerDay: 8, overtimeMultiplier: 0, roundNet: true },
      statutory,
    });
    expect(r.lines.find((l) => l.code === "PT")?.amount).toBe(208);
    expect(r.lines.find((l) => l.code === "TDS")?.amount).toBe(8125);
    expect(r.lines.find((l) => l.code === "PF")?.amount).toBe(1800);
  });
});

describe("parts the government rules replace", () => {
  it("covers company-paid shares and bonus too, so nothing is counted twice", () => {
    const r = structuredClone(DEFAULT_STATUTORY);
    r.bonus.enabled = true;
    r.bonus.mode = "MONTHLY";
    r.gratuity.enabled = true;
    const s = replacedCodes(r);
    for (const c of ["PF", "PF_ER", "EPF_ER", "EPS", "ESI", "ESI_ER", "LWF_ER", "GRATUITY", "BONUS"]) expect(s.has(c)).toBe(true);
  });
});
