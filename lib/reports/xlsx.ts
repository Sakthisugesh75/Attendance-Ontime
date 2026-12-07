import ExcelJS from "exceljs";
import { formatValue, isNumeric } from "./definitions";
import { toHours } from "./aggregate";
import type { ReportColumn, ReportRow, ReportValue } from "./types";

export interface ExportHeader {
  company: string;
  title: string;
  /** "01 Oct 2026 – 31 Oct 2026" */
  period: string;
  /** "04 Nov 2026, 10:15 AM IST" */
  generatedAt: string;
  /** Letterhead (Settings → Export format); all optional */
  address?: string | null;
  logo?: { data: Buffer; format: "png" | "jpeg" } | null;
  headerNote?: string | null;
  footerNote?: string | null;
  signatures?: string[];
  orientation?: "landscape" | "portrait";
}

// ── House style for every Excel export ───────────────────────────────────────────
// The same ruled, print-ready look as the payslip PDF: a letterhead, a shaded title band, a grid
// with an ink-ruled header, a shaded totals row with a double rule, and a page footer.

export const XL = {
  INK: "FF17171A",
  MUTED: "FF6B685F",
  LINE: "FFC9C4B6",
  SUNKEN: "FFF3F0E8",
  MONEY: '"₹"#,##,##0.00',
} as const;
const FONT = "Calibri";
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const ink = { style: "thin" as const, color: { argb: XL.INK } };
const hair = { style: "thin" as const, color: { argb: XL.LINE } };

/** Merges row r across the table width (when wider than one column). */
function band(ws: ExcelJS.Worksheet, r: number, width: number) {
  if (width > 1) ws.mergeCells(r, 1, r, width);
}

/**
 * Writes the letterhead from row 1 and returns the row number for the table header:
 * company and address, a shaded title band ruled above and below, then the period and when it was
 * made. Each line spans the table's width; the logo sits at the top right.
 */
export function writeLetterhead(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, h: ExportHeader, width: number): number {
  const w = Math.max(1, width);
  let r = 1;
  const line = (text: string, font: Partial<ExcelJS.Font>, height?: number) => {
    band(ws, r, w);
    const cell = ws.getCell(r, 1);
    cell.value = text;
    cell.font = { name: FONT, ...font };
    cell.alignment = { vertical: "middle", horizontal: "left" };
    if (height) ws.getRow(r).height = height;
    return r++;
  };
  line(h.company, { bold: true, size: 15 }, 24);
  if (h.address) line(h.address.replace(/\s*\n\s*/g, ", "), { size: 9, color: { argb: XL.MUTED } });
  r++;
  const title = line(h.title, { bold: true, size: 12 }, 24);
  for (let c = 1; c <= w; c++) {
    const cell = ws.getCell(title, c);
    cell.fill = fill(XL.SUNKEN);
    cell.border = { top: ink, bottom: ink };
  }
  ws.getCell(title, 1).alignment = { vertical: "middle", horizontal: "center" };
  line(`Period: ${h.period}   ·   Generated ${h.generatedAt}`, { size: 9, color: { argb: XL.MUTED } });
  if (h.headerNote) line(h.headerNote, { italic: true, size: 9 });
  if (h.logo) {
    const id = wb.addImage({ buffer: h.logo.data as unknown as ExcelJS.Buffer, extension: h.logo.format });
    ws.addImage(id, { tl: { col: Math.max(w - 2, 3), row: 0 }, ext: { width: 120, height: 40 }, editAs: "absolute" });
  }
  return r + 1;
}

/**
 * Rules a table: the header row shaded and ink-ruled, every body cell in a light grid, and the
 * totals row (if any) shaded and bold with a double rule below. Also repeats the header row on
 * each printed page and prints the company, title and page number in the footer.
 */
export function styleTable(ws: ExcelJS.Worksheet, h: ExportHeader, o: { head: number; last: number; width: number; totals?: boolean }) {
  const { head, last, width } = o;
  const hr = ws.getRow(head);
  hr.height = 30;
  for (let c = 1; c <= width; c++) {
    const cell = hr.getCell(c);
    cell.font = { name: FONT, bold: true, size: 10 };
    cell.fill = fill(XL.SUNKEN);
    cell.border = { top: ink, bottom: ink, left: hair, right: hair };
    cell.alignment = { ...cell.alignment, vertical: "middle", wrapText: true };
  }
  for (let r = head + 1; r <= last; r++) {
    const row = ws.getRow(r);
    const isTotal = !!o.totals && r === last;
    const bold = isTotal || !!row.font?.bold;
    for (let c = 1; c <= width; c++) {
      const cell = row.getCell(c);
      cell.font = { name: FONT, size: 10, ...(bold || cell.font?.bold ? { bold: true } : {}) };
      cell.border = isTotal ? { top: ink, bottom: { style: "double", color: { argb: XL.INK } }, left: hair, right: hair } : { top: hair, bottom: hair, left: hair, right: hair };
      cell.alignment = { ...cell.alignment, vertical: "middle" };
      if (isTotal) cell.fill = fill(XL.SUNKEN);
    }
    if (!isTotal) row.height = 18;
  }
  printSetup(ws, h, head);
}

