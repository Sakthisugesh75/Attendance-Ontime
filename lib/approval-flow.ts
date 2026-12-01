import { z } from "zod";

/**
 * Who approves each kind of request, set in Settings → Policies → Approval flow.
 *
 * Approvers come in two levels, taken from their role's reach:
 * - **Admin**: the Super Admin and any role that reaches everyone (scope "All employees"),
 *   including roles limited to some branches.
 * - **Team lead**: a role that reaches only the holder's team (scope "Team").
 * Both need the "Approve requests" permission, and both only ever act on people in their reach.
 */
export const APPROVAL_FLOWS = ["ANY", "ADMIN", "TWO_STEP", "AUTO"] as const;
export type ApprovalFlow = (typeof APPROVAL_FLOWS)[number];

export const FLOW_META: Record<ApprovalFlow, { label: string; description: string }> = {
  ANY: { label: "Team lead or admin", description: "Whoever gets to it first: the person's team lead or an admin." },
  ADMIN: { label: "Admin only", description: "Only an admin can approve. Team leads can see the request but not decide it." },
  TWO_STEP: { label: "Team lead, then admin", description: "The team lead approves first, then an admin gives the final approval. Admins can also approve directly." },
  AUTO: { label: "No approval needed", description: "Approved as soon as it's sent. Monthly limits still apply, and HR can still cancel it." },
};

/** Request types a flow is set for (mirrors REQUEST_TYPES; kept here so this file stays dependency-free). */
export const FLOW_TYPES = ["LEAVE", "WFH", "PERMISSION", "ON_DUTY", "REGULARIZATION"] as const;
export type FlowType = (typeof FLOW_TYPES)[number];

export const approvalFlowsSchema = z.object({
  LEAVE: z.enum(APPROVAL_FLOWS),
  WFH: z.enum(APPROVAL_FLOWS),
  PERMISSION: z.enum(APPROVAL_FLOWS),
  ON_DUTY: z.enum(APPROVAL_FLOWS),
  REGULARIZATION: z.enum(APPROVAL_FLOWS),
});
export type ApprovalFlows = z.infer<typeof approvalFlowsSchema>;

/** Work from home goes to an admin; everything else keeps the original "team lead or admin". */
export const DEFAULT_APPROVAL_FLOWS: ApprovalFlows = { LEAVE: "ANY", WFH: "ADMIN", PERMISSION: "ANY", ON_DUTY: "ANY", REGULARIZATION: "ANY" };

export type ApproverLevel = "ADMIN" | "LEAD";
export const approverLevel = (u: { isSuperAdmin: boolean; scope: string }): ApproverLevel => (u.isSuperAdmin || u.scope === "ALL" ? "ADMIN" : "LEAD");

/**
 * Who a request is waiting for right now:
 * - "ANY": any approver who reaches the person;
 * - "LEAD": the team lead (first step of two; an admin may still approve it outright);
 * - "ADMIN": an admin only;
 * - null: nothing to decide.
 */
export type NextStep = "ANY" | "LEAD" | "ADMIN" | null;

export function nextStep(flow: ApprovalFlow, status: string, firstApproved: boolean): NextStep {
  // Cancelling an approved request goes to whoever gives final approvals for that type.
  if (status === "CANCEL_REQUESTED") return flow === "ADMIN" || flow === "TWO_STEP" ? "ADMIN" : "ANY";
  if (status !== "PENDING") return null;
  if (flow === "ADMIN") return "ADMIN";
  if (flow === "TWO_STEP") return firstApproved ? "ADMIN" : "LEAD";
  // "No approval needed" requests are approved on entry; one still pending (sent before the
  // setting changed) can be decided by anyone.
  return "ANY";
}

export const canDecideStep = (step: NextStep, level: ApproverLevel) => step !== null && (level === "ADMIN" || step !== "ADMIN");

/** A team lead approving the first of two steps forwards the request; every other approval is final. */
export const isFirstStepApproval = (step: NextStep, level: ApproverLevel) => step === "LEAD" && level === "LEAD";

/** Plain words for the inbox and the employee's own list. */
export function waitingLabel(step: NextStep, firstApproverName: string | null): string | null {
  if (step === "LEAD") return "Waiting for the team lead";
  if (step === "ADMIN") return firstApproverName ? `Approved by ${firstApproverName} · waiting for an admin` : "Waiting for an admin";
  return null;
}
