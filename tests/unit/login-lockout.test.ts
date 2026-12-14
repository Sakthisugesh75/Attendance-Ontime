import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The account lock must be driven by the database, not an in-memory counter, so the threshold is
 * shared across every worker process. These tests model one shared DB row and confirm the lock
 * fires at ACCOUNT_MAX distributed attempts and is then honoured.
 */

// One shared "database row" — standing in for the single User row every worker process sees.
const db = { failedLoginCount: 0, lockedUntil: null as Date | null, isActive: true };

const update = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
  if (typeof data.failedLoginCount === "object" && data.failedLoginCount && "increment" in data.failedLoginCount) {
    db.failedLoginCount += (data.failedLoginCount as { increment: number }).increment;
  } else if (typeof data.failedLoginCount === "number") {
    db.failedLoginCount = data.failedLoginCount;
  }
  if ("lockedUntil" in data) db.lockedUntil = data.lockedUntil as Date | null;
  return { failedLoginCount: db.failedLoginCount };
});

const findFirst = vi.fn(async () => ({
  id: 1,
  isActive: db.isActive,
  passwordHash: "$2b$12$hash",
  lockedUntil: db.lockedUntil,
  failedLoginCount: db.failedLoginCount,
  twoStepEnabledAt: null,
  employee: null,
  accessRole: null,
}));

const audits: { action: string }[] = [];

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findFirst: (...a: unknown[]) => findFirst(...(a as [])), update: (...a: unknown[]) => update(...(a as [{ data: Record<string, unknown> }])) } } }));
vi.mock("@/lib/password", () => ({
  DUMMY_HASH: "$2b$12$dummy",
  hashPassword: async () => "$2b$12$new",
  needsRehash: () => false,
  verifyPassword: async () => false, // every attempt here uses the wrong password
}));
vi.mock("@/lib/audit", () => ({ writeAudit: async (e: { action: string }) => void audits.push(e) }));
// Isolate the account-level DB lock: never let the per-network in-memory throttle short-circuit.
vi.mock("@/lib/rate-limit", () => ({ isRateLimited: () => false, hitRateLimit: () => {}, clearRateLimits: () => {} }));
vi.mock("@/lib/two-step", () => ({ spendSecondStep: async () => ({ ok: false }) }));

import { checkCredentials } from "@/lib/credentials";

const ACCOUNT_MAX = 20;

describe("account lockout is database-driven", () => {
  beforeEach(() => {
    db.failedLoginCount = 0;
    db.lockedUntil = null;
    db.isActive = true;
    audits.length = 0;
    update.mockClear();
  });

  it("locks after ACCOUNT_MAX wrong attempts, counting in the shared DB row", async () => {
    // Each attempt from a different network, so only the account-level counter governs.
    for (let i = 1; i < ACCOUNT_MAX; i++) {
      const r = await checkCredentials("admin", "wrong", `203.0.113.${i}`);
      expect(r).toEqual({ ok: false, code: "invalid" });
      expect(db.lockedUntil).toBeNull(); // not yet locked
    }
    expect(db.failedLoginCount).toBe(ACCOUNT_MAX - 1); // the shared row accumulated, not reset per call

    // The ACCOUNT_MAX-th wrong attempt trips the lock.
    await checkCredentials("admin", "wrong", "203.0.113.250");
    expect(db.lockedUntil).not.toBeNull();
    expect(db.failedLoginCount).toBe(0); // reset when locked
    expect(audits.some((a) => a.action === "LOCKED")).toBe(true);

    // Once locked, every further attempt gets the "locked" answer (and nothing is counted).
    const after = await checkCredentials("admin", "wrong", "203.0.113.251");
    expect(after).toEqual({ ok: false, code: "locked" });
  });

  it("does not lock below the threshold", async () => {
    for (let i = 0; i < ACCOUNT_MAX - 1; i++) await checkCredentials("admin", "wrong", `10.0.0.${i}`);
    expect(db.lockedUntil).toBeNull();
  });
});
