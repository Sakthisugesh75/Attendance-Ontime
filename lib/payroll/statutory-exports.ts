/**
 * Government files for a month's payslips: the EPFO ECR text, the ESIC monthly contribution sheet,
 * professional tax, labour welfare fund and TDS registers, and the challan summary.
 *
 * The row builders are pure (tested in tests/unit/payroll-statutory-exports.test.ts); the workbook
 * builders only lay those rows out with exceljs.
 *
 * Imported payslips (old Excel sheets) may not carry the rules' facts (details.statutory). Then the
 * wages are worked back from the amounts (PF wages = PF / 12%, ESI wages = ESI / 0.75%) and the row
 * says so in its note.
 */
import ExcelJS from "exceljs";
import { styleTable, writeLetterhead, writeSignOff, XL, type ExportHeader } from "@/lib/reports/xlsx";
import { STATES } from "@/lib/validations/payroll-statutory";
import { r2, table, total, type Col } from "./exports";
import type { PayslipView } from "./types";

/** The company's registrations (Settings → Payroll → Government rules). */
export interface EmployerRegs {
  pfCode: string;
  esiCode: string;
  pan: string;
  tan: string;
  ptNumber: string;
}

const PF_RATE = 0.12;
const EPS_RATE = 0.0833;
const PF_CEILING = 15000;
const ESI_EE_RATE = 0.0075;
const ESI_ER_RATE = 0.0325;

const rupee = (n: number) => Math.round(n + Number.EPSILON);
const amountOf = (p: PayslipView, ...codes: string[]) => r2(p.lines.filter((l) => codes.includes(l.code.toUpperCase()) && l.kind !== "EARNING").reduce((s, l) => s + l.amount, 0));
const has = (p: PayslipView, ...codes: string[]) => p.lines.some((l) => codes.includes(l.code.toUpperCase()) && l.kind !== "EARNING" && l.amount > 0);
const stateName = (code: string) => STATES[code] ?? (code || "State not set");
const stateOf = (p: PayslipView, fallback: string) => (p.details.statutory?.state || fallback || "").toUpperCase();

/** "Hariesh S." → "HARIESH S." (EPFO takes letters, spaces and dots only). */
export function ecrName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z. ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Calendar days in a "YYYY-MM" month (null when the month can't be read). */
function calendarDaysOf(month: string | undefined): number | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month ?? "");
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate() : null;
}

/**
 * Days not paid this month: loss-of-pay days plus days before joining / after leaving, to whole days.
 * Employment is counted in calendar days, so the gap is taken from the calendar month, not from the
 * 26/30-day pay basis (on a 26-day basis a full month would otherwise hide, or a joiner shrink, NCP days).
 */
export function ncpDays(p: Pick<PayslipView, "lopDays" | "monthDays" | "employedDays"> & { month?: string }): number {
  const calendar = calendarDaysOf(p.month) ?? p.monthDays;
  return Math.max(0, Math.round(p.lopDays + Math.max(0, calendar - p.employedDays)));
}

// ── PF ────────────────────────────────────────────────────────────────────────

export interface PfRow {
  employeeId: number;
  name: string;
  code: string;
  uan: string | null;
  gross: number;
  epfWage: number;
  epsWage: number;
  edliWage: number;
  /** Employee PF + VPF */
  epf: number;
  eps: number;
  /** Employer EPF (employer 12% less pension) */
  diff: number;
  edli: number;
  admin: number;
  ncp: number;
  /** Set when the wages were worked back from the amounts */
  note: string | null;
}