const footerText = (s: string) => s.replace(/&/g, "&&");

/** Page margins, the header row repeated on every page, and a footer with the page number. */
export function printSetup(ws: ExcelJS.Worksheet, h: ExportHeader, head?: number) {
  ws.pageSetup.margins = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.25 };
  ws.pageSetup.horizontalCentered = true;
  if (head) ws.pageSetup.printTitlesRow = `${head}:${head}`;
  ws.headerFooter.oddFooter = `&L&8${footerText(h.company)}&C&8${footerText(h.title)}&R&8Page &P of &N`;
}

/** Footer note and signature lines below the table, starting at `row`. */
export function writeSignOff(ws: ExcelJS.Worksheet, h: ExportHeader, row: number, width: number) {
  let r = row + 1;
  if (h.footerNote) {
    band(ws, r, Math.max(1, width));
    ws.getCell(r, 1).value = h.footerNote;
    ws.getCell(r, 1).font = { name: FONT, size: 9, color: { argb: XL.MUTED } };
    r += 2;
  }
  const sigs = h.signatures ?? [];
  if (!sigs.length) return;
  r += 3;
  const step = Math.max(1, Math.floor(width / sigs.length));
  sigs.forEach((label, i) => {
    const col = 1 + i * step;
    const end = Math.min(width, col + Math.min(2, Math.max(0, step - 2)));
    if (end > col) ws.mergeCells(r, col, r, end);
    const cell = ws.getCell(r, col);
    cell.border = { top: ink };
    cell.value = label;
    cell.font = { name: FONT, size: 9, color: { argb: XL.MUTED } };
    cell.alignment = { horizontal: "center" };
  });
}

const headerLabel = (c: ReportColumn) => (c.kind === "duration" ? `${c.label} (h)` : c.label);

/** Typed Excel value: real dates, hours as numbers, clock times as text. */
function excelValue(c: ReportColumn, v: ReportValue): ExcelJS.CellValue {
  if (v === null || v === undefined || v === "") return null;
  switch (c.kind) {
    case "date":
      return new Date(`${v}T00:00:00.000Z`);
    case "duration":
      return toHours(Number(v));
    case "pct":
      return Number(v) / 100;
    case "int":
    case "days":
    case "money":
      return Number(v);
    default:
      return formatValue(c.kind, v, c.key);
  }
}

const NUM_FMT: Partial<Record<ReportColumn["kind"], string>> = { date: "dd mmm yyyy", duration: "0.00", pct: "0%", days: "General", money: XL.MONEY };

/** One-sheet workbook for a report: title block, header row with filter, frozen panes, totals. */
export function reportWorkbook(h: ExportHeader, columns: ReportColumn[], rows: ReportRow[], totals: ReportRow | null): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = h.company;
  wb.created = new Date();
  const ws = wb.addWorksheet(h.title.slice(0, 31), { pageSetup: { orientation: h.orientation ?? "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const H = writeLetterhead(wb, ws, h, columns.length);
  ws.views = [{ state: "frozen", ySplit: H }];

  const head = ws.getRow(H);
  columns.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = headerLabel(c);
    cell.alignment = { horizontal: isNumeric(c.kind) ? "right" : "left" };
  });

  rows.forEach((r, ri) => {
    const row = ws.getRow(H + 1 + ri);
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.value = excelValue(c, r[c.key] ?? null);
      const fmt = NUM_FMT[c.kind];
      if (fmt) cell.numFmt = fmt;
      if (isNumeric(c.kind)) cell.alignment = { horizontal: "right" };
    });
  });

  const hasTotals = !!totals && rows.length > 0;
  if (totals && rows.length) {
    const row = ws.getRow(H + 1 + rows.length);
    row.getCell(1).value = "Total";
    columns.forEach((c, i) => {
      if (i === 0 || totals[c.key] === undefined) return;
      const cell = row.getCell(i + 1);
      cell.value = excelValue(c, totals[c.key] ?? null);
      const fmt = NUM_FMT[c.kind];
      if (fmt) cell.numFmt = fmt;
      cell.alignment = { horizontal: "right" };
    });
  }
  styleTable(ws, h, { head: H, last: H + rows.length + (hasTotals ? 1 : 0), width: columns.length, totals: hasTotals });

  writeSignOff(ws, h, H + rows.length + (hasTotals ? 2 : 1), columns.length);
  ws.autoFilter = { from: { row: H, column: 1 }, to: { row: H, column: columns.length } };
  columns.forEach((c, i) => {
    const longest = Math.max(Math.min(headerLabel(c).length, 14), ...rows.slice(0, 500).map((r) => formatValue(c.kind, r[c.key] ?? null, c.key).length));
    ws.getColumn(i + 1).width = Math.min(40, Math.max(9, longest + 3));
  });
  return wb;
}
