import "server-only";
import { officeState, type OfficeState } from "@/lib/access/office";
import { requestIp } from "@/lib/audit";
import type { BranchOffice } from "@/lib/branch-rules";
import { punchOffices } from "@/lib/branches";
import { prisma } from "@/lib/prisma";
import { officeOnNetwork } from "@/lib/office-network";
import { getSetting } from "@/lib/settings";
import { dbToYmd, istDate, ymdToDb } from "@/lib/time";

/** The offices someone counts as "at work" in: their punch branches, or the main branch without an employee record. */
export async function officesFor(employeeId: number | null): Promise<BranchOffice[]> {
  if (employeeId) return (await punchOffices(employeeId)).allowed;
  const main = await prisma.branch.findFirst({ where: { isMain: true, active: true }, select: { id: true, name: true, lat: true, lng: true, radiusMeters: true, officeIps: true } });
  return main ? [main] : [];
}

/** True when an approved WFH or on duty covers `ymd`. */
async function remoteOn(employeeId: number | null, ymd: string): Promise<boolean> {
  if (!employeeId) return false;
  const day = ymdToDb(ymd);
  const n = await prisma.attendanceRequest.count({
    where: { employeeId, type: { in: ["WFH", "ON_DUTY"] }, status: "APPROVED", fromDate: { lte: day }, toDate: { gte: day } },
  });
  return n > 0;
}

/**
 * Where an office-only person stands right now. Only touches the database for office-only roles
 * (everyone else is "free" straight away).
 */
export async function loadOfficeState(u: {
  isSuperAdmin: boolean;
  officeOnly: boolean;
  employeeId: number | null;
  remoteAllowedUntil: Date | null;
  officeOkUntil: Date | null;
  officeCheckedAt: Date | null;
}): Promise<OfficeState> {
  const now = new Date();
  const today = istDate(now);
  const base = {
    officeOnly: u.officeOnly,
    isSuperAdmin: u.isSuperAdmin,
    today,
    now,
    remoteAllowedUntil: u.remoteAllowedUntil ? dbToYmd(u.remoteAllowedUntil) : null,
    officeOkUntil: u.officeOkUntil,
    officeCheckedAt: u.officeCheckedAt,
  };
  if (!u.officeOnly || u.isSuperAdmin) return officeState({ ...base, checkEnabled: true, hasOfficeLocation: true, onOfficeNetwork: false, remoteToday: false });
  const [geofence, offices, remoteToday, ip] = await Promise.all([getSetting("geofence"), officesFor(u.employeeId), remoteOn(u.employeeId, today), requestIp()]);
  return officeState({
    ...base,
    checkEnabled: geofence.enabled,
    hasOfficeLocation: offices.some((o) => (o.lat !== null && o.lng !== null) || !!o.officeIps?.trim()),
    onOfficeNetwork: !!officeOnNetwork(ip, offices),
    remoteToday,
  });
}