/** Everyone with PF this month (employee PF / VPF, or an employer PF part). Whole rupees. */
export function pfRows(slips: PayslipView[]): PfRow[] {
  return slips
    .filter((p) => has(p, "PF", "VPF", "EPF", "EPS", "EPF_ER"))
    .map((p) => {
      const f = p.details.statutory;
      const pf = amountOf(p, "PF", "EPF");
      const epf = amountOf(p, "PF", "EPF", "VPF");
      let note: string | null = null;
      let epfWage: number;
      let epsWage: number;
      let edliWage: number;
      if (f) {
        epfWage = f.pfWage;
        epsWage = f.epsWage;
        edliWage = f.edliWage;
      } else {
        epfWage = pf ? rupee(pf / PF_RATE) : 0;
        epsWage = Math.min(epfWage, PF_CEILING);
        edliWage = Math.min(epfWage, PF_CEILING);
        note = "Imported payslip: PF wages worked out from the PF amount (PF ÷ 12%)";
      }
      // Employer shares: from the payslip's lines; payslips without them get the usual split.
      const erLines = has(p, "EPS", "EPF_ER");
      const eps = erLines ? amountOf(p, "EPS") : rupee(EPS_RATE * epsWage);
      const diff = erLines ? amountOf(p, "EPF_ER") : Math.max(0, rupee(PF_RATE * epfWage) - eps);
      if (!erLines) note = `${note ? `${note}; ` : ""}employer shares worked out (EPS 8.33%, EPF the rest of 12%)`;
      return {
        employeeId: p.employeeId,
        name: p.details.name,
        code: p.details.code,
        uan: p.details.uan?.replace(/\s+/g, "") || null,
        gross: rupee(p.gross),
        epfWage: rupee(epfWage),
        epsWage: rupee(epsWage),
        edliWage: rupee(edliWage),
        epf: rupee(epf),
        eps: rupee(eps),
        diff: rupee(diff),
        edli: rupee(amountOf(p, "EDLI")),
        admin: rupee(amountOf(p, "PF_ADMIN")),
        ncp: ncpDays(p),
        note,
      };
    });
}

export interface Skipped {
  name: string;
  reason: string;
}

/**
 * EPFO ECR 2.0 upload: one line per member, fields joined by #~# in the order UAN, name, gross
 * wages, EPF wages, EPS wages, EDLI wages, EPF contribution (employee), EPS contribution, EPF-EPS
 * difference (employer EPF), NCP days, refund of advances. Whole rupees; lines end with CRLF.
 */
export function ecrText(slips: PayslipView[]): { text: string; skipped: Skipped[]; rows: PfRow[] } {
  const skipped: Skipped[] = [];
  const rows: PfRow[] = [];
  for (const r of pfRows(slips)) {
    if (!r.uan) skipped.push({ name: r.name, reason: "No UAN on the payslip" });
    else if (!/^\d{12}$/.test(r.uan)) skipped.push({ name: r.name, reason: `UAN "${r.uan}" isn't 12 digits` });
    else rows.push(r);
  }
  const text = rows
    .map((r) => [r.uan, ecrName(r.name), r.gross, r.epfWage, r.epsWage, r.edliWage, r.epf, r.eps, r.diff, r.ncp, 0].join("#~#"))
    .join("\r\n");
  return { text, skipped, rows };
}

// ── ESI ───────────────────────────────────────────────────────────────────────

export interface EsiRow {
  employeeId: number;
  name: string;
  code: string;
  ipNumber: string | null;
  days: number;
  wages: number;
  /** 0 = worked; 1 = on leave all month; 2 = left service */
  reason: number;
  /** DD/MM/YYYY when they left this month */
  lastDay: string | null;
  employee: number;
  employer: number;
  note: string | null;
}

/** "2026-11-14" → "14/11/2026" */
const dmy = (ymd: string) => ymd.split("-").reverse().join("/");

/**
 * People covered by ESI this month (an ESI or employer ESI line). `exits` maps an employee to the
 * last working day (YYYY-MM-DD) for people who left; only exits within `month` are printed.
 */
