import { liveResponse } from "@/lib/live";
import { routeUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/live: the website's live updates (Server-Sent Events, see lib/live.ts). Says only which
 * topic changed; the page then refreshes through its own permission checks.
 */
export async function GET(req: Request) {
  const res = await routeUser();
  if ("status" in res) return new Response(null, { status: res.status });
  return liveResponse(res.user, req.signal);
}
