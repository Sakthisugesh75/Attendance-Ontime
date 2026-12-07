import { type NextRequest } from "next/server";
import { employeeMonth } from "@/lib/attendance/dashboard";
import { fail, ok, withUser } from "@/lib/mobile/api";
import { monthParam } from "@/lib/mobile/schemas";
import { istDate } from "@/lib/time";

/** GET /api/mobile/v1/attendance?month=2026-11: the person's own month, day by day. */
export async function GET(req: NextRequest) {
  return withUser(async (user) => {
    if (!user.employeeId) return fail("forbidden", "Your sign-in isn't linked to an employee record.");
    const current = istDate().slice(0, 7);
    const raw = req.nextUrl.searchParams.get("month") ?? current;
    if (!monthParam.safeParse(raw).success || raw > current) return fail("invalid", "Pick a month up to this one.");
    return ok({ month: raw, days: await employeeMonth(user.employeeId, raw) });
  }, { req });
}
