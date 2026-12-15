import { describe, expect, it } from "vitest";
import { amountInWords, calculatePay, monthDaysFor, numberInWords, slabAmount, type CalcComponent, type CalcSettings, type PayInput } from "@/lib/payroll/calculate";

const part = (p: Partial<CalcComponent> & Pick<CalcComponent, "id" | "code" | "kind">): CalcComponent => ({
  name: p.code,
  calc: "FIXED",
  percent: null,
  percentOf: null,
  maxAmount: null,
  grossLimit: null,
  slabs: null,
  prorate: true,
  isBasic: false,
  sortOrder: p.id,
  ...p,
});

const BASIC = part({ id: 1, code: "BASIC", kind: "EARNING", isBasic: true });
const HRA = part({ id: 2, code: "HRA", kind: "EARNING" });
const SPECIAL = part({ id: 3, code: "SPECIAL", kind: "EARNING" });
const PF = part({ id: 11, code: "PF", kind: "DEDUCTION", calc: "PERCENT", percent: 12, percentOf: "BASIC", maxAmount: 1800 });
const ESI = part({ id: 12, code: "ESI", kind: "DEDUCTION", calc: "PERCENT", percent: 0.75, percentOf: "GROSS", grossLimit: 21000 });
const PT = part({
  id: 13,
  code: "PT",
  kind: "DEDUCTION",
  calc: "SLAB",
  slabs: [
    { upTo: 3500, amount: 0 },
    { upTo: 10000, amount: 115 },
    { upTo: 12500, amount: 171 },
    { upTo: null, amount: 208 },
  ],
});
const TDS = part({ id: 14, code: "TDS", kind: "DEDUCTION", prorate: false });
const ALL = [BASIC, HRA, SPECIAL, PF, ESI, PT, TDS];

const settings: CalcSettings = { dayBasis: "CALENDAR", hoursPerDay: 8, overtimeMultiplier: 0, roundNet: true };
const fullMonth = { calendarDays: 30, employedDays: 30, lopDays: 0, overtimeHours: 0 };

const run = (over: Partial<PayInput> = {}) =>
  calculatePay({ components: ALL, amounts: { 1: 10000, 2: 4000, 3: 2000 }, attendance: fullMonth, settings, ...over });
const line = (r: ReturnType<typeof calculatePay>, code: string) => r.lines.find((l) => l.code === code);

describe("calculatePay: a full month", () => {
  it("pays every earning in full and works out PF, ESI and PT", () => {
    const r = run();
    expect(r.monthDays).toBe(30);
    expect(r.payableDays).toBe(30);
    expect(r.fullGross).toBe(16000);
    expect(r.gross).toBe(16000);
    expect(line(r, "PF")!.amount).toBe(1200); // 12% of 10,000
    expect(line(r, "ESI")!.amount).toBe(120); // 0.75% of 16,000
    expect(line(r, "PT")!.amount).toBe(208);
    expect(line(r, "TDS")).toBeUndefined(); // nothing set
    expect(r.deductions).toBe(1528);
    expect(r.net).toBe(14472);
  });

  it("caps PF at the most per month", () => {
    const r = run({ amounts: { 1: 25000, 2: 10000 } });
    expect(line(r, "PF")!.amount).toBe(1800);
  });

  it("skips ESI when the full-month gross is above its limit", () => {
    const r = run({ amounts: { 1: 15000, 2: 6000, 3: 1000 } });
    expect(r.fullGross).toBe(22000);
    expect(line(r, "ESI")).toBeUndefined();
  });
});