export function esiRows(slips: PayslipView[], month: string, exits: Record<number, string | null | undefined> = {}): EsiRow[] {
  return slips
    .filter((p) => has(p, "ESI", "ESIC", "ESI_ER"))
    .map((p) => {
      const f = p.details.statutory;
      const employee = amountOf(p, "ESI", "ESIC");
      const employer = amountOf(p, "ESI_ER");
      let wages: number;
      let note: string | null = null;
      if (f) wages = f.esiWage;
      else {
        wages = employer ? r2(employer / ESI_ER_RATE) : employee ? r2(employee / ESI_EE_RATE) : p.gross;
        note = "Imported payslip: ESI wages worked out from the ESI amount";
      }
      const exit = exits[p.employeeId];
      const left = !!exit && exit.slice(0, 7) === month;
      // Days paid in the calendar month (ESIC counts calendar days, not a 26 / 30-day pay basis).
      const calendar = calendarDaysOf(p.month);
      const days = calendar === null ? Math.max(0, Math.round(p.payableDays)) : Math.max(0, calendar - ncpDays(p));
      if (!p.details.esiNumber) note = note ? `${note}; no IP number` : "No IP number: add it before uploading";
      return {
        employeeId: p.employeeId,
        name: p.details.name,
        code: p.details.code,
        ipNumber: p.details.esiNumber?.replace(/\s+/g, "") || null,
        days,
        wages: days ? wages : 0,
        reason: left ? 2 : days === 0 ? 1 : 0,
        lastDay: left ? dmy(exit!) : null,
        employee,
        employer,
        note,
      };
    });
}

/** IP name for the ESIC sheet: letters and spaces only. */
const esiName = (name: string) => name.replace(/[^A-Za-z ]+/g, " ").replace(/\s+/g, " ").trim();

// ── PT, LWF, TDS ─────────────────────────────────────────────────────────────

export interface PtRow {
  state: string;
  name: string;
  code: string;
  ptGross: number;
  pt: number;
}

export function ptRows(slips: PayslipView[], defaultState = ""): PtRow[] {
  return slips
    .filter((p) => has(p, "PT", "PTAX"))
    .map((p) => ({ state: stateOf(p, defaultState), name: p.details.name, code: p.details.code, ptGross: r2(p.details.statutory?.ptGross ?? p.gross), pt: amountOf(p, "PT", "PTAX") }))
    .sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name));
}

export interface LwfRow {
  state: string;
  name: string;
  code: string;
  employee: number;
  employer: number;
}

export function lwfRows(slips: PayslipView[], defaultState = ""): LwfRow[] {
  return slips
    .filter((p) => has(p, "LWF", "LWF_ER"))
    .map((p) => ({ state: stateOf(p, defaultState), name: p.details.name, code: p.details.code, employee: amountOf(p, "LWF"), employer: amountOf(p, "LWF_ER") }))
    .sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name));
}

export interface TdsRow {
  name: string;
  code: string;
  pan: string | null;
  regime: string;
  taxable: number | null;
  tds: number;
  annual: number | null;
  paidBefore: number | null;
}

/** Everyone with TDS this month or an income-tax sheet. */
export function tdsRows(slips: PayslipView[]): TdsRow[] {
  return slips
    .filter((p) => has(p, "TDS", "IT", "INCOMETAX") || p.details.statutory?.tax)
    .map((p) => {
      const f = p.details.statutory;
      const t = f?.tax ?? null;
      return {
        name: p.details.name,
        code: p.details.code,
        pan: p.details.pan,
        regime: t ? `${t.regime === "OLD" ? "Old" : "New"}${t.fixed ? " (fixed monthly)" : ""}` : "Not known",
        taxable: f ? f.taxableGross : null,
        tds: amountOf(p, "TDS", "IT", "INCOMETAX"),
        annual: t && !t.fixed ? t.annualTax : null,
        paidBefore: t && !t.fixed ? t.paidSoFar : null,
      };
    });
}

// ── Challan totals ───────────────────────────────────────────────────────────

export interface ChallanTotals {
  pf: { people: number; employee: number; employerEpf: number; ac1: number; ac2: number; ac10: number; ac21: number; total: number };
  esi: { people: number; employee: number; employer: number; total: number };
  pt: { state: string; name: string; people: number; amount: number }[];
  lwf: { people: number; employee: number; employer: number; total: number };
  tds: { people: number; amount: number };
}

