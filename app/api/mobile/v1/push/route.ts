import { headers } from "next/headers";
import { z } from "zod";
import { fail, jsonBody, ok, withUser } from "@/lib/mobile/api";
import { requestDeviceKey } from "@/lib/mobile/devices";
import { prisma } from "@/lib/prisma";

const schema = z.object({
  /** The phone's Firebase token; null = no push notifications on this phone (turned off) */
  token: z.string().regex(/^[A-Za-z0-9_:\-.]{20,255}$/).nullable(),
});

/**
 * POST /api/mobile/v1/push  { token }, signed by the phone's hardware key.
 * Stores where this phone receives push notifications (lib/push.ts). Sign-out clears it.
 */
export async function POST(req: Request) {
  return withUser(
    async () => {
      const parsed = schema.safeParse(await jsonBody(req));
      if (!parsed.success) return fail("invalid", "Update the app and try again.");
      const device = await requestDeviceKey((await headers()).get("authorization"));
      if (!device) return fail("unauthorized", "Your session has ended. Sign in again.");
      const { token } = parsed.data;
      await prisma.$transaction([
        // One phone, one token: when someone else signs in on this phone, the earlier account's
        // notifications must stop arriving here.
        ...(token ? [prisma.mobileDevice.updateMany({ where: { pushToken: token, id: { not: device.deviceId } }, data: { pushToken: null } })] : []),
        prisma.mobileDevice.update({ where: { id: device.deviceId }, data: { pushToken: token } }),
      ]);
      return ok({ ok: true });
    },
    { req, allowWhilePasswordChange: true },
  );
}
