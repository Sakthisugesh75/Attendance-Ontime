import { describe, expect, it } from "vitest";
import { buildImportRows, codeFromHeader, detectHeaderRow, duplicateRows, guessColumns, matchEmployee, parseAmount, type Cell, type ImportComponent } from "@/lib/payroll/import-map";

const components: ImportComponent[] = [
  { id: 1, code: "BASIC", name: "Basic", kind: "EARNING", isBasic: true },
  { id: 2, code: "HRA", name: "House rent allowance", kind: "EARNING", isBasic: false },
  { id: 11, code: "PF", name: "Provident fund", kind: "DEDUCTION", isBasic: false },
  { id: 13, code: "PT", name: "Professional tax", kind: "DEDUCTION", isBasic: false },
];
const employees = [
  { id: 7, code: "EMP007", fullName: "Hariesh S" },
  { id: 8, code: "EMP008", fullName: "Lakshmi Narayanan" },
  { id: 9, code: "EMP009", fullName: "Priya R" },
  { id: 10, code: "EMP010", fullName: "Priya R" },
];

const sheet: Cell[][] = [
  ["Acme Pvt Ltd", null, null],
  ["Salary for October 2026", null, null],
  ["S.No", "Emp Code", "Employee Name", "Paid days", "LOP", "Basic", "HRA", "Conveyance", "Gross", "PF", "Professional Tax", "Total deductions", "Net Pay"],
  [1, "EMP007", "Hariesh.S", 30, 0, 10000, 4000, 1600, 15600, 1200, 208, 1408, 14192],
  [2, null, "lakshmi narayanan", 28, 2, "9,333.33", "3,733.33", null, 13066.66, 1120, 208, 1328, 11800],
  [null, null, null, null, null, null, null, null, null, null, null, null, null],
  [null, null, "Total", null, null, 19333.33, 7733.33, 1600, 28666.66, 2320, 416, 2736, 25992],
];

describe("detectHeaderRow", () => {
  it("finds the header under a title block", () => {
    expect(detectHeaderRow(sheet)).toBe(3);
  });
});

describe("guessColumns", () => {
  it("maps known headers and existing parts, leaves the rest to HR", () => {
    const cols = guessColumns(sheet[2]!, components);
    expect(cols.map((c) => c.role)).toEqual(["ignore", "code", "name", "payable", "lop", "component", "component", "ignore", "gross", "component", "component", "ignore", "net"]);
    expect(cols[5]!.componentId).toBe(1);
    expect(cols[6]!.componentId).toBe(2);
    expect(cols[9]!.componentId).toBe(11);
    expect(cols[10]!.componentId).toBe(13);
  });
});

describe("parseAmount", () => {
  it("reads Indian-formatted amounts", () => {
    expect(parseAmount(1200)).toBe(1200);
    expect(parseAmount("₹1,25,000.50")).toBe(125000.5);
    expect(parseAmount("Rs. 2,000")).toBe(2000);
    expect(parseAmount("(500)")).toBe(-500);
    expect(parseAmount("-")).toBeNull();
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("n/a")).toBeNull();
    expect(parseAmount(null)).toBeNull();
  });
});

describe("matchEmployee", () => {
  it("matches by code, then by name", () => {
    expect(matchEmployee("emp007", null, employees)?.employee.id).toBe(7);
    expect(matchEmployee("7", null, employees)?.employee.id).toBe(7);
    expect(matchEmployee(null, "Hariesh.S", employees)).toMatchObject({ employee: { id: 7 }, by: "name" });
    expect(matchEmployee("X1", "Lakshmi Narayan", employees)?.employee.id).toBe(8);
  });

  it("refuses unclear names", () => {
    expect(matchEmployee(null, "Priya R", employees)).toBeNull(); // two people
    expect(matchEmployee(null, "Someone Else", employees)).toBeNull();
  });
});

describe("buildImportRows", () => {
  const cols = guessColumns(sheet[2]!, components);
  cols[7] = { role: "newEarning", componentId: null };

  it("builds lines, skips blank and total rows, and checks the sums", () => {
    const rows = buildImportRows(sheet, 3, sheet[2]!, cols, components, employees);
    expect(rows).toHaveLength(2);
    const [a, b] = rows;
    expect(a).toMatchObject({ rowNumber: 4, employeeId: 7, matchedBy: "code", payableDays: 30, lopDays: 0, gross: 15600, deductions: 1408, net: 14192, warnings: [] });
    expect(a!.lines.map((l) => [l.name, l.kind, l.amount])).toEqual([
      ["Basic", "EARNING", 10000],
      ["House rent allowance", "EARNING", 4000],
      ["Conveyance", "EARNING", 1600],
      ["Provident fund", "DEDUCTION", 1200],
      ["Professional tax", "DEDUCTION", 208],
    ]);
    expect(b).toMatchObject({ employeeId: 8, matchedBy: "name", lopDays: 2 });
    expect(b!.warnings.join(" ")).toMatch(/Net 11800 isn't gross minus deductions/);
  });

  it("uses HR's pick for a row and flags the same person twice", () => {
    const rows = buildImportRows(sheet, 3, sheet[2]!, cols, components, employees, { "5": 7 });
    expect(rows[1]).toMatchObject({ employeeId: 7, matchedBy: "pick" });
    expect([...duplicateRows(rows)]).toEqual([5]);
  });

  it("warns when gross isn't the sum of the earnings", () => {
    const bad = sheet.map((r) => [...r]);
    bad[3]![8] = 16000;
    const rows = buildImportRows(bad, 3, bad[2]!, cols, components, employees);
    expect(rows[0]!.warnings[0]).toMatch(/isn't the sum of the earnings/);
  });
});

describe("codeFromHeader", () => {
  it("makes unique codes", () => {
    const taken = new Set(["BASIC"]);
    expect(codeFromHeader("Basic", taken)).toBe("BASIC2");
    expect(codeFromHeader("Conveyance allowance", taken)).toBe("CONVEYANCEALLOWA");
    expect(codeFromHeader("***", taken)).toBe("PART");
  });
});
