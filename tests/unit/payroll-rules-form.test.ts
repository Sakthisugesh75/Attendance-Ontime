import { describe, expect, it } from "vitest";
import { mergeRules, patchSections, resetRules, ruleIssueText, sortSlabs } from "@/lib/payroll/statutory-form";
import { branchSchema } from "@/lib/validations/branches";
import { DEFAULT_STATUTORY, statutorySchema, type StatutoryRules } from "@/lib/validations/payroll-statutory";

const custom = (): StatutoryRules => ({
  ...structuredClone(DEFAULT_STATUTORY),
  defaultState: "KA",
  employer: { pfCode: "TN123", esiCode: "", pan: "AAACA1234A", tan: "", ptNumber: "" },
  pf: { ...DEFAULT_STATUTORY.pf, enabled: false, wageCeiling: 25000 },
});

describe("government rules: saving one card", () => {
  it("replaces only the sections in the patch and drops unknown keys", () => {
    const merged = mergeRules(custom(), { esi: { ...DEFAULT_STATUTORY.esi, wageLimit: 25000 }, hacker: 1 });
    const parsed = statutorySchema.parse(merged);
    expect(parsed.esi.wageLimit).toBe(25000);
    expect(parsed.pf.wageCeiling).toBe(25000);
    expect(parsed.pf.enabled).toBe(false);
    expect(parsed.employer.pfCode).toBe("TN123");
    expect("hacker" in merged).toBe(false);
  });

  it("saves the default state with professional tax", () => {
    expect(patchSections({ pt: {}, defaultState: "KL", nope: 1 })).toEqual(["pt", "defaultState"]);
    expect(statutorySchema.parse(mergeRules(custom(), { defaultState: "KL" })).defaultState).toBe("KL");
  });
});

describe("government rules: reset", () => {
  it("resets one section and leaves the rest", () => {
    const r = resetRules(custom(), "pf");
    expect(r.pf).toEqual(DEFAULT_STATUTORY.pf);
    expect(r.defaultState).toBe("KA");
    expect(r.employer.pan).toBe("AAACA1234A");
  });

  it("all: every rule back to the defaults but keeps the registrations and default state", () => {
    const r = resetRules(custom(), "all");
    expect(r.pf).toEqual(DEFAULT_STATUTORY.pf);
    expect(r.employer.pfCode).toBe("TN123");
    expect(r.defaultState).toBe("KA");
  });

  it("doesn't share objects with the defaults", () => {
    const r = resetRules(custom(), "pt");
    r.pt.states.TN!.slabs[0]!.amount = 999;
    expect(DEFAULT_STATUTORY.pt.states.TN!.slabs[0]!.amount).toBe(0);
  });
});

describe("government rules: messages", () => {
  it("says where the problem is", () => {
    expect(ruleIssueText({ path: ["pt", "states", "KA", "slabs", 1, "amount"], message: "Enter the amount" })).toBe("Professional tax · Karnataka, slab 2: Enter the amount");
    expect(ruleIssueText({ path: ["tds", "OLD", "surcharge", 0, "rate"], message: "Enter the rate" })).toBe("Income tax (TDS) · old regime, surcharge row 1: Enter the rate");
    expect(ruleIssueText({ path: ["pf", "employeeRate"], message: "Enter the employee rate" })).toBe("Provident fund (PF): Enter the employee rate");
    expect(ruleIssueText({ path: ["lwf", "states", "MH", "months"], message: "Pick at least one month" })).toBe("Labour Welfare Fund · Maharashtra: Pick at least one month");
  });

  it("an emptied number box reads as a plain message", () => {
    const res = statutorySchema.safeParse(mergeRules(DEFAULT_STATUTORY, { esi: { ...DEFAULT_STATUTORY.esi, employeeRate: Number.NaN } }));
    expect(res.success).toBe(false);
    if (!res.success) expect(ruleIssueText(res.error.issues[0]!)).toBe("ESI: Enter the employee rate");
  });

  it("sorts slabs with 'and above' last", () => {
    expect(sortSlabs([{ upTo: null, amount: 200 }, { upTo: 5000, amount: 0 }, { upTo: 10000, amount: 100 }]).map((s) => s.upTo)).toEqual([5000, 10000, null]);
  });
});

describe("branch state", () => {
  const base = { name: "Chennai", code: "", address: "", radiusMeters: 200 };
  it("is optional and empty means the company's default", () => {
    expect(branchSchema.parse({ ...base }).state).toBeNull();
    expect(branchSchema.parse({ ...base, state: "" }).state).toBeNull();
    expect(branchSchema.parse({ ...base, state: "TN" }).state).toBe("TN");
  });
  it("must be a known state", () => {
    expect(branchSchema.safeParse({ ...base, state: "ZZ" }).success).toBe(false);
  });
});
