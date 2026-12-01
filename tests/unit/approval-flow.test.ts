import { describe, expect, it } from "vitest";
import { approverLevel, canDecideStep, DEFAULT_APPROVAL_FLOWS, isFirstStepApproval, nextStep, waitingLabel } from "@/lib/approval-flow";

describe("approval flows", () => {
  it("defaults: WFH goes to an admin, everything else to team lead or admin", () => {
    expect(DEFAULT_APPROVAL_FLOWS.WFH).toBe("ADMIN");
    expect(DEFAULT_APPROVAL_FLOWS.LEAVE).toBe("ANY");
  });

  it("levels come from the role's reach", () => {
    expect(approverLevel({ isSuperAdmin: true, scope: "SELF" })).toBe("ADMIN");
    expect(approverLevel({ isSuperAdmin: false, scope: "ALL" })).toBe("ADMIN");
    expect(approverLevel({ isSuperAdmin: false, scope: "TEAM" })).toBe("LEAD");
  });

  it("admin only: team leads can't decide, admins can", () => {
    const step = nextStep("ADMIN", "PENDING", false);
    expect(step).toBe("ADMIN");
    expect(canDecideStep(step, "LEAD")).toBe(false);
    expect(canDecideStep(step, "ADMIN")).toBe(true);
    expect(waitingLabel(step, null)).toBe("Waiting for an admin");
  });

  it("two steps: the team lead forwards, then only an admin decides; an admin may approve outright", () => {
    const first = nextStep("TWO_STEP", "PENDING", false);
    expect(first).toBe("LEAD");
    expect(canDecideStep(first, "LEAD")).toBe(true);
    expect(isFirstStepApproval(first, "LEAD")).toBe(true);
    expect(isFirstStepApproval(first, "ADMIN")).toBe(false);
    const second = nextStep("TWO_STEP", "PENDING", true);
    expect(second).toBe("ADMIN");
    expect(canDecideStep(second, "LEAD")).toBe(false);
    expect(waitingLabel(second, "Karthik Selvam")).toBe("Approved by Karthik Selvam · waiting for an admin");
  });

  it("cancellations go to whoever gives final approvals", () => {
    expect(nextStep("ANY", "CANCEL_REQUESTED", false)).toBe("ANY");
    expect(nextStep("ADMIN", "CANCEL_REQUESTED", false)).toBe("ADMIN");
    expect(nextStep("TWO_STEP", "CANCEL_REQUESTED", true)).toBe("ADMIN");
  });

  it("decided requests wait for no one", () => {
    for (const s of ["APPROVED", "REJECTED", "CANCELLED"]) expect(nextStep("TWO_STEP", s, false)).toBeNull();
    expect(canDecideStep(null, "ADMIN")).toBe(false);
  });
});
