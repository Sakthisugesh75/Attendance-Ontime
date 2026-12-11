import { hashPassword, verifyPassword } from "@/lib/password";
import { headers } from "next/headers";
import { type NextRequest } from "next/server";
import { writeAudit } from "@/lib/audit";
import { fail, jsonBody, ok, withUser } from "@/lib/mobile/api";
import { bearerClaims, reissueDevice } from "@/lib/mobile/devices";
import { prisma } from "@/lib/prisma";
import { hitRateLimit } from "@/lib/rate-limit";
import { changePasswordSchema } from "@/lib/validations/auth";

/**
 * POST /api/mobile/v1/auth/password  { currentPassword, newPassword, confirmPassword }
 * Same rules as the website. Signs every other device out and returns new tokens for this phone.
 */
export async function POST(req: NextRequest) {
  return withUser(
    async (user) => {
      const claims = await bearerClaims((await headers()).get("authorization"));
      if (!claims) return fail("unauthorized", "Sign in again.");
      if (hitRateLimit(`mobile-password:${user.id}`, 10, 15 * 60 * 1000)) return fail("rate_limited", "Too many tries. Wait 15 minutes.");
      const parsed = changePasswordSchema.safeParse(await jsonBody(req));
      if (!parsed.success) return fail("invalid", parsed.error.issues[0]?.message ?? "Check the form");
      const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
      if (!(await verifyPassword(parsed.data.currentPassword, row.passwordHash))) return fail("invalid", "Current password is wrong.");

      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword(parsed.data.newPassword), mustChangePassword: false, sessionVersion: { increment: 1 } },
        select: { sessionVersion: true },
      });
      // A new password makes every reset link still waiting in the mailbox useless.
      await prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
      await writeAudit({ actorId: user.id, action: "PASSWORD_CHANGED", entity: "User", entityId: user.id, after: { signedOutOtherDevices: true, via: "mobile app" } });
      const tokens = await reissueDevice(claims.did, user.id, updated.sessionVersion);
      return ok({ ...tokens, message: "Password changed. Your other devices were signed out." });
    },
    { req, allowWhilePasswordChange: true },
  );
}
