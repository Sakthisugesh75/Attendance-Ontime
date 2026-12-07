import { type NextRequest } from "next/server";
import { reportOfficeLocation } from "@/lib/actions/office";
import { jsonBody, ok, withUser } from "@/lib/mobile/api";

/**
 * POST /api/mobile/v1/office  { lat, lng, accuracy }
 * Office-only roles: the phone's location check that opens the HR parts (same as the website's).
 */
export async function POST(req: NextRequest) {
  return withUser(async () => ok(await reportOfficeLocation(await jsonBody(req))), { req });
}
