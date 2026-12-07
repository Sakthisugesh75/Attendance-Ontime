import { type NextRequest } from "next/server";
import { createRequest } from "@/lib/actions/requests";
import { fail, fromResult, ok, withUser } from "@/lib/mobile/api";
import { getBalances, listMyRequests, requestFormOptions } from "@/lib/requests";
import { istDate } from "@/lib/time";

/** GET /api/mobile/v1/requests: the person's own requests, leave balances and what they may apply for. */
export async function GET(req: Request) {
  return withUser(async (user) => {
    if (!user.employeeId) return fail("forbidden", "Your sign-in isn't linked to an employee record.");
    const year = Number(istDate().slice(0, 4));
    const [options, balances, rows] = await Promise.all([requestFormOptions(user.employeeId), getBalances(user.employeeId, year), listMyRequests(user.employeeId)]);
    return ok({ year, options, balances, rows });
  }, { req });
}

/**
 * POST /api/mobile/v1/requests  multipart: `payload` (the website's request JSON) + optional `attachment`
 * (PDF / JPG / PNG, up to 5 MB). Same checks as the website: caps, balance, overlaps, approvers.
 */
export async function POST(req: NextRequest) {
  return withUser(async () => {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return fail("invalid", "Send the request as a form.");
    }
    return fromResult(await createRequest(form));
  }, { req });
}
