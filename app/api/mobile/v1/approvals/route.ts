import { type NextRequest } from "next/server";
import { decideRequests } from "@/lib/actions/requests";
import { approverLevel } from "@/lib/approval-flow";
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
      const { rows, open } = await listApprovals(params, await scopeEmployeeIds(user));
      return ok({ rows, openCount: open, level: approverLevel(user), currentUserId: user.id, selfEmployeeId: user.employeeId });
    },
    { req, permissions: ["requests.approve"] },
  );
}

/** POST /api/mobile/v1/approvals  { ids, decision: "APPROVE" | "REJECT", comment } (a comment is needed to reject). */
export async function POST(req: NextRequest) {
  return withUser(async () => fromResult(await decideRequests((await jsonBody(req)) as Parameters<typeof decideRequests>[0])), { req, permissions: ["requests.approve"] });
}
