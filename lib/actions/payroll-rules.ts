"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { mergeRules, patchSections, resetRules, ruleIssueText, RULE_SECTIONS, SECTION_LABEL, type RuleSection } from "@/lib/payroll/statutory-form";
import { actionUser, Forbidden, scopeEmployeeIds } from "@/lib/session";
import { getSetting, setSetting } from "@/lib/settings";
import { statutorySchema, type StatutoryRules } from "@/lib/validations/payroll-statutory";

/** Payroll → Setup → Government rules (PF, ESI, professional tax, LWF, TDS, bonus, gratuity). */
export type RulesResult = { ok: true; message: string; rules: StatutoryRules } | { ok: false; error: string };

const fail = (error: string): RulesResult => ({ ok: false, error });

async function guarded(name: string, fn: () => Promise<RulesResult>): Promise<RulesResult> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    if (err instanceof z.ZodError) return fail(err.issues[0] ? ruleIssueText(err.issues[0]) : "Check the details and try again.");
    console.error(`${name} failed`, err);
    return fail("Something went wrong. Try again.");
  }
}

const pick = (rules: StatutoryRules, keys: string[]) => Object.fromEntries(keys.map((k) => [k, rules[k as keyof StatutoryRules]]));

/**
 * Saves one or more sections of the government rules. `patch` holds only the sections the card
 * changed (e.g. { pt, defaultState }); the rest stay as stored. Used the next time a month is
 * calculated; locked months never change.
 */
export async function saveStatutoryRules(patch: Record<string, unknown>): Promise<RulesResult> {
  return guarded("saveStatutoryRules", async () => {
    const actor = await actionUser("payroll.manage");
    // Company-wide: not for a manager limited to part of the team (see companyWide in payroll.ts).
    if ((await scopeEmployeeIds(actor)) !== null) throw new Forbidden("Only a payroll admin who looks after the whole company can change the government rules.");
    if (typeof patch !== "object" || patch === null || Array.isArray(patch)) return fail("Nothing to save.");
    const keys = patchSections(patch);
    if (!keys.length) return fail("Nothing to save.");
    const before = await getSetting("statutory");
    const parsed = statutorySchema.safeParse(mergeRules(before, patch));
    if (!parsed.success) return fail(ruleIssueText(parsed.error.issues[0]!));
    const rules = parsed.data;
    await setSetting("statutory", rules);
    await writeAudit({
      actorId: actor.id,
      action: "UPDATE",
      entity: "PayrollRules",
      entityId: keys.join(","),
      before: pick(before, keys),
      after: pick(rules, keys),
    });
    revalidatePath("/payroll");
    const name = keys.find((k): k is RuleSection => k in SECTION_LABEL);
    return {
      ok: true,
      message: `${name ? SECTION_LABEL[name] : "Government rules"} saved. Calculate a draft month again to use them.`,
      rules,
    };
  });
}

/** Puts one section (or every rule, keeping the company's registrations) back to the FY 2025-26 defaults. */
export async function resetStatutoryRules(section: RuleSection | "all"): Promise<RulesResult> {
  return guarded("resetStatutoryRules", async () => {
    const actor = await actionUser("payroll.manage");
    // Company-wide: not for a manager limited to part of the team (see companyWide in payroll.ts).
    if ((await scopeEmployeeIds(actor)) !== null) throw new Forbidden("Only a payroll admin who looks after the whole company can change the government rules.");
    z.enum([...RULE_SECTIONS, "all"]).parse(section);
    const before = await getSetting("statutory");
    const rules = statutorySchema.parse(resetRules(before, section));
    await setSetting("statutory", rules);
    const keys = section === "all" ? RULE_SECTIONS.filter((k) => k !== "employer") : [section];
    await writeAudit({
      actorId: actor.id,
      action: "RESET",
      entity: "PayrollRules",
      entityId: keys.join(","),
      before: pick(before, keys),
      after: pick(rules, keys),
    });
    revalidatePath("/payroll");
    return {
      ok: true,
      message: `${section === "all" ? "Government rules" : SECTION_LABEL[section]} back to the defaults`,
      rules,
    };
  });
}
