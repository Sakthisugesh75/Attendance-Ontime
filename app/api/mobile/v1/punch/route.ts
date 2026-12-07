import { type NextRequest } from "next/server";
import { writeAudit } from "@/lib/audit";
import { punchIn, punchOut } from "@/lib/actions/punch";
import { fail, fromResult, jsonBody, withUser } from "@/lib/mobile/api";
import { punchBodySchema } from "@/lib/mobile/schemas";
import { hitRateLimit } from "@/lib/rate-limit";

/**
 * POST /api/mobile/v1/punch  { kind: "in" | "out", location?, selfie?, mocked? }
 * Runs the website's own punch: same location / office Wi-Fi / WFH / selfie rules, server clock.
 * A location the phone reports as fake (mock-location app) is refused and logged.
 */
export async function POST(req: NextRequest) {
  return withUser(async (user) => {
    if (hitRateLimit(`mobile-punch:${user.id}`, 10, 60_000)) return fail("rate_limited", "Too many tries. Wait a minute.");
    const parsed = punchBodySchema.safeParse(await jsonBody(req));
    if (!parsed.success) return fail("invalid", parsed.error.issues[0]?.message ?? "Invalid punch");
    const { kind, location, selfie, mocked } = parsed.data;
    if (mocked) {
      await writeAudit({ actorId: user.id, action: "PUNCH_REFUSED", entity: "User", entityId: user.id, after: { reason: "fake location app", kind, via: "mobile app" } });
      return fail("invalid", "Your phone is using a fake location app. Turn it off in Developer options, then try again.");
    }
    const input = { location: location ?? null, selfie: selfie ?? null, via: "app" as const };
    return fromResult(kind === "in" ? await punchIn(input) : await punchOut(input));
  }, { req });
}