export function challanTotals(slips: PayslipView[], defaultState = ""): ChallanTotals {
  const pf = slips.filter((p) => has(p, "PF", "VPF", "EPF", "EPS", "EPF_ER", "EDLI", "PF_ADMIN"));
  const sumOf = (list: PayslipView[], ...codes: string[]) => total(list.map((p) => amountOf(p, ...codes)));
  const employee = sumOf(pf, "PF", "EPF", "VPF");
  const employerEpf = sumOf(pf, "EPF_ER");
  const ac1 = r2(employee + employerEpf);
  const ac2 = sumOf(pf, "PF_ADMIN");
  const ac10 = sumOf(pf, "EPS");
  const ac21 = sumOf(pf, "EDLI");

  const esi = slips.filter((p) => has(p, "ESI", "ESIC", "ESI_ER"));
  const esiEe = sumOf(esi, "ESI", "ESIC");
  const esiEr = sumOf(esi, "ESI_ER");

  const byState = new Map<string, { people: number; amount: number }>();
  for (const r of ptRows(slips, defaultState)) {
    const s = byState.get(r.state) ?? { people: 0, amount: 0 };
    byState.set(r.state, { people: s.people + 1, amount: r2(s.amount + r.pt) });
  }

  const lwf = lwfRows(slips, defaultState);
  const lwfEe = total(lwf.map((r) => r.employee));
  const lwfEr = total(lwf.map((r) => r.employer));
  const tds = slips.filter((p) => has(p, "TDS", "IT", "INCOMETAX"));

  return {
    pf: { people: pf.length, employee, employerEpf, ac1, ac2, ac10, ac21, total: r2(ac1 + ac2 + ac10 + ac21) },
    esi: { people: esi.length, employee: esiEe, employer: esiEr, total: r2(esiEe + esiEr) },
    pt: [...byState].map(([state, v]) => ({ state, name: stateName(state), ...v })),
    lwf: { people: lwf.length, employee: lwfEe, employer: lwfEr, total: r2(lwfEe + lwfEr) },
    tds: { people: tds.length, amount: sumOf(tds, "TDS", "IT", "INCOMETAX") },
  };
}

// ── Workbooks ────────────────────────────────────────────────────────────────

const newBook = (h: ExportHeader) => {
  const wb = new ExcelJS.Workbook();
  wb.creator = h.company;
  wb.created = new Date();
  return wb;
};
/** "Government payments · Nov 2026: provident fund"; a title that already starts with the name (a single register) stays as it is. */
const titled = (h: ExportHeader, what: string): ExportHeader => (h.title.toLowerCase().startsWith(what.toLowerCase()) ? h : { ...h, title: `${h.title}: ${what}` });

function addPfSheet(wb: ExcelJS.Workbook, h: ExportHeader, slips: PayslipView[]) {
  const all = pfRows(slips);
  const inEcr = new Set(ecrText(slips).rows.map((r) => r.employeeId));
  const cols: Col[] = [
    { label: "UAN", kind: "text", width: 15 },
    { label: "Name", kind: "text" },
    { label: "Code", kind: "text" },
    { label: "Gross wages", kind: "money" },
    { label: "EPF wages", kind: "money" },
    { label: "EPS wages", kind: "money" },
    { label: "EDLI wages", kind: "money" },
    { label: "EPF (employee)", kind: "money" },
    { label: "EPS (pension)", kind: "money" },
    { label: "EPF (employer)", kind: "money" },
    { label: "EDLI", kind: "money" },
    { label: "Admin charges", kind: "money" },
    { label: "NCP days", kind: "num", width: 8 },
    { label: "Note", kind: "text", width: 40 },
  ];
  const rows = all.map((r) => [r.uan, r.name, r.code, r.gross, r.epfWage, r.epsWage, r.edliWage, r.epf, r.eps, r.diff, r.edli, r.admin, r.ncp, [inEcr.has(r.employeeId) ? null : r.uan ? "Left out of the ECR: UAN isn't 12 digits" : "Left out of the ECR: no UAN", r.note].filter(Boolean).join("; ") || null]);
  const totals = cols.map((c, i) => (i === 0 ? "Total" : i === 1 ? `${rows.length} people` : c.kind === "money" ? total(rows.map((r) => Number(r[i] ?? 0))) : null));
  const ws = table(wb, "PF", titled(h, "provident fund"), cols, rows, totals, "No one has provident fund this month.");
  ws.getColumn(1).numFmt = "@";
}

