import { type NextRequest } from "next/server";
import { decideRequests } from "@/lib/actions/requests";
import { approverLevel, canDecideStep, waitingLabel } from "@/lib/approval-flow";
import { fail, fromResult, jsonBody, ok, withUser } from "@/lib/mobile/api";
import { listApprovals } from "@/lib/requests";
import { scopeEmployeeIds } from "@/lib/session";
import { approvalParams } from "@/lib/validations/requests";

/** GET /api/mobile/v1/approvals?status=OPEN&type=ALL: requests of the people in the approver's reach. */
export async function GET(req: NextRequest) {
  return withUser(
    async (user) => {
      const parsed = approvalParams.safeParse(Object.fromEntries(req.nextUrl.searchParams));
      if (!parsed.success) return fail("invalid", "Pick a valid filter.");
      const params = parsed.data;
      const { rows, open } = await listApprovals(params, await scopeEmployeeIds(user), user);
      const level = approverLevel(user);
      // Per row: can THIS person decide it now (the approval step, and never their own request unless
      // a Super Admin), and who it is waiting for, so the app doesn't count or offer what only an admin can do.
      const withRights = rows.map((r) => ({
        ...r,
        canDecide: canDecideStep(r.nextStep, level) && (user.isSuperAdmin || r.employee.userId !== user.id),
        waiting: waitingLabel(r.nextStep, r.firstApproverName),
      }));
      // Items this person can act on (counted from the open list; null for the history tabs).
      const decidableCount = params.status === "OPEN" ? withRights.filter((r) => r.canDecide).length : null;
      return ok({ rows: withRights, openCount: open, decidableCount, level, currentUserId: user.id, selfEmployeeId: user.employeeId });
    },
    { req, permissions: ["requests.approve"] },
  );
}

/** POST /api/mobile/v1/approvals  { ids, decision: "APPROVE" | "REJECT", comment } (a comment is needed to reject). */
export async function POST(req: NextRequest) {
  return withUser(async () => fromResult(await decideRequests((await jsonBody(req)) as Parameters<typeof decideRequests>[0])), { req, permissions: ["requests.approve"] });
}
