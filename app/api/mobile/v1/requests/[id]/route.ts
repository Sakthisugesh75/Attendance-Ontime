import { loadRequestDetail } from "@/lib/actions/requests";
import { fail, fromResult, withUser } from "@/lib/mobile/api";

/** GET /api/mobile/v1/requests/:id: one request with its history (own, or one the caller may approve). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withUser(async () => {
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return fail("not_found", "That request doesn't exist.");
    const r = await loadRequestDetail(id);
    return r.ok ? fromResult(r) : fail(/not found|doesn't exist|no longer exists/i.test(r.error) ? "not_found" : "forbidden", r.error);
  }, { req });
}