function addEsiTotalsSheet(wb: ExcelJS.Workbook, h: ExportHeader, rows: EsiRow[]) {
  const cols: Col[] = [
    { label: "IP number", kind: "text", width: 14 },
    { label: "Name", kind: "text" },
    { label: "Code", kind: "text" },
    { label: "Days paid", kind: "num", width: 8 },
    { label: "ESI wages", kind: "money" },
    { label: "Employee share", kind: "money" },
    { label: "Employer share", kind: "money" },
    { label: "Total", kind: "money" },
    { label: "Note", kind: "text", width: 40 },
  ];
  const data = rows.map((r) => [r.ipNumber, r.name, r.code, r.days, r.wages, r.employee, r.employer, r2(r.employee + r.employer), [r.lastDay ? `Left on ${r.lastDay}` : null, r.note].filter(Boolean).join("; ") || null]);
  const totals = cols.map((c, i) => (i === 0 ? "Total" : i === 1 ? `${data.length} people` : c.kind === "money" ? total(data.map((r) => Number(r[i] ?? 0))) : null));
  const ws = table(wb, "ESI totals", titled(h, "ESI contributions"), cols, data, totals, "No one is covered by ESI this month.");
  ws.getColumn(1).numFmt = "@";
}

const ESIC_HEADERS = [
  "IP Number (10 Digits)",
  "IP Name (Only alphabets and space)",
  "No of Days for which wages paid/payable during the month",
  "Total Monthly Wages",
  "Reason Code for Zero workings days(numeric only; provide 0 for all other reasons)",
  "Last Working Day (Format DD/MM/YYYY or DD-MM-YYYY)",
];

/**
 * ESIC monthly contribution: sheet 1 in the portal's upload layout (header row, then one row per
 * IP, no letterhead; people without an IP number are left out), sheet 2 the shares with totals.
 */
export function esiWorkbook(h: ExportHeader, slips: PayslipView[], month: string, exits: Record<number, string | null | undefined> = {}): ExcelJS.Workbook {
  const wb = newBook(h);
  const rows = esiRows(slips, month, exits);
  const ws = wb.addWorksheet("ESI upload");
  ws.addRow(ESIC_HEADERS).font = { bold: true };
  for (const r of rows.filter((x) => x.ipNumber)) ws.addRow([r.ipNumber, esiName(r.name), r.days, r.wages, r.reason, r.lastDay ?? ""]);
  ws.getColumn(1).numFmt = "@";
  ws.getColumn(6).numFmt = "@";
  [14, 32, 16, 14, 16, 18].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  addEsiTotalsSheet(wb, h, rows);
  return wb;
}

function addPtSheet(wb: ExcelJS.Workbook, h: ExportHeader, slips: PayslipView[], defaultState: string) {
  const cols: Col[] = [
    { label: "State", kind: "text" },
    { label: "Name", kind: "text" },
    { label: "Code", kind: "text" },
    { label: "PT gross", kind: "money" },
    { label: "PT deducted", kind: "money" },
  ];
  const rows: (string | number | null)[][] = [];
  const list = ptRows(slips, defaultState);
  const states = [...new Set(list.map((r) => r.state))];
  for (const s of states) {
    const mine = list.filter((r) => r.state === s);
    rows.push(...mine.map((r) => [stateName(r.state), r.name, r.code, r.ptGross, r.pt]));
    rows.push([`${stateName(s)} total`, `${mine.length} people`, null, total(mine.map((r) => r.ptGross)), total(mine.map((r) => r.pt))]);
  }
  const ws = table(wb, "Professional tax", titled(h, "professional tax"), cols, rows, ["Total", `${list.length} people`, null, total(list.map((r) => r.ptGross)), total(list.map((r) => r.pt))], "No professional tax this month. In half-yearly states it is collected only in the set months.");
  // State subtotals in bold.
  ws.eachRow((row) => {
    if (!String(row.getCell(1).value ?? "").endsWith(" total")) return;
    row.eachCell({ includeEmpty: true }, (c, n) => {
      if (n > 5) return;
      c.font = { name: "Calibri", size: 10, bold: true };
      c.fill = SUNKEN;
    });
  });
}

export function ptWorkbook(h: ExportHeader, slips: PayslipView[], defaultState = ""): ExcelJS.Workbook {
  const wb = newBook(h);
  addPtSheet(wb, h, slips, defaultState);
  return wb;
}

