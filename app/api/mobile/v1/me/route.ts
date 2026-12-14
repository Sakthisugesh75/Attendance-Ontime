import { NAV } from "@/components/layout/nav";
import { canUseTwoStep } from "@/lib/access/permissions";
import { ok, withUser } from "@/lib/mobile/api";
import { navFor } from "@/lib/palette";
import { PHONE_WEB_SELECT, websiteOnPhoneFor } from "@/lib/phone-web";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";

/** Web pages the app has its own screen for; everything else opens on the website. */
const NATIVE: Record<string, string> = {
  "/dashboard": "today",
  "/attendance": "attendance",
  "/requests": "requests",
  "/daily-reports": "reports",
};

/**
 * GET /api/mobile/v1/me: who is signed in and what they may open. The app builds its tabs and
 * menu from `modules` (the website's own menu rules), so a role change shows up on the next call.
 */
export async function GET(req: Request) {
  return withUser(
    async (user) => {
      const [row, settings] = await Promise.all([
        prisma.user.findUniqueOrThrow({
          where: { id: user.id },
          select: {
            phone: true,
            username: true,
            twoStepEnabledAt: true,
            role: true,
            accessRole: PHONE_WEB_SELECT.accessRole,
            employee: {
              select: { code: true, designation: { select: { name: true } }, photoPath: true, department: { select: { name: true, phoneWeb: true } }, branch: { select: { name: true } }, phoneWeb: true, deletedAt: true },
            },
          },
        }),
        getSettings("company", "geofence", "punch"),
      ]);
      const modules = navFor(NAV, { ...user, hasEmployee: !!user.employeeId, writesReports: user.writesReports }).map((i) => ({
        key: NATIVE[i.href] ?? null,
        href: i.href,
        label: i.label,
        section: i.section,
        native: i.href in NATIVE,
      }));
      const e = row.employee;
      return ok({
        user: {
          id: user.id,
          name: user.name,
          email: user.email || null,
          phone: row.phone,
          username: row.username,
          role: user.roleName,
          employeeId: user.employeeId,
          code: e?.code ?? null,
          designation: e?.designation?.name ?? null,
          department: e?.department?.name ?? null,
          branch: e?.branch?.name ?? null,
          photoUrl: e?.photoPath ? `/api/files/${e.photoPath}` : null,
        },
        mustChangePassword: !!user.mustChangePassword,
        permissions: user.isSuperAdmin ? ["*"] : user.permissions,
        scope: user.scope,
        writesReports: user.writesReports,
        /** False: the website refuses this role in a phone browser, so the app lists web pages without opening them. */
        phoneWeb: await websiteOnPhoneFor(row),
        canApprove: modules.some((m) => m.href === "/requests") && (user.isSuperAdmin || user.permissions.includes("requests.approve")),
        /** Can review the team's daily reports (the app's Review reports screen) */
        canReviewReports: user.isSuperAdmin || user.permissions.includes("dailyreports.review"),
        /** Two-step sign-in: whether this account may use it (admins), and whether it's on */
        twoStep: { eligible: row.twoStepEnabledAt !== null || canUseTwoStep(user), on: row.twoStepEnabledAt !== null },
        office: user.office,
        modules,
        company: { name: settings.company.name, logoUrl: settings.company.logoPath ? `/api/files/${settings.company.logoPath}` : null },
        punch: { locationCheck: settings.geofence.enabled, selfieRequired: settings.punch.selfieRequired },
        serverTime: new Date().toISOString(),
      });
    },
    { req, allowWhilePasswordChange: true },
  );
}
