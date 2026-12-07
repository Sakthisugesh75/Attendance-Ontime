/**
 * Pure helpers for importing an old Excel salary sheet: finding the header row, guessing what each
 * column is, reading amounts and matching rows to employees. No server imports (unit-tested in
 * tests/unit/payroll-import.test.ts).
 */
import { MATCH_THRESHOLD, nameKey, nameSimilarity } from "@/lib/excel/name-match";
import type { ColumnMap, ColumnRole } from "@/lib/validations/payroll";
import { round2 } from "./calculate";

export type Cell = string | number | null;

export interface ImportComponent {
  id: number;
  code: string;
  name: string;
  kind: "EARNING" | "DEDUCTION" | "EMPLOYER";
  isBasic: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Header words for the fixed roles. Order matters: the first rule that fits wins. */
const ROLE_RULES: { role: Exclude<ColumnRole, "component" | "newEarning" | "newDeduction" | "ignore">; re: RegExp }[] = [
  { role: "code", re: /^(emp(loyee)? ?(code|id|no|number)|staff ?(code|id|no)|code|id|e ?code|emp no)$/ },
  { role: "name", re: /^((employee|staff|emp) )?name$|^name of (the )?(employee|staff)$/ },
  { role: "lop", re: /^(lop|lop days|loss of pay( days)?|absent days|unpaid (leave )?days)$/ },
  { role: "payable", re: /^(payable( days)?|paid days|days paid|present days|days present|days worked|worked days|no of days paid)$/ },
  { role: "gross", re: /^(gross( salary| pay| earnings?)?|total earnings?|earnings total)$/ },
  { role: "net", re: /^(net( salary| pay| amount)?|take home( pay)?|net payable|amount payable)$/ },
];

/** Headers that are totals of other columns: ignored so they aren't counted twice. */
const SKIP_RE = /^(total deductions?|deductions total|s ?no|sl ?no|serial( no)?|sr ?no|designation|department|dept|bank|account( no| number)?|ifsc|pan|uan|remarks?|signature|month|days|month days|total days|working days|doj|date of joining)$/;

/** Other ways people write the usual parts. */
const SYNONYMS: Record<string, RegExp> = {
  BASIC: /^(basic( pay| salary)?|basic da|basic \+ da)$/,
  HRA: /^(hra|house rent( allowance)?)$/,
  SPECIAL: /^(special( allowance)?|spl( allowance)?|sa)$/,
  PF: /^(pf|epf|provident fund|pf employee|employee pf|pf 12)$/,
  ESI: /^(esi|esic|esi employee|employee esi)$/,
  PT: /^(pt|p tax|prof tax|professional tax)$/,
  TDS: /^(tds|income tax|it)$/,
};

/** Score a row as a header row: how many cells look like a known header. */
function headerScore(row: Cell[]): number {
  let score = 0;
  for (const c of row) {
    if (typeof c !== "string") continue;
    const h = norm(c);
    if (!h) continue;
    if (ROLE_RULES.some((r) => r.re.test(h)) || Object.values(SYNONYMS).some((re) => re.test(h)) || SKIP_RE.test(h)) score += 2;
    else if (/[a-z]/.test(h) && h.length <= 40) score += 0.25;
  }
  return score;
}

/** The 1-based header row among the first 15 rows (the one that looks most like headers). */
export function detectHeaderRow(rows: Cell[][]): number {
  let best = 0;
  let bestScore = 0;
  rows.slice(0, 15).forEach((row, i) => {
    const s = headerScore(row);
    if (s > bestScore) {
      best = i;
      bestScore = s;
    }
  });
  return best + 1;
}

/** Guess each column's role from its header text. */
export function guessColumns(headers: Cell[], components: ImportComponent[]): ColumnMap[] {
  const used = new Set<string>();
  return headers.map((raw) => {
    const h = norm(String(raw ?? ""));
    if (!h) return { role: "ignore", componentId: null };
    const rule = ROLE_RULES.find((r) => r.re.test(h));
    if (rule && !used.has(rule.role)) {
      used.add(rule.role);
      return { role: rule.role, componentId: null };
    }
    if (SKIP_RE.test(h)) return { role: "ignore", componentId: null };
    const comp =
      components.find((c) => norm(c.code) === h || norm(c.name) === h || nameKey(c.name) === nameKey(h)) ??
      components.find((c) => SYNONYMS[c.code.toUpperCase()]?.test(h)) ??
      (SYNONYMS.BASIC!.test(h) ? components.find((c) => c.isBasic) : undefined);
    if (comp && !used.has(`c${comp.id}`)) {
      used.add(`c${comp.id}`);
      return { role: "component", componentId: comp.id };
    }
    return { role: "ignore", componentId: null };
  });
}

/** "₹1,25,000.50", "1 25 000", "(500)", "-" → number or null. */
export function parseAmount(v: Cell): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = v.trim();
  if (!s || /^[-–—]+$/.test(s) || /^nil$/i.test(s)) return null;
  const negative = /^\(.*\)$/.test(s) || s.startsWith("-");
  const digits = s.replace(/rs\.?|inr|₹|[,\s()]/gi, "").replace(/^-/, "");
  if (!/^\d+(\.\d+)?$/.test(digits)) return null;
  const n = Number(digits);
  return negative ? -n : n;
}