function addLwfSheet(wb: ExcelJS.Workbook, h: ExportHeader, slips: PayslipView[], defaultState: string) {
  const list = lwfRows(slips, defaultState);
  const cols: Col[] = [
    { label: "Name", kind: "text" },
    { label: "Code", kind: "text" },
    { label: "State", kind: "text" },
    { label: "Employee share", kind: "money" },
    { label: "Employer share", kind: "money" },
    { label: "Total", kind: "money" },
  ];
  const rows = list.map((r) => [r.name, r.code, stateName(r.state), r.employee, r.employer, r2(r.employee + r.employer)]);
  table(wb, "LWF", titled(h, "labour welfare fund"), cols, rows, ["Total", `${rows.length} people`, null, total(list.map((r) => r.employee)), total(list.map((r) => r.employer)), total(rows.map((r) => Number(r[5])))], "No labour welfare fund this month. It is collected only in the months your state sets (Payroll → Setup → Government rules).");
}

export function lwfWorkbook(h: ExportHeader, slips: PayslipView[], defaultState = ""): ExcelJS.Workbook {
  const wb = newBook(h);
  addLwfSheet(wb, h, slips, defaultState);
  return wb;
}

function addTdsSheet(wb: ExcelJS.Workbook, h: ExportHeader, slips: PayslipView[]) {
  const list = tdsRows(slips);
  const cols: Col[] = [
    { label: "Name", kind: "text" },
    { label: "Code", kind: "text" },
    { label: "PAN", kind: "text", width: 13 },
    { label: "Regime", kind: "text" },
    { label: "Taxable pay this month", kind: "money" },
    { label: "TDS this month", kind: "money" },
    { label: "Projected tax for the year", kind: "money" },
    { label: "TDS paid this year before this month", kind: "money" },
  ];
  const rows = list.map((r) => [r.name, r.code, r.pan, r.regime, r.taxable, r.tds, r.annual, r.paidBefore]);
  table(wb, "TDS", titled(h, "income tax (TDS)"), cols, rows, [
    "Total",
    `${rows.length} people`,
    null,
    null,
    total(list.map((r) => r.taxable ?? 0)),
    total(list.map((r) => r.tds)),
    total(list.map((r) => r.annual ?? 0)),
    total(list.map((r) => r.paidBefore ?? 0)),
  ], "No income tax was deducted this month.");
}

export function tdsWorkbook(h: ExportHeader, slips: PayslipView[]): ExcelJS.Workbook {
  const wb = newBook(h);
  addTdsSheet(wb, h, slips);
  return wb;
}

const MONEY = XL.MONEY;
const SUNKEN: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: XL.SUNKEN } };
const HAIR = { style: "thin" as const, color: { argb: XL.LINE } };
const INK = { style: "thin" as const, color: { argb: XL.INK } };

