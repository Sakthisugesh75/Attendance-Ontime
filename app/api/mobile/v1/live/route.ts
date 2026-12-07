import { liveResponse } from "@/lib/live";
import { withUser } from "@/lib/mobile/api";

export const dynamic = "force-dynamic";

/**
 * GET /api/mobile/v1/live: the app's live updates while it is open (Server-Sent Events, see
 * lib/live.ts). Events name a topic (attendance, requests, notify); the app refetches those screens.
 */
export async function GET(req: Request) {
  return withUser((user) => liveResponse(user, req.signal), { req });
}
