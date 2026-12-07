import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { bankWorkbook, registerWorkbook } from "@/lib/payroll/exports";
import { payslipItems, registrationFacts, statutoryFacts, taxSummary, taxWorking } from "@/lib/payroll/payslip-parts";
import { payslipPdf } from "@/lib/payroll/payslip-pdf";
import type { TaxSheet } from "@/lib/payroll/statutory";
import type { PayslipView } from "@/lib/payroll/types";
import type { ExportHeader } from "@/lib/reports/xlsx";

const header: ExportHeader = { company: "Acme Pvt Ltd", title: "Payroll register", period: "01 Nov 2026 – 30 Nov 2026", generatedAt: "05 Dec 2026, 10:00 AM IST", address: "1 Main Road, Coimbatore" };

const slip = (id: number, name: string, net: number): PayslipView => ({
  id,
  runId: 1,
  month: "2026-11",
  status: "LOCKED",
  source: "CALCULATED",
  employeeId: id,
  monthDays: 30,
  employedDays: 30,
  payableDays: 29,
  lopDays: 1,
  overtimeHours: 0,
  gross: 15466.67,
  deductions: 1388,
  net,
  employer: 0,
  ctc: 15466.67,
  lines: [
    { componentId: 1, code: "BASIC", name: "Basic", kind: "EARNING", full: 10000, amount: 9666.67 },
    { componentId: 2, code: "HRA", name: "House rent allowance", kind: "EARNING", full: 6000, amount: 5800 },
    { componentId: 11, code: "PF", name: "Provident fund", kind: "DEDUCTION", full: 1200, amount: 1160 },
    { componentId: 13, code: "PT", name: "Professional tax", kind: "DEDUCTION", full: 208, amount: 208 },
  ],
  adjustments: [{ kind: "DEDUCTION", label: "Advance recovery", amount: 20, note: "Last instalment" }],
  details: { name, code: `EMP00${id}`, designation: "Engineer", department: "Operations", joiningDate: "2024-04-01", pan: "ABCDE1234F", uan: null, esiNumber: null, bankName: "SBI", accountNumber: "123456789012", ifsc: "SBIN0001234" },
});

describe("payroll files", () => {
  it("renders payslips as a PDF, one page each", async () => {
    const pdf = await payslipPdf(header, [slip(1, "Hariesh S", 14079), slip(2, "Priya R", 14079)], null);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length).toBe(2);
  });

  it("renders a payslip with company contributions, government numbers and income tax", async () => {
    const pdf = await payslipPdf(header, [withStatutory()], { pfCode: "TNMAS0012345000", esiCode: "51000123450000999", pan: "AAACA1234A", tan: "CHEA12345B", ptNumber: "" });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length).toBe(1);
  });

  it("splits a payslip into pay, deductions and what the company pays", () => {
    const p = withStatutory();
    const { earnings, deductions, employer } = payslipItems(p);
    expect(earnings.map((e) => e.name)).toEqual(["Basic", "House rent allowance"]);
    expect(earnings[0]).toMatchObject({ full: 10000, amount: 9666.67 });
    expect(deductions.map((e) => e.name)).toEqual(["Provident fund", "Professional tax", "Income tax (TDS)", "Advance recovery"]);
    expect(deductions.at(-1)).toMatchObject({ full: null, note: "Last instalment" });
    expect(employer.map((e) => e.name)).toEqual(["Pension (EPS)", "Employer PF"]);
  });

  it("lists only the government numbers that exist", () => {
    expect(statutoryFacts(slip(1, "A", 1)).map((f) => f.label)).toEqual(["PAN"]);
    expect(statutoryFacts(withStatutory())).toEqual([
      { label: "UAN (PF)", value: "100200300400" },
      { label: "PAN", value: "ABCDE1234F" },
      { label: "PF wages", value: 9666.67 },
    ]);
    expect(registrationFacts(null)).toEqual([]);
    expect(registrationFacts({ pfCode: "TN1", esiCode: "", pan: "", tan: "T1", ptNumber: "P" }).map((f) => f.label)).toEqual(["PF code", "TAN"]);
  });

  it("summarises income tax, and shows no working for a fixed TDS", () => {
    expect(taxSummary(tax).map((f) => f.label)).toEqual(["Regime", "Taxable income for the year (projected)", "Tax for the year", "Paid so far this year", "This month"]);
    const working = taxWorking(tax).map((f) => f.label);
    expect(working).toContain("Less HRA exemption");
    expect(working).not.toContain("Plus surcharge");
    const fixed = { ...tax, fixed: true, thisMonth: 2000 };
    expect(taxSummary(fixed)).toEqual([{ label: "Regime", value: "Old regime" }, { label: "This month (fixed by HR)", value: 2000 }]);
    expect(taxWorking(fixed)).toEqual([]);
  });

  it("builds the register with a column per part and the statutory sheet", async () => {
    const wb = registerWorkbook(header, [slip(1, "Hariesh S", 14079)]);
    const round = new ExcelJS.Workbook();
    await round.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(round.worksheets.map((w) => w.name)).toEqual(["Payroll register", "PF ESI PT TDS"]);
    const values = round.worksheets[0]!.getSheetValues().flat().filter((v) => typeof v === "string") as string[];
    expect(values).toEqual(expect.arrayContaining(["Basic", "Provident fund (deduction)", "Net pay", "Total"]));
  });

  it("flags missing bank details in the transfer list", async () => {
    const wb = bankWorkbook(header, [
      { name: "Hariesh S", code: "EMP001", bankName: "SBI", accountNumber: "123456789012", ifsc: "SBIN0001234", net: 14079 },
      { name: "Priya R", code: "EMP002", bankName: null, accountNumber: null, ifsc: null, net: 12000 },
    ]);
    const values = wb.worksheets[0]!.getSheetValues().flat();
    expect(values).toContain("Missing bank details");
  });
});

const tax: TaxSheet = {
  regime: "OLD",
  fixed: false,
  salary: 900000,
  previousEmployer: 0,
  otherIncome: 0,
  standardDeduction: 50000,
  hraExemption: 60000,
  professionalTax: 2500,
  deductions: 150000,
  taxableIncome: 637500,
  tax: 40000,
  rebate: 0,
  surcharge: 0,
  cess: 1600,
  annualTax: 41600,
  paidSoFar: 24000,
  monthsLeft: 5,
  thisMonth: 3520,
};

function withStatutory() {
  const base = slip(3, "Kavya M", 12000);
  return {
    ...base,
    employer: 1800,
    ctc: base.gross + 1800,
    lines: [
      ...base.lines,
      { componentId: null, code: "TDS", name: "Income tax (TDS)", kind: "DEDUCTION" as const, full: 3520, amount: 3520 },
      { componentId: null, code: "EPS", name: "Pension (EPS)", kind: "EMPLOYER" as const, full: 1250, amount: 1250 },
      { componentId: null, code: "EPF_ER", name: "Employer PF", kind: "EMPLOYER" as const, full: 550, amount: 550 },
    ],
    details: {
      ...base.details,
      uan: "100200300400",
      statutory: { state: "TN", wages: 9666.67, pfWage: 9666.67, epsWage: 9666.67, edliWage: 9666.67, esiWage: 0, esiCovered: false, ptGross: 15466.67, taxableGross: 15466.67, pfEmployee: 1160, pt: 208, tax },
    },
  };
}