/** Challan summary sheet: the company's registrations, then what to pay under each head. */
function addSummarySheet(wb: ExcelJS.Workbook, h: ExportHeader, t: ChallanTotals, regs: EmployerRegs) {
  const width = 5;
  const ws = wb.addWorksheet("Challan summary", { pageSetup: { orientation: "portrait", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  let r = writeLetterhead(wb, ws, titled(h, "challan summary"), width);
  const regRows: [string, string][] = [
    ["PF establishment code", regs.pfCode],
    ["ESI employer code", regs.esiCode],
    ["PAN", regs.pan],
    ["TAN", regs.tan],
    ["Professional tax number", regs.ptNumber],
  ];
  // Registrations: a small ruled box, the label shaded on the left, the value across the rest.
  for (const [label, value] of regRows) {
    const row = ws.getRow(r);
    ws.mergeCells(r, 2, r, width);
    row.getCell(1).value = label;
    row.getCell(1).font = { name: "Calibri", bold: true, size: 10 };
    row.getCell(1).fill = SUNKEN;
    row.getCell(2).value = value || "Not set (Payroll → Setup → Government rules)";
    row.getCell(2).font = { name: "Calibri", size: 10, ...(value ? {} : { italic: true, color: { argb: XL.MUTED } }) };
    for (let c = 1; c <= width; c++) row.getCell(c).border = { top: HAIR, bottom: HAIR, left: c === 1 ? INK : HAIR, right: c === width ? INK : HAIR };
    row.height = 18;
    r++;
  }
  r++;
  const headAt = r;
  const head = ws.getRow(r++);
  ["Head", "People", "Employee share", "Employer share", "Amount to pay"].forEach((label, i) => {
    const cell = head.getCell(i + 1);
    cell.value = label;
    cell.alignment = { horizontal: i === 0 ? "left" : "right" };
  });
  const line = (label: string, people: number | null, ee: number | null, er: number | null, amount: number, bold = false) => {
    const row = ws.getRow(r++);
    [label, people, ee, er, amount].forEach((v, i) => {
      const cell = row.getCell(i + 1);
      cell.value = v;
      if (i >= 2) cell.numFmt = MONEY;
      if (i > 0) cell.alignment = { horizontal: "right" };
    });
    if (bold) row.font = { bold: true };
  };
  line("PF A/c 1 (EPF: employee PF + VPF, employer EPF)", t.pf.people, t.pf.employee, t.pf.employerEpf, t.pf.ac1);
  line("PF A/c 2 (admin charges)", t.pf.people, null, t.pf.ac2, t.pf.ac2);
  line("PF A/c 10 (pension, EPS)", t.pf.people, null, t.pf.ac10, t.pf.ac10);
  line("PF A/c 21 (EDLI)", t.pf.people, null, t.pf.ac21, t.pf.ac21);
  line("PF challan total", t.pf.people, t.pf.employee, r2(t.pf.total - t.pf.employee), t.pf.total, true);
  line("ESI", t.esi.people, t.esi.employee, t.esi.employer, t.esi.total, true);
  for (const s of t.pt) line(`Professional tax: ${s.name}`, s.people, s.amount, null, s.amount);
  if (t.pt.length > 1) line("Professional tax total", total(t.pt.map((s) => s.people)), total(t.pt.map((s) => s.amount)), null, total(t.pt.map((s) => s.amount)), true);
  line("Labour welfare fund", t.lwf.people, t.lwf.employee, t.lwf.employer, t.lwf.total);
  line("Income tax (TDS)", t.tds.people, t.tds.amount, null, t.tds.amount);
  const grand = r2(t.pf.total + t.esi.total + total(t.pt.map((s) => s.amount)) + t.lwf.total + t.tds.amount);
  line("All government payments", null, null, null, grand, true);
  styleTable(ws, h, { head: headAt, last: r - 1, width, totals: true });
  // Subtotal lines (PF challan, ESI, PT total) get the same shaded band as the grand total.
  for (let i = headAt + 1; i < r - 1; i++) if (ws.getRow(i).getCell(1).font?.bold) for (let c = 1; c <= width; c++) ws.getRow(i).getCell(c).fill = SUNKEN;
  if (t.pf.people && t.pf.ac2 < 500) {
    r++;
    const note = ws.getRow(r++).getCell(1);
    note.value = "EPFO charges at least ₹500 a month in admin charges (A/c 2); the challan on the portal may show more than this sheet.";
    note.font = { name: "Calibri", size: 9, italic: true, color: { argb: XL.MUTED } };
  }
  writeSignOff(ws, h, r + 1, width);
  [52, 10, 18, 18, 18].forEach((w, i) => (ws.getColumn(i + 1).width = w));
}

/** Every government register in one workbook: challan summary first, then PF, ESI, PT, LWF, TDS. */
export function statutoryWorkbook(h: ExportHeader, slips: PayslipView[], opts: { month: string; regs: EmployerRegs; defaultState?: string; exits?: Record<number, string | null | undefined> }): ExcelJS.Workbook {
  const wb = newBook(h);
  const state = opts.defaultState ?? "";
  addSummarySheet(wb, h, challanTotals(slips, state), opts.regs);
  addPfSheet(wb, h, slips);
  addEsiTotalsSheet(wb, h, esiRows(slips, opts.month, opts.exits));
  addPtSheet(wb, h, slips, state);
  addLwfSheet(wb, h, slips, state);
  addTdsSheet(wb, h, slips);
  return wb;
}
