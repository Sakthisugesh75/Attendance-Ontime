import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { registerWorkbook } from "@/lib/payroll/exports";
import type { StatFacts } from "@/lib/payroll/statutory";
import { challanTotals, ecrName, ecrText, esiRows, esiWorkbook, ncpDays, statutoryWorkbook } from "@/lib/payroll/statutory-exports";
import type { PayslipView } from "@/lib/payroll/types";
import type { ExportHeader } from "@/lib/reports/xlsx";

const header: ExportHeader = { company: "Acme Pvt Ltd", title: "Government payments", period: "01 Nov 2026 – 30 Nov 2026", generatedAt: "05 Dec 2026, 10:00 AM IST" };

type Line = PayslipView["lines"][number];
const line = (code: string, kind: Line["kind"], amount: number): Line => ({ componentId: null, code, name: code, kind, full: amount, amount });

const facts = (over: Partial<StatFacts> = {}): StatFacts => ({
  state: "TN",
  wages: 15466.67,
  pfWage: 15000,
  epsWage: 15000,
  edliWage: 15000,
  esiWage: 15466.67,
  esiCovered: true,
  ptGross: 15466.67,
  taxableGross: 15466.67,
  pfEmployee: 1800,
  pt: 208,
  tax: null,
  ...over,
});

const slip = (id: number, name: string, over: Partial<PayslipView> = {}, d: Partial<PayslipView["details"]> = {}): PayslipView => ({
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
  deductions: 2324,
  net: 13142.67,
  employer: 2427,
  ctc: 17893.67,
  lines: [
    line("BASIC", "EARNING", 15466.67),
    line("PF", "DEDUCTION", 1800),
    line("VPF", "DEDUCTION", 150),
    line("ESI", "DEDUCTION", 117),
    line("PT", "DEDUCTION", 208),
    line("LWF", "DEDUCTION", 20),
    line("TDS", "DEDUCTION", 29),
    line("EPS", "EMPLOYER", 1250),
    line("EPF_ER", "EMPLOYER", 550),
    line("EDLI", "EMPLOYER", 75),
    line("PF_ADMIN", "EMPLOYER", 75),
    line("ESI_ER", "EMPLOYER", 503),
    line("LWF_ER", "EMPLOYER", 40),
  ],
  adjustments: [],
  details: { name, code: `EMP00${id}`, designation: "Engineer", department: "Operations", joiningDate: "2024-04-01", pan: "ABCDE1234F", uan: "100200300400", esiNumber: "3100123456", bankName: null, accountNumber: null, ifsc: null, statutory: facts(), ...d },
  ...over,
});

describe("PF ECR", () => {
  it("writes one #~# line per member in the EPFO order, whole rupees", () => {
    const { text, skipped } = ecrText([slip(1, "Hariesh S.")]);
    expect(skipped).toEqual([]);
    // UAN, name, gross, EPF, EPS, EDLI wages, EPF (PF + VPF), EPS, EPF-EPS diff, NCP days, refund
    expect(text).toBe("100200300400#~#HARIESH S.#~#15467#~#15000#~#15000#~#15000#~#1950#~#1250#~#550#~#1#~#0");
  });

  it("joins lines with CRLF and counts days not employed as NCP days", () => {
    const joiner = slip(2, "Priya R", { employedDays: 20, lopDays: 0.5, payableDays: 19.5 }, { uan: "100200300401" });
    const lines = ecrText([slip(1, "Hariesh S"), joiner]).text.split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]!.split("#~#")[9]).toBe("11");
    expect(ncpDays({ lopDays: 0, monthDays: 31, employedDays: 31 })).toBe(0);
    // On a 26-day pay basis NCP days still come from the calendar month
    expect(ncpDays({ month: "2026-12", lopDays: 0, monthDays: 26, employedDays: 31 })).toBe(0);
    expect(ncpDays({ month: "2026-12", lopDays: 1, monthDays: 26, employedDays: 12 })).toBe(20);
  });

  it("leaves out people without a valid UAN and lists them", () => {
    const { text, skipped, rows } = ecrText([slip(1, "Hariesh S"), slip(2, "Priya R", {}, { uan: null }), slip(3, "Arun K", {}, { uan: "12345" })]);
    expect(rows.map((r) => r.employeeId)).toEqual([1]);
    expect(text.split("\r\n")).toHaveLength(1);
    expect(skipped).toEqual([
      { name: "Priya R", reason: "No UAN on the payslip" },
      { name: "Arun K", reason: expect.stringContaining("12 digits") },
    ]);
  });

  it("cleans names to capitals, letters, spaces and dots", () => {
    expect(ecrName("  d'Souza-Mary  J. ")).toBe("D SOUZA MARY J.");
  });

  it("works back PF wages for imported payslips without the rules' facts", () => {
    const imported = slip(1, "Old Timer", { source: "IMPORTED", lines: [line("BASIC", "EARNING", 20000), line("PF", "DEDUCTION", 1800)], gross: 20000 }, { statutory: null });
    const r = ecrText([imported]).rows[0]!;
    expect([r.epfWage, r.epsWage, r.edliWage, r.epf, r.eps, r.diff]).toEqual([15000, 15000, 15000, 1800, 1250, 550]);
    expect(r.note).toMatch(/worked out/);
  });
});