describe("calculatePay: loss of pay and part months", () => {
  it("reduces prorated parts by the LOP days", () => {
    const r = run({ attendance: { ...fullMonth, lopDays: 3 } });
    expect(r.payableDays).toBe(27);
    expect(line(r, "BASIC")!.amount).toBe(9000);
    expect(line(r, "BASIC")!.full).toBe(10000);
    expect(r.gross).toBe(14400);
    expect(line(r, "PF")!.amount).toBe(1080); // on earned Basic
    expect(line(r, "ESI")!.amount).toBe(108); // on earned gross
    expect(line(r, "PT")!.amount).toBe(208);
  });

  it("counts days not employed (joined mid-month) like LOP", () => {
    const r = run({ attendance: { calendarDays: 31, employedDays: 16, lopDays: 1, overtimeHours: 0 } });
    expect(r.monthDays).toBe(31);
    expect(r.payableDays).toBe(15);
    expect(line(r, "BASIC")!.amount).toBe(4838.71);
  });

  it("uses a fixed 26-day month and never goes below zero days", () => {
    const r = run({ settings: { ...settings, dayBasis: "26" }, attendance: { calendarDays: 31, employedDays: 31, lopDays: 2, overtimeHours: 0 } });
    expect(r.monthDays).toBe(26);
    expect(r.payableDays).toBe(24);
    const none = run({ settings: { ...settings, dayBasis: "26" }, attendance: { calendarDays: 31, employedDays: 2, lopDays: 2, overtimeHours: 0 } });
    expect(none.payableDays).toBe(0);
    expect(none.gross).toBe(0);
    expect(none.notes.join(" ")).toMatch(/No payable days/);
  });

  it("scales days outside employment to the 26-day basis (joiner on the 20th of a 30-day month)", () => {
    const r = run({ settings: { ...settings, dayBasis: "26" }, attendance: { calendarDays: 30, employedDays: 11, lopDays: 0, overtimeHours: 0 } });
    // 19 of 30 calendar days not employed = 16.47 basis days; paid 9.53 of 26 = 11/30 of the month (not 7/26)
    expect(r.payableDays).toBe(9.53);
    expect(r.factor).toBeCloseTo(11 / 30, 3);
  });

  it("keeps non-prorated parts whole", () => {
    const fixedAllowance = part({ id: 4, code: "PHONE", kind: "EARNING", prorate: false });
    const r = run({ components: [...ALL, fixedAllowance], amounts: { 1: 10000, 4: 500, 14: 1000 }, attendance: { ...fullMonth, lopDays: 15 } });
    expect(line(r, "PHONE")!.amount).toBe(500);
    expect(line(r, "TDS")!.amount).toBe(1000);
  });

  it("prorates a FIXED deduction only when asked", () => {
    const loan = part({ id: 15, code: "LOAN", kind: "DEDUCTION", prorate: true });
    const r = run({ components: [...ALL, loan], amounts: { 1: 10000, 15: 3000 }, attendance: { ...fullMonth, lopDays: 15 } });
    expect(line(r, "LOAN")!.amount).toBe(1500);
  });
});

