import { describe, expect, it } from "vitest";
import { PERMISSION_KEYS } from "@/lib/access/permissions";
import { safeNextPath } from "@/lib/safe-next";
import { accountRankError, type AccountRank, type GuardActor } from "@/lib/validations/access";

type Actor = GuardActor & { branchIds: number[] | null };
const owner: Actor = { id: 1, isSuperAdmin: true, permissions: PERMISSION_KEYS, scope: "ALL", branchIds: null };
const hr: Actor = { id: 2, isSuperAdmin: false, permissions: ["access.manage", "employees.manage", "employees.view"], scope: "ALL", branchIds: null };
const teamLead: Actor = { id: 3, isSuperAdmin: false, permissions: ["access.manage", "employees.view"], scope: "TEAM", branchIds: null };
const chennaiHr: Actor = { ...hr, id: 4, branchIds: [1] };

const employee: AccountRank = { isSuperAdmin: false, permissions: [], scope: "SELF", branchIds: [] };
const fullHr: AccountRank = { isSuperAdmin: false, permissions: ["access.manage", "employees.manage", "employees.view"], scope: "ALL", branchIds: [] };
const superAdmin: AccountRank = { isSuperAdmin: true, permissions: PERMISSION_KEYS, scope: "ALL", branchIds: [] };

describe("accountRankError", () => {
  it("lets a Super Admin change anyone", () => {
    expect(accountRankError(owner, superAdmin)).toBeNull();
    expect(accountRankError(owner, fullHr)).toBeNull();
  });

  it("lets anyone with access.manage change a plain employee", () => {
    expect(accountRankError(teamLead, employee)).toBeNull();
    expect(accountRankError(chennaiHr, employee)).toBeNull();
  });

  it("allows an equal role", () => {
    expect(accountRankError(hr, fullHr)).toBeNull();
  });

  it("blocks a Team Lead from changing full HR (extra permission and wider reach)", () => {
    expect(accountRankError(teamLead, fullHr)).toMatch(/access you don't have/);
  });

  it("blocks anyone but a Super Admin from a Super Admin", () => {
    expect(accountRankError(hr, superAdmin)).toMatch(/Super Admin/);
  });

  it("blocks a branch HR from an all-branch or other-branch HR", () => {
    expect(accountRankError(chennaiHr, fullHr)).toMatch(/branches outside yours/);
    expect(accountRankError(chennaiHr, { ...fullHr, branchIds: [2] })).toMatch(/branches outside yours/);
    expect(accountRankError(chennaiHr, { ...fullHr, branchIds: [1] })).toBeNull();
  });
});

describe("safeNextPath", () => {
  it("keeps same-site paths with query and hash", () => {
    expect(safeNextPath("/requests?tab=leave#x")).toBe("/requests?tab=leave#x");
    expect(safeNextPath("/dashboard")).toBe("/dashboard");
  });

  it("falls back for missing, relative or absolute URLs", () => {
    expect(safeNextPath(undefined)).toBe("/dashboard");
    expect(safeNextPath("")).toBe("/dashboard");
    expect(safeNextPath("dashboard")).toBe("/dashboard");
    expect(safeNextPath("https://evil.com")).toBe("/dashboard");
    expect(safeNextPath("//evil.com")).toBe("/dashboard");
  });

  it("blocks backslash and control-character tricks that browsers turn into //", () => {
    expect(safeNextPath("/\\evil.com")).toBe("/dashboard");
    expect(safeNextPath("/\t/evil.com")).toBe("/dashboard");
    expect(safeNextPath("/\n/evil.com")).toBe("/dashboard");
    expect(safeNextPath("/%5Cevil.com")).toBe("/%5Cevil.com"); // stays encoded: a path on this site
  });
});