export interface MatchEmployee {
  id: number;
  code: string;
  fullName: string;
}

/** By code first (case and spaces ignored), else by a clearly best name. */
export function matchEmployee<T extends MatchEmployee>(code: string | null, name: string | null, employees: T[]): { employee: T; by: "code" | "name" } | null {
  const key = (s: string) => s.toUpperCase().replace(/\s+/g, "");
  if (code) {
    const k = key(code);
    const hit = employees.find((e) => key(e.code) === k) ?? (/^\d+$/.test(k) ? employees.find((e) => key(e.code).replace(/^[A-Z]+0*/, "") === k.replace(/^0+/, "")) : undefined);
    if (hit) return { employee: hit, by: "code" };
  }
  if (name && nameKey(name)) {
    const scored = employees.map((e) => ({ e, s: nameSimilarity(name, e.fullName) })).sort((a, b) => b.s - a.s);
    const [first, second] = scored;
    // Two people equally close (same name twice) is not a match: HR picks.
    if (first && first.s >= MATCH_THRESHOLD && (!second || second.s < first.s)) return { employee: first.e, by: "name" };
  }
  return null;
}

export interface ImportLine {
  /** Column index: lines of new parts carry it until the part is created */
  col: number;
  componentId: number | null;
  code: string;
  name: string;
  kind: "EARNING" | "DEDUCTION" | "EMPLOYER";
  amount: number;
}

export interface ImportRow {
  /** 1-based row number in the sheet */
  rowNumber: number;
  code: string | null;
  name: string | null;
  employeeId: number | null;
  matchedBy: "code" | "name" | "pick" | null;
  payableDays: number | null;
  lopDays: number;
  lines: ImportLine[];
  gross: number;
  deductions: number;
  net: number;
  warnings: string[];
}

const cellText = (v: Cell) => (v === null || v === undefined ? null : String(v).trim() || null);

/**
 * Turns the data rows under the header into payslip rows. Blank rows and total rows are skipped.
 * Gross / net come from their columns when mapped, else from the parts; a mismatch is a warning.
 */
