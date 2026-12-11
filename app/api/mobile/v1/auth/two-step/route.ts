import { type NextRequest } from "next/server";
import { z } from "zod";
import { canUseTwoStep } from "@/lib/access/permissions";
import { confirmTwoStepSetup, makeNewRecoveryCodes, startTwoStepSetup, turnOffTwoStep } from "@/lib/actions/two-step";
import { fail, fromResult, jsonBody, ok, withUser } from "@/lib/mobile/api";
import { prisma } from "@/lib/prisma";
import { istDate } from "@/lib/time";
import { recoveryLeft } from "@/lib/two-step";

/**
 * GET  /api/mobile/v1/auth/two-step: { eligible, on, since, recoveryLeft }
 * POST /api/mobile/v1/auth/two-step  { action: "start" | "confirm" | "codes" | "off", code?, password? }
 * The website's Sign-in security page, for the app: the same server actions and rules
 * (each admin's own choice; turning it off needs the password and a code).
 */
export async function GET(req: NextRequest) {
  return withUser(
    async (user) => {
      const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { twoStepEnabledAt: true, twoStepRecovery: true } });
      const on = row.twoStepEnabledAt !== null;
      return ok({ eligible: on || canUseTwoStep(user), on, since: row.twoStepEnabledAt ? istDate(row.twoStepEnabledAt) : null, recoveryLeft: recoveryLeft(row.twoStepRecovery) });
    },
    { req },
  );
}

const bodySchema = z.object({
  action: z.enum(["start", "confirm", "codes", "off"], { error: "Update the app and try again." }),
  code: z.string().max(20).optional(),
  password: z.string().max(200).optional(),
});

export async function POST(req: NextRequest) {
  return withUser(
    async () => {
      const parsed = bodySchema.safeParse(await jsonBody(req));
      if (!parsed.success) return fail("invalid", parsed.error.issues[0]?.message ?? "Check the form");
      const { action, code, password } = parsed.data;
      if (action === "start") return fromResult(await startTwoStepSetup());
      if (action === "confirm") return fromResult(await confirmTwoStepSetup({ code }));
      if (action === "codes") return fromResult(await makeNewRecoveryCodes({ code }));
      return fromResult(await turnOffTwoStep({ password, code }));
    },
    { req },
  );
}