describe("calculatePay: percent earnings, overtime and adjustments", () => {
  it("works out percent of Basic and percent of gross earnings from full amounts", () => {
    const hra = part({ id: 2, code: "HRA", kind: "EARNING", calc: "PERCENT", percent: 40, percentOf: "BASIC" });
    const bonus = part({ id: 5, code: "STAT", kind: "EARNING", calc: "PERCENT", percent: 10, percentOf: "GROSS" });
    const r = run({ components: [BASIC, hra, SPECIAL, bonus], amounts: { 1: 10000, 3: 2000 }, attendance: { ...fullMonth, lopDays: 15 } });
    expect(line(r, "HRA")!.full).toBe(4000);
    expect(line(r, "HRA")!.amount).toBe(2000);
    expect(line(r, "STAT")!.full).toBe(1200); // 10% of the FIXED earnings (12,000)
    expect(r.fullGross).toBe(17200);
  });

  it("pays overtime at the hourly rate × multiplier", () => {
    const r = run({ settings: { ...settings, overtimeMultiplier: 2 }, attendance: { ...fullMonth, overtimeHours: 5 } });
    // 16,000 / 30 / 8 = 66.666… per hour × 2 × 5
    expect(line(r, "OT")!.amount).toBe(666.67);
    // Net rounds to ₹16,667: the 33 paise show as a "Rounding off" line so gross − deductions = net.
    expect(line(r, "ROUND")!.amount).toBe(0.33);
    expect(r.gross).toBe(16667);
    expect(r.gross - r.deductions).toBe(r.net);
    expect(r.fullGross).toBe(16000);
  });

  it("works a company-paid percent of gross on every earning, percent parts included", () => {
    const r = run({
      components: [
        BASIC,
        part({ id: 2, code: "HRA", kind: "EARNING", calc: "PERCENT", percent: 40, percentOf: "BASIC" }),
        part({ id: 30, code: "INS", kind: "EMPLOYER", calc: "PERCENT", percent: 10, percentOf: "GROSS", prorate: false }),
      ],
      amounts: { 1: 10000 },
    });
    expect(r.fullGross).toBe(14000);
    expect(line(r, "INS")!.amount).toBe(1400);
  });

  it("adds no overtime when the multiplier is 0", () => {
    expect(line(run({ attendance: { ...fullMonth, overtimeHours: 5 } }), "OT")).toBeUndefined();
  });

  it("adds HR adjustments to gross and deductions", () => {
    const r = run({
      adjustments: [
        { kind: "EARNING", label: "Bonus", amount: 2000 },
        { kind: "DEDUCTION", label: "Advance recovery", amount: 1000 },
      ],
    });
    expect(r.gross).toBe(18000);
    expect(line(r, "ESI")).toBeDefined(); // the limit looks at the full-month salary, not the bonus
    expect(line(r, "ESI")!.amount).toBe(135);
    expect(r.deductions).toBe(1200 + 135 + 208 + 1000);
  });

  it("never lets net go below zero and says so", () => {
    const r = run({ adjustments: [{ kind: "DEDUCTION", label: "Advance recovery", amount: 50000 }] });
    expect(r.net).toBe(0);
    expect(r.notes[0]).toMatch(/net pay is ₹0/);
  });

  it("rounds net to the rupee only when asked", () => {
    const a = run({ attendance: { calendarDays: 31, employedDays: 31, lopDays: 1, overtimeHours: 0 } });
    expect(Number.isInteger(a.net)).toBe(true);
    const b = run({ settings: { ...settings, roundNet: false }, attendance: { calendarDays: 31, employedDays: 31, lopDays: 1, overtimeHours: 0 } });
    expect(b.net).toBeCloseTo(b.gross - b.deductions, 2);
  });
});

describe("helpers", () => {
  it("monthDaysFor", () => {
    expect(monthDaysFor("CALENDAR", 28)).toBe(28);
    expect(monthDaysFor("30", 31)).toBe(30);
    expect(monthDaysFor("26", 31)).toBe(26);
  });

  it("slabAmount picks the first slab the gross fits", () => {
    const slabs = [
      { upTo: null, amount: 208 },
      { upTo: 3500, amount: 0 },
      { upTo: 10000, amount: 115 },
    ];
    expect(slabAmount(slabs, 3000)).toBe(0);
    expect(slabAmount(slabs, 3500)).toBe(0);
    expect(slabAmount(slabs, 9000)).toBe(115);
    expect(slabAmount(slabs, 50000)).toBe(208);
    expect(slabAmount(null, 50000)).toBe(0);
  });
});

describe("amountInWords", () => {
  it("uses the Indian system", () => {
    expect(numberInWords(0)).toBe("zero");
    expect(numberInWords(15)).toBe("fifteen");
    expect(numberInWords(105)).toBe("one hundred five");
    expect(numberInWords(1000)).toBe("one thousand");
    expect(numberInWords(125000)).toBe("one lakh twenty five thousand");
    expect(numberInWords(9999999)).toBe("ninety nine lakh ninety nine thousand nine hundred ninety nine");
    expect(numberInWords(12_34_56_789)).toBe("twelve crore thirty four lakh fifty six thousand seven hundred eighty nine");
  });

  it("writes rupees and paise", () => {
    expect(amountInWords(14472)).toBe("Rupees fourteen thousand four hundred seventy two only");
    expect(amountInWords(100.5)).toBe("Rupees one hundred and fifty paise only");
    expect(amountInWords(0)).toBe("Rupees zero only");
  });
});
