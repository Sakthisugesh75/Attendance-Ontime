import { beforeEach, describe, expect, it, vi } from "vitest";

// reportOfficeLocation touches the DB, session, audit and rate limiter; mock them so the
// mock-location branch can be tested in isolation (vi.mock is hoisted).
/* eslint-disable @typescript-eslint/no-explicit-any */
const update = vi.fn((..._a: any[]): any => Promise.resolve({}));
const writeAudit = vi.fn((..._a: any[]): any => Promise.resolve());
const placeAt = vi.fn((..._a: any[]): any => ({ ok: false, reason: "far", distance: 9999, nearest: { name: "HQ" } }));
let office: { mode: string } = { mode: "outside" };

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { update: (...a: any[]) => update(...a) } } }));
vi.mock("@/lib/session", () => ({
  actionUser: async () => ({ id: 7, employeeId: 70, office }),
  Forbidden: class extends Error {},
}));
vi.mock("@/lib/audit", () => ({ writeAudit: (...a: any[]) => writeAudit(...a), requestIp: async () => null }));
vi.mock("@/lib/rate-limit", () => ({ hitRateLimit: () => false }));
vi.mock("@/lib/access/office-gate", () => ({ officesFor: async () => [] }));
vi.mock("@/lib/branch-rules", () => ({ placeAt: (...a: any[]) => placeAt(...a) }));
vi.mock("@/lib/office-sightings", () => ({ recordOfficeSighting: async () => {} }));

import { reportOfficeLocation } from "@/lib/actions/office";

const atOffice = { lat: 12.9, lng: 77.6, accuracy: 20 };

describe("office presence: fake-location apps", () => {
  beforeEach(() => {
    update.mockClear();
    writeAudit.mockClear();
    placeAt.mockClear();
    office = { mode: "outside" };
  });

  it("refuses a mocked location and does not grant office access", async () => {
    const res = await reportOfficeLocation({ ...atOffice, mocked: true });
    expect(res).toMatchObject({ ok: true, atOffice: false, reason: "mocked" });

    // Office access is explicitly cleared, never extended, and the branch logic is never reached.
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].data.officeOkUntil).toBeNull();
    expect(placeAt).not.toHaveBeenCalled();

    // It is audited as a refusal.
    expect(writeAudit).toHaveBeenCalledTimes(1);
    expect(writeAudit.mock.calls[0][0]).toMatchObject({ action: "OFFICE_REFUSED", after: { reason: "fake location app" } });
  });

  it("would otherwise reach the branch check for a real location", async () => {
    const res = await reportOfficeLocation({ ...atOffice, mocked: false });
    expect(placeAt).toHaveBeenCalledTimes(1); // real coords flow through to the office match
    expect(res).toMatchObject({ ok: true, atOffice: false });
  });

  it("ignores the flag for someone who isn't office-only", async () => {
    office = { mode: "free" };
    const res = await reportOfficeLocation({ ...atOffice, mocked: true });
    expect(res).toEqual({ ok: true, free: true });
    expect(update).not.toHaveBeenCalled();
    expect(writeAudit).not.toHaveBeenCalled();
  });
});
