import { describe, expect, it, vi } from "vitest";
import { concerns } from "@/lib/live";
import { pushContent } from "@/lib/push";

// The live hub and push sender read the database only when used; these tests use their pure parts (vi.mock is hoisted).
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/session", () => ({ scopeEmployeeIds: async () => null }));


describe("who a live change is for", () => {
  const employee = { userId: 10, employeeId: 100, attendance: new Set<number>(), requests: new Set<number>() };
  const manager = { userId: 20, employeeId: 200, attendance: new Set([100, 101]), requests: new Set([100]) };
  const hr = { userId: 30, employeeId: null, attendance: null, requests: null };

  it("sends a notification signal only to that person", () => {
    expect(concerns(employee, { topic: "notify", userId: 10, employeeId: null })).toBe(true);
    expect(concerns(manager, { topic: "notify", userId: 10, employeeId: null })).toBe(false);
    expect(concerns(hr, { topic: "notify", userId: 10, employeeId: null })).toBe(false);
  });

  it("sends attendance changes to the person and to those whose reach includes them", () => {
    const punch = { topic: "attendance" as const, userId: null, employeeId: 100 };
    expect(concerns(employee, punch)).toBe(true);
    expect(concerns(manager, punch)).toBe(true);
    expect(concerns(hr, punch)).toBe(true);
    const someoneElse = { topic: "attendance" as const, userId: null, employeeId: 999 };
    expect(concerns(employee, someoneElse)).toBe(false);
    expect(concerns(manager, someoneElse)).toBe(false);
    expect(concerns(hr, someoneElse)).toBe(true);
  });

  it("uses the approver reach for requests, not the attendance reach", () => {
    const request = { topic: "requests" as const, userId: null, employeeId: 101 };
    expect(concerns(manager, request)).toBe(false);
    expect(concerns(manager, { ...request, employeeId: 100 })).toBe(true);
    expect(concerns(employee, request)).toBe(false);
  });
});

describe("push notification text", () => {
  it("shortens long messages to one line", () => {
    const c = pushContent({ title: "Leave approved", body: `Casual leave\n14 – 16 Jan\nReason: ${"x".repeat(400)}` }, undefined);
    expect(c.title).toBe("Leave approved");
    expect(c.body).not.toContain("\n");
    expect(c.body.length).toBeLessThanOrEqual(240);
  });
  it("hides names and reasons when previews are off", () => {
    const c = pushContent({ title: "Anitha Raman wants leave", body: "Reason: hospital visit" }, "hidden");
    expect(JSON.stringify(c)).not.toMatch(/Anitha|hospital/);
  });
});