describe("ESI", () => {
  it("lists covered people with days, wages, reason code and last working day", () => {
    const rows = esiRows(
      [slip(1, "Hariesh S"), slip(2, "Priya R", {}, { esiNumber: null }), slip(3, "No ESI", { lines: [line("BASIC", "EARNING", 30000)] })],
      "2026-11",
      { 1: "2026-11-20", 2: "2026-10-31" },
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ ipNumber: "3100123456", days: 29, wages: 15466.67, reason: 2, lastDay: "20/11/2026", employee: 117, employer: 503 });
    expect(rows[1]).toMatchObject({ ipNumber: null, reason: 0, lastDay: null });
    expect(rows[1]!.note).toMatch(/IP number/);
  });

  it("builds the ESIC upload sheet without people missing an IP number", async () => {
    const wb = esiWorkbook(header, [slip(1, "Hariesh S."), slip(2, "Priya R", {}, { esiNumber: null })], "2026-11");
    const round = new ExcelJS.Workbook();
    await round.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(round.worksheets.map((w) => w.name)).toEqual(["ESI upload", "ESI totals"]);
    const up = round.worksheets[0]!;
    expect(up.rowCount).toBe(2);
    expect(up.getRow(1).getCell(1).value).toBe("IP Number (10 Digits)");
    expect(up.getRow(2).values).toEqual([undefined, "3100123456", "Hariesh S", 29, 15466.67, 0, ""]);
  });
});

describe("challan totals", () => {
  it("adds up PF accounts, ESI, PT by state, LWF and TDS", () => {
    const t = challanTotals([slip(1, "Hariesh S"), slip(2, "Priya R", {}, { statutory: facts({ state: "KA" }) })]);
    expect(t.pf).toEqual({ people: 2, employee: 3900, employerEpf: 1100, ac1: 5000, ac2: 150, ac10: 2500, ac21: 150, total: 7800 });
    expect(t.esi).toEqual({ people: 2, employee: 234, employer: 1006, total: 1240 });
    expect(t.pt).toEqual([
      { state: "KA", name: "Karnataka", people: 1, amount: 208 },
      { state: "TN", name: "Tamil Nadu", people: 1, amount: 208 },
    ]);
    expect(t.lwf).toEqual({ people: 2, employee: 40, employer: 80, total: 120 });
    expect(t.tds).toEqual({ people: 2, amount: 58 });
  });

  it("puts the challan summary first in the statutory workbook", async () => {
    const wb = statutoryWorkbook(header, [slip(1, "Hariesh S")], { month: "2026-11", regs: { pfCode: "TNMAS0012345000", esiCode: "", pan: "", tan: "", ptNumber: "" } });
    const round = new ExcelJS.Workbook();
    await round.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(round.worksheets.map((w) => w.name)).toEqual(["Challan summary", "PF", "ESI totals", "Professional tax", "LWF", "TDS"]);
    const values = round.worksheets[0]!.getSheetValues().flat();
    expect(values).toContain("TNMAS0012345000");
    expect(values).toContain("PF A/c 10 (pension, EPS)");
  });
});

describe("payroll register", () => {
  it("shows employer parts after net pay with cost to company, not as deductions", async () => {
    const wb = registerWorkbook(header, [slip(1, "Hariesh S")]);
    const round = new ExcelJS.Workbook();
    await round.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    const ws = round.worksheets[0]!;
    const headRow = ws.getRows(1, ws.rowCount)!.find((r) => r.values && (r.values as unknown[]).includes("Net pay"))!;
    const labels = (headRow.values as unknown[]).filter((v) => typeof v === "string") as string[];
    const net = labels.indexOf("Net pay");
    expect(labels.slice(net + 1)).toEqual(expect.arrayContaining(["EPS (employer)", "ESI_ER (employer)", "Employer contributions", "Cost to company"]));
    expect(labels.slice(0, net).some((l) => /employer|EPS|ESI_ER/.test(l))).toBe(false);
    expect(labels.at(-1)).toBe("Cost to company");
  });
});
