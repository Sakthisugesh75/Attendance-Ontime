import ExcelJS from "exceljs";
import { styleTable, writeLetterhead, writeSignOff, XL, type ExportHeader } from "@/lib/reports/xlsx";
import type { PayslipView } from "./types";

const MONEY = XL.MONEY;

export type Col = { label: string; kind: "text" | "num" | "money"; width?: number };

/** A sheet with the letterhead, a header row, the rows and a bold totals row. */
export function table(wb: ExcelJS.Workbook, name: string, h: ExportHeader, cols: Col[], rows: (string | number | null)[][], totals: (string | number | null)[] | null, empty?: string) {
  const ws = wb.addWorksheet(name.slice(0, 31), { pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const H = writeLetterhead(wb, ws, h, cols.length);
  ws.views = [{ state: "frozen", ySplit: H, xSplit: 2 }];
  const head = ws.getRow(H);
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.label;
    cell.alignment = { horizontal: c.kind === "text" ? "left" : "right" };
  });
  const write = (r: number, values: (string | number | null)[]) => {
    const row = ws.getRow(r);
    cols.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.value = values[i] ?? null;
      if (c.kind === "money") cell.numFmt = MONEY;
      if (c.kind === "num") cell.numFmt = "General";
      if (c.kind !== "text") cell.alignment = { horizontal: "right" };
    });
    return row;
  };
  rows.forEach((r, i) => write(H + 1 + i, r));
  let end = H + rows.length;
  if (!rows.length) {
    // Say so, instead of a header over nothing.
    ws.mergeCells(H + 1, 1, H + 1, Math.max(1, cols.length));
    const cell = ws.getCell(H + 1, 1);
    cell.value = empty ?? "No one has anything under this for the month.";
    cell.font = { italic: true, color: { argb: XL.MUTED } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    end = H + 1;
  }
  if (totals && rows.length) {
    write(H + 1 + rows.length, totals);
    end++;
  }
  styleTable(ws, h, { head: H, last: end, width: cols.length, totals: !!totals && rows.length > 0 });
  if (!rows.length) {
    ws.getRow(H + 1).height = 36;
    ws.getCell(H + 1, 1).font = { name: "Calibri", size: 10, italic: true, color: { argb: XL.MUTED } };
  }
  writeSignOff(ws, h, end + 1, cols.length);
  if (rows.length) ws.autoFilter = { from: { row: H, column: 1 }, to: { row: H, column: cols.length } };
  cols.forEach((c, i) => {
    const longest = Math.max(Math.min(c.label.length, 14), ...rows.slice(0, 500).map((r) => String(r[i] ?? "").length + (c.kind === "money" ? 4 : 0)));
    ws.getColumn(i + 1).width = c.width ?? Math.min(36, Math.max(10, longest + 3));
  });
  return ws;
}

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const total = (xs: number[]) => r2(xs.reduce((s, x) => s + x, 0));

/** Salary parts seen on the payslips, earnings, deductions then employer parts, in first-seen order. */
function partsOf(slips: PayslipView[]) {
  const seen = new Map<string, { key: string; name: string; kind: "EARNING" | "DEDUCTION" | "EMPLOYER"; code: string }>();
  for (const k of ["EARNING", "DEDUCTION", "EMPLOYER"] as const) {
    for (const p of slips) for (const l of p.lines) if (l.kind === k) {
      const key = l.componentId !== null ? `c${l.componentId}` : `x${l.code || l.name}`;
      if (!seen.has(key)) seen.set(key, { key, name: l.name, kind: k, code: l.code });
    }
  }
  return [...seen.values()];
}
const lineKey = (l: PayslipView["lines"][number]) => (l.componentId !== null ? `c${l.componentId}` : `x${l.code || l.name}`);

/**
 * Payroll register: one row per person, a column per salary part, totals; second sheet: statutory totals.
 * Employer parts (employer PF, ESI, provisions) are paid by the company on top of the salary: they
 * come after net pay, with cost to company (gross + employer parts), never among the deductions.
 */
