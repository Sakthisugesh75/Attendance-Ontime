import { type NextRequest } from "next/server";
import { saveDailyReport } from "@/lib/actions/daily-reports";
import { myReportsData } from "@/lib/daily-reports";
import { fail, fromResult, jsonBody, ok, withUser } from "@/lib/mobile/api";

/** GET /api/mobile/v1/reports: the person's report form, the days they can fill and their last 30 reports. */
export async function GET(req: Request) {
  return withUser(async (user) => {
    if (!user.employeeId || !user.writesReports) return fail("forbidden", "Daily reports aren't switched on for you.");
    return ok(await myReportsData(user.employeeId));
  }, { req });
}

/** POST /api/mobile/v1/reports: send or edit a day's report (same body as the website's form). */
export async function POST(req: NextRequest) {
  return withUser(async (user) => {
    if (!user.employeeId || !user.writesReports) return fail("forbidden", "Daily reports aren't switched on for you.");
    return fromResult(await saveDailyReport(await jsonBody(req)));
  }, { req });
}
