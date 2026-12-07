/**
 * Pure helpers for Payroll → Setup → Government rules (shared by the panel and the actions;
 * tested in tests/unit/payroll-rules-form.test.ts). Each card saves only its own section, so two
 * people editing different cards don't overwrite each other.
 */
import type { ZodIssue } from "zod";
import { DEFAULT_STATUTORY, STATES, type StatutoryRules } from "@/lib/validations/payroll-statutory";

export const RULE_SECTIONS = ["employer", "pf", "esi", "pt", "lwf", "tds", "bonus", "gratuity"] as const;
export type RuleSection = (typeof RULE_SECTIONS)[number];

export const SECTION_LABEL: Record<RuleSection, string> = {
  employer: "Company registrations",
  pf: "Provident fund (PF)",
  esi: "ESI",
  pt: "Professional tax",
  lwf: "Labour Welfare Fund",
  tds: "Income tax (TDS)",
  bonus: "Bonus",
  gratuity: "Gratuity",
};

/** The top-level keys a save may change: the sections, plus the default state (saved with professional tax). */
const PATCH_KEYS = new Set<string>([...RULE_SECTIONS, "defaultState"]);

/** The stored rules with only the known sections of `patch` replaced (unknown keys are dropped). */
export function mergeRules(current: StatutoryRules, patch: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch ?? {})) if (PATCH_KEYS.has(k) && v !== undefined) next[k] = v;
  return next;
}

/** The sections a patch touches, for the audit entry and the toast. */
export function patchSections(patch: Record<string, unknown>): string[] {
  return Object.keys(patch ?? {}).filter((k) => PATCH_KEYS.has(k));
}

/**
 * One section back to the FY 2025-26 defaults. "all" resets every rule but keeps the company's
 * registrations and default state, which aren't defaults anyone would want back.
 */
export function resetRules(current: StatutoryRules, section: RuleSection | "all"): StatutoryRules {
  if (section === "all")
    return {
      ...structuredClone(DEFAULT_STATUTORY),
      employer: current.employer,
      defaultState: current.defaultState,
    };
  return { ...current, [section]: structuredClone(DEFAULT_STATUTORY[section]) };
}

/** Slab rows lowest limit first, "and above" (null) last; the order the panel shows them in. */
export function sortSlabs<T extends { upTo: number | null }>(slabs: T[]): T[] {
  return [...slabs].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity));
}

/** Months in financial-year order (April first), as the panel's month chips show them. */
export const FY_MONTHS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3] as const;

/** A validation problem in plain words with where it is: "Professional tax · Karnataka, slab 2: Enter the amount". */
export function ruleIssueText(issue: Pick<ZodIssue, "path" | "message">): string {
  const [top, ...rest] = issue.path;
  if (top === "defaultState") return `Default state: ${issue.message}`;
  const section = typeof top === "string" && top in SECTION_LABEL ? SECTION_LABEL[top as RuleSection] : null;
  if (!section) return issue.message;
  const where: string[] = [];
  let i = 0;
  if ((top === "pt" || top === "lwf") && rest[0] === "states" && typeof rest[1] === "string") {
    where.push(STATES[rest[1]] ?? rest[1]);
    i = 2;
  }
  if (top === "tds" && (rest[0] === "NEW" || rest[0] === "OLD")) {
    where.push(rest[0] === "NEW" ? "new regime" : "old regime");
    i = 1;
  }
  const head = [section, ...where].join(" · ");
  const list = rest[i];
  const idx = rest[i + 1];
  const row = (list === "slabs" || list === "surcharge") && typeof idx === "number" ? `, ${list === "slabs" ? "slab" : "surcharge row"} ${idx + 1}` : "";
  return `${head}${row}: ${issue.message}`;
}
