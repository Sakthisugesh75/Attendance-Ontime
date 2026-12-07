import { pendingPopups } from "@/lib/actions/popups";
import { employeeDashboard } from "@/lib/attendance/dashboard";
import { requestIp } from "@/lib/audit";
import { punchOffices } from "@/lib/branches";
import { todayReportStatus } from "@/lib/daily-reports";
import { fail, ok, withUser } from "@/lib/mobile/api";
import { officeOnNetwork } from "@/lib/office-network";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { istDate, ymdToDb } from "@/lib/time";

/**
 * GET /api/mobile/v1/today: everything the punch screen needs. The server decides every punch;
 * `offices` and `remoteToday` only let the app explain things before the person tries.
 */
export async function GET(req: Request) {
  return withUser(async (user) => {
    if (!user.employeeId) return fail("forbidden", "Your sign-in isn't linked to an employee record. Ask HR to link it.");
    const today = istDate();
    const [mine, offices, settings, remote, report, popups] = await Promise.all([
      employeeDashboard(user.employeeId),
      punchOffices(user.employeeId),
      getSettings("geofence", "punch"),
      prisma.attendanceRequest.findFirst({
        where: { employeeId: user.employeeId, type: { in: ["WFH", "ON_DUTY"] }, status: "APPROVED", fromDate: { lte: ymdToDb(today) }, toDate: { gte: ymdToDb(today) } },
        select: { type: true },
      }),
      user.writesReports ? todayReportStatus(user.employeeId) : null,
      pendingPopups(),
    ]);
    return ok({
      today: mine.today,
      stats: mine.stats,
      punch: {
        locationCheck: settings.geofence.enabled,
        selfieRequired: settings.punch.selfieRequired,
        onOfficeNetwork: !!officeOnNetwork(await requestIp(), offices.allowed),
        remoteToday: remote?.type ?? null,
        offices: offices.allowed.filter((o) => o.lat != null && o.lng != null).map((o) => ({ id: o.id, name: o.name, lat: o.lat, lng: o.lng, radiusMeters: o.radiusMeters })),
      },
      report,
      nudges: popups.nudges,
      notices: popups.notices,
      serverTime: new Date().toISOString(),
    });
  }, { req });
}
