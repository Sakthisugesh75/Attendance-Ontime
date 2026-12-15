import { type NextRequest } from "next/server";
import { reviewDailyReport } from "@/lib/actions/daily-reports";
import { pendingReviewsElsewhere, teamDay } from "@/lib/daily-reports";
import { fail, fromResult, jsonBody, ok, withUser } from "@/lib/mobile/api";
import { scopeEmployeeIds } from "@/lib/session";
import { istDate } from "@/lib/time";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/mobile/v1/reports/team?date=YYYY-MM-DD: the website's Team daily reports for one day
 * (today by default), for people with "dailyreports.review": every report sent that day, who hasn't
 * sent one, and the reports still waiting for review on OTHER days, so stragglers can be found.
 * Only employees in the reviewer's reach are ever included.
 */
export async function GET(req: NextRequest) {
  return withUser(
    async (user) => {
      const today = istDate();
      const asked = req.nextUrl.searchParams.get("date");
      const date = asked && YMD.test(asked) && asked <= today ? asked : today;
      const reach = await scopeEmployeeIds(user);
      const [day, otherPending] = await Promise.all([
        teamDay(date, reach, undefined, user.isSuperAdmin ? null : user.employeeId),
        pendingReviewsElsewhere({ date, reach, excludeEmployeeId: user.isSuperAdmin ? null : user.employeeId }),
      ]);
      return ok({ today, day, otherPending, currentEmployeeId: user.employeeId, isSuperAdmin: user.isSuperAdmin });
    },
    { req, permissions: ["dailyreports.review"] },
  );
}

/** POST /api/mobile/v1/reports/team  { id, comment }: mark a report reviewed (same rules as the website). */
export async function POST(req: NextRequest) {
  return withUser(
    async () => {
      const body = (await jsonBody(req)) as { id?: unknown; comment?: unknown } | null;
      if (!body || typeof body.id !== "number") return fail("invalid", "Pick a report to review.");
      return fromResult(await reviewDailyReport({ id: body.id, comment: typeof body.comment === "string" ? body.comment : "" }));
    },
    { req, permissions: ["dailyreports.review"] },
  );
}