export function registerWorkbook(h: ExportHeader, slips: PayslipView[]): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = h.company;
  wb.created = new Date();
  const all = partsOf(slips);
  const parts = all.filter((p) => p.kind !== "EMPLOYER");
  const employerParts = all.filter((p) => p.kind === "EMPLOYER");
  const cols: Col[] = [
    { label: "Code", kind: "text" },
    { label: "Name", kind: "text" },
    { label: "Department", kind: "text" },
    { label: "Designation", kind: "text" },
    { label: "Month days", kind: "num", width: 8 },
    { label: "Payable days", kind: "num", width: 9 },
    { label: "LOP days", kind: "num", width: 8 },
    { label: "Overtime hours", kind: "num", width: 9 },
    ...parts.map((p) => ({ label: p.kind === "DEDUCTION" ? `${p.name} (deduction)` : p.name, kind: "money" as const })),
    { label: "Other earnings", kind: "money" },
    { label: "Other deductions", kind: "money" },
    { label: "Gross", kind: "money" },
    { label: "Deductions", kind: "money" },
    { label: "Net pay", kind: "money" },
    ...employerParts.map((p) => ({ label: `${p.name} (employer)`, kind: "money" as const })),
    ...(employerParts.length ? [{ label: "Employer contributions", kind: "money" as const }] : []),
    { label: "Cost to company", kind: "money" },
  ];
  const adj = (p: PayslipView, k: "EARNING" | "DEDUCTION") => total(p.adjustments.filter((a) => a.kind === k).map((a) => a.amount));
  const rows = slips.map((p) => {
    const amounts = new Map<string, number>();
    for (const l of p.lines) amounts.set(lineKey(l), (amounts.get(lineKey(l)) ?? 0) + l.amount);
    return [
      p.details.code,
      p.details.name,
      p.details.department,
      p.details.designation,
      p.monthDays,
      p.payableDays,
      p.lopDays,
      p.overtimeHours,
      ...parts.map((x) => amounts.get(x.key) ?? null),
      adj(p, "EARNING") || null,
      adj(p, "DEDUCTION") || null,
      p.gross,
      p.deductions,
      p.net,
      ...employerParts.map((x) => amounts.get(x.key) ?? null),
      ...(employerParts.length ? [p.employer] : []),
      p.ctc,
    ];
  });
  const totals = cols.map((c, i) => (i === 0 ? "Total" : i === 1 ? `${slips.length} people` : c.kind === "money" ? total(rows.map((r) => Number(r[i] ?? 0))) : null));
  table(wb, "Payroll register", h, cols, rows, totals);

  // Statutory totals (by the usual codes; anything named like them counts).
  const STAT = [
    { label: "Provident fund (PF)", re: /^(PF|EPF|VPF)$/i },
    { label: "ESI", re: /^ESIC?$/i },
    { label: "Professional tax (PT)", re: /^(PT|PTAX)$/i },
    { label: "Labour welfare fund (LWF)", re: /^LWF$/i },
    { label: "Income tax (TDS)", re: /^(TDS|IT)$/i },
  ];
  const stat = STAT.map((s) => {
    const lines = slips.flatMap((p) => p.lines.filter((l) => l.kind === "DEDUCTION" && s.re.test(l.code)));
    return [s.label, lines.length, total(lines.map((l) => l.amount))];
  });
  table(wb, "PF ESI PT TDS", { ...h, title: `${h.title}: statutory deductions` }, [{ label: "Deduction", kind: "text", width: 26 }, { label: "People", kind: "num", width: 10 }, { label: "Total", kind: "money", width: 18 }], stat, [
    "Total",
    null,
    total(stat.map((r) => Number(r[2]))),
  ]);
  return wb;
}

export interface BankRow {
  name: string;
  code: string;
  bankName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  net: number;
}

/** Bank transfer list: who gets how much where; rows missing an account or IFSC are flagged. */
export function bankWorkbook(h: ExportHeader, list: BankRow[]): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = h.company;
  wb.created = new Date();
  const cols: Col[] = [
    { label: "Name", kind: "text" },
    { label: "Code", kind: "text" },
    { label: "Bank", kind: "text" },
    { label: "Account number", kind: "text", width: 22 },
    { label: "IFSC", kind: "text", width: 14 },
    { label: "Net pay", kind: "money" },
    { label: "Check", kind: "text", width: 26 },
  ];
  const rows = list.filter((r) => r.net > 0).map((r) => [r.name, r.code, r.bankName, r.accountNumber, r.ifsc, r.net, !r.accountNumber || !r.ifsc ? "Missing bank details" : null]);
  const ws = table(wb, "Bank transfer", h, cols, rows, ["Total", `${rows.length} people`, null, null, null, total(rows.map((r) => Number(r[5]))), null]);
  // Keep account numbers as text so Excel doesn't turn them into 1.23E+13.
  ws.getColumn(4).numFmt = "@";
  return wb;
}
