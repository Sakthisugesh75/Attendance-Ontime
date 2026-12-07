import { describe, expect, it } from "vitest";
import { componentSchema, DEFAULT_COMPONENTS, payInfoSchema } from "@/lib/validations/payroll";

describe("componentSchema", () => {
  it("accepts the usual parts", () => {
    for (const c of DEFAULT_COMPONENTS) expect(componentSchema.safeParse(c).success).toBe(true);
  });

  it("turns empty limits into none and needs a percent for PERCENT parts", () => {
    const base = { name: "PF", code: "pf", kind: "DEDUCTION", calc: "PERCENT", percent: 12, percentOf: "BASIC", maxAmount: "", grossLimit: null, slabs: null, prorate: true, isBasic: false, sortOrder: 0, isActive: true } as const;
    const ok = componentSchema.parse(base);
    expect(ok).toMatchObject({ code: "PF", maxAmount: null, grossLimit: null, percent: 12 });
    const missing = componentSchema.safeParse({ ...base, percent: "" });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.message).toBe("Enter the percent");
  });

  it("refuses slab earnings and a deduction marked Basic", () => {
    const slab = componentSchema.safeParse({ name: "Odd", code: "ODD", kind: "EARNING", calc: "SLAB", percent: null, percentOf: null, maxAmount: null, grossLimit: null, slabs: [{ upTo: null, amount: 1 }], prorate: true, isBasic: false, sortOrder: 0, isActive: true });
    expect(slab.success).toBe(false);
    const basic = componentSchema.safeParse({ name: "Odd", code: "ODD", kind: "DEDUCTION", calc: "FIXED", percent: null, percentOf: null, maxAmount: null, grossLimit: null, slabs: null, prorate: true, isBasic: true, sortOrder: 0, isActive: true });
    expect(basic.success).toBe(false);
  });
});

describe("payInfoSchema", () => {
  it("cleans and checks Indian bank and tax numbers", () => {
    const v = payInfoSchema.parse({ bankName: " SBI ", accountNumber: "1234 5678 9012", ifsc: "sbin0001234", pan: "abcde1234f", uan: "", esiNumber: "" });
    expect(v).toEqual({ bankName: "SBI", accountNumber: "123456789012", ifsc: "SBIN0001234", pan: "ABCDE1234F", uan: null, esiNumber: null });
    expect(payInfoSchema.safeParse({ bankName: "", accountNumber: "", ifsc: "SBIN1234", pan: "", uan: "", esiNumber: "" }).success).toBe(false);
  });
});
