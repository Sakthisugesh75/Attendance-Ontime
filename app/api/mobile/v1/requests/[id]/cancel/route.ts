import { type NextRequest } from "next/server";
import { cancelRequest, requestCancellation } from "@/lib/actions/requests";
import { fail, fromResult, jsonBody, withUser } from "@/lib/mobile/api";

/**
 * POST /api/mobile/v1/requests/:id/cancel  { reason? }
 * A pending request is withdrawn at once; an approved one needs a reason and goes back to the approver.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withUser(async () => {
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return fail("not_found", "That request doesn't exist.");
    const body = (await jsonBody(req)) as { reason?: unknown } | null;
    const reason = typeof body?.reason === "string" ? body.reason : "";
    return fromResult(reason.trim() ? await requestCancellation(id, reason) : await cancelRequest(id));
  }, { req });
}