export function buildImportRows<T extends MatchEmployee>(
  rows: Cell[][],
  headerRow: number,
  headers: Cell[],
  columns: ColumnMap[],
  components: ImportComponent[],
  employees: T[],
  picks: Record<string, number> = {},
): ImportRow[] {
  const at = (role: ColumnRole) => columns.findIndex((c) => c.role === role);
  const codeCol = at("code");
  const nameCol = at("name");
  const out: ImportRow[] = [];
  const byId = new Map(employees.map((e) => [e.id, e]));

  for (let i = headerRow; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const code = codeCol >= 0 ? cellText(row[codeCol] ?? null) : null;
    const name = nameCol >= 0 ? cellText(row[nameCol] ?? null) : null;
    if (!code && !name) continue;
    if (/^(grand )?totals?\b/i.test(name ?? code ?? "")) continue;

    const lines: ImportLine[] = [];
    columns.forEach((c, col) => {
      if (c.role !== "component" && c.role !== "newEarning" && c.role !== "newDeduction") return;
      const amount = parseAmount(row[col] ?? null);
      if (amount === null || amount === 0) return;
      const comp = c.role === "component" ? components.find((x) => x.id === c.componentId) : null;
      if (c.role === "component" && !comp) return;
      const header = cellText(headers[col] ?? null) ?? `Column ${col + 1}`;
      lines.push({
        col,
        componentId: comp?.id ?? null,
        code: comp?.code ?? "",
        name: comp?.name ?? header,
        kind: comp ? comp.kind : c.role === "newEarning" ? "EARNING" : "DEDUCTION",
        amount: round2(Math.abs(amount)),
      });
    });

    const sum = (k: "EARNING" | "DEDUCTION") => round2(lines.filter((l) => l.kind === k).reduce((s, l) => s + l.amount, 0));
    const warnings: string[] = [];
    const earnings = sum("EARNING");
    const deductions = sum("DEDUCTION");
    const grossCell = at("gross") >= 0 ? parseAmount(row[at("gross")] ?? null) : null;
    const netCell = at("net") >= 0 ? parseAmount(row[at("net")] ?? null) : null;
    const gross = round2(grossCell ?? earnings);
    if (grossCell !== null && lines.some((l) => l.kind === "EARNING") && Math.abs(grossCell - earnings) > 1) warnings.push(`Gross ${gross} isn't the sum of the earnings (${earnings})`);
    if (grossCell !== null && !lines.some((l) => l.kind === "EARNING")) warnings.push("No earning columns: the payslip shows only the gross");
    const net = round2(netCell ?? gross - deductions);
    if (netCell !== null && Math.abs(netCell - (gross - deductions)) > 1) warnings.push(`Net ${net} isn't gross minus deductions (${round2(gross - deductions)})`);
    if (net < 0) warnings.push("Net pay is below zero");

    const pick = picks[String(i + 1)];
    const picked = pick ? byId.get(pick) : undefined;
    const match = picked ? { employee: picked, by: "pick" as const } : matchEmployee(code, name, employees);
    const payable = at("payable") >= 0 ? parseAmount(row[at("payable")] ?? null) : null;
    const lop = at("lop") >= 0 ? parseAmount(row[at("lop")] ?? null) : null;

    out.push({
      rowNumber: i + 1,
      code,
      name,
      employeeId: match?.employee.id ?? null,
      matchedBy: match?.by ?? null,
      payableDays: payable === null ? null : Math.max(0, payable),
      lopDays: Math.max(0, lop ?? 0),
      // Earnings first, then deductions, in column order.
      lines: [...lines.filter((l) => l.kind === "EARNING"), ...lines.filter((l) => l.kind === "DEDUCTION")],
      gross,
      deductions,
      net: Math.max(0, net),
      warnings,
    });
  }
  return out;
}

/** The same employee twice in one sheet: the row numbers after the first. */
export function duplicateRows(rows: ImportRow[]): Set<number> {
  const seen = new Set<number>();
  const dup = new Set<number>();
  for (const r of rows) {
    if (r.employeeId === null) continue;
    if (seen.has(r.employeeId)) dup.add(r.rowNumber);
    else seen.add(r.employeeId);
  }
  return dup;
}

/** A code for a new part made from a header: "Conveyance allowance" → "CONVEYANCEALLOW". Unique against `taken`. */
export function codeFromHeader(header: string, taken: Set<string>): string {
  const base = (header.toUpperCase().replace(/[^A-Z0-9]/g, "") || "PART").slice(0, 16);
  let code = base;
  for (let n = 2; taken.has(code); n++) code = `${base.slice(0, 16)}${n}`;
  taken.add(code);
  return code;
}
