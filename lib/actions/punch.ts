"use server";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { requestIp, writeAudit } from "@/lib/audit";
import { placeAt, type OfficePlace } from "@/lib/branch-rules";
import { punchOffices } from "@/lib/branches";
import { recomputeDay } from "@/lib/attendance/service";
import { recordOfficeSighting } from "@/lib/office-sightings";
import { prisma } from "@/lib/prisma";
import { actionUser, Forbidden } from "@/lib/session";
import { getSetting } from "@/lib/settings";
import { istDate, ymdToDb } from "@/lib/time";
import { punchSchema, type PunchInput } from "@/lib/validations/punch";

export type ActionResult = { ok: true; message: string } | { ok: false; error: string };

const STORAGE = path.join(process.cwd(), "storage");

/** 840 m, 1.2 km */
const formatMeters = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`);

export async function punchIn(input: PunchInput): Promise<ActionResult> {
  return punch("IN", input);
}

export async function punchOut(input: PunchInput): Promise<ActionResult> {
  return punch("OUT", input);
}

async function punch(kind: "IN" | "OUT", raw: PunchInput): Promise<ActionResult> {
  try {
    const user = await actionUser();
    if (!user.employeeId) return fail("Your sign-in isn't linked to an employee record. Ask HR to link it.");
    const parsed = punchSchema.safeParse(raw);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Invalid punch");
    const { location, selfie } = parsed.data;
    // Tapped the app's office-arrival notification: punch-in only, always checked against the office.
    const arrival = parsed.data.via === "arrival";
    if (arrival && kind !== "IN") return fail("Arrival punches are for punching in only.");

    // The server clock is the only clock that counts.
    const now = new Date();
    const today = istDate(now);

    const employee = await prisma.employee.findUnique({ where: { id: user.employeeId } });
    if (!employee || employee.deletedAt || employee.status === "EXITED") return fail("Your employee record is not active.");
    if (today < employee.joiningDate.toISOString().slice(0, 10)) return fail("You can punch in from your joining date.");
    if (employee.exitDate && today > employee.exitDate.toISOString().slice(0, 10)) return fail("Your last working day has passed, so punches can't be recorded. Talk to HR if that's wrong.");

    const existing = await prisma.attendanceRecord.findUnique({ where: { employeeId_date: { employeeId: employee.id, date: ymdToDb(today) } } });
    if (kind === "IN" && existing?.punchInAt) return fail("You have already punched in today.");
    if (kind === "OUT" && !existing?.punchInAt) return fail("Punch in first.");
    if (kind === "OUT" && existing?.punchOutAt) return fail("You have already punched out today.");

    // Location check: inside a branch office the person may punch at (their own branch, plus any
    // extra ones HR allowed). Required unless an approved WFH / on-duty covers today.
    // Being on an office's network (its Wi-Fi's public address) counts as being at that office.
    const geofence = await getSetting("geofence");
    const { allowed } = await punchOffices(employee.id);
    const ip = await requestIp();
    const located = placeAt(ip, location, allowed);
    const notHere = (c: Extract<OfficePlace, { ok: false }>) =>
      c.reason === "far"
        ? fail(`You are about ${formatMeters(c.distance)} from ${c.nearest.name}. Punch from within ${c.nearest.radiusMeters} m of ${allowed.length > 1 ? "one of your branch offices" : "the office"}, or connect to the office Wi-Fi.`)
        : c.reason === "network-only"
          ? fail("Connect to the office Wi-Fi to punch.")
          : fail("Allow location access, or connect to the office Wi-Fi, to punch from the office.");
    if (arrival && !geofence.enabled) return fail("Arrival punch needs the location check switched on in Settings → Punching.");
    if (arrival) {
      // No WFH / on-duty bypass: the point of an arrival punch is that you are at the office.
      if (!located.ok) return notHere(located);
    } else if (geofence.enabled) {
      const remote = await prisma.attendanceRequest.count({
        where: {
          employeeId: employee.id,
          type: { in: ["WFH", "ON_DUTY"] },
          status: "APPROVED",
          fromDate: { lte: ymdToDb(today) },
          toDate: { gte: ymdToDb(today) },
        },
      });
      if (!remote && !located.ok) return notHere(located);
    }
    // The branch office the punch was made at (also recorded when the check is off, if they're at one).
    const branchId = located.ok ? (located.branch?.id ?? null) : null;

    const { selfieRequired } = await getSetting("punch");
    // Every punch needs the selfie when it's switched on, arrival punches too: "arrival" comes from the
    // browser, so letting it skip the selfie let anyone skip it.
    if (selfieRequired && !selfie) return fail(arrival ? "A selfie is needed to punch. Open the punch card to punch in." : "Take a selfie to punch.");
    const selfiePath = selfie ? await saveSelfie(employee.id, today, kind, selfie) : null;

    const geo = location ? { lat: location.lat, lng: location.lng, acc: Math.round(location.accuracy) } : null;
    const data =
      kind === "IN"
        ? { punchInAt: now, punchInLat: geo?.lat, punchInLng: geo?.lng, punchInAccuracy: geo?.acc, punchInSelfie: selfiePath, punchInBranchId: branchId, ...(arrival ? { source: "ARRIVAL" as const } : {}) }
        : { punchOutAt: now, punchOutLat: geo?.lat, punchOutLng: geo?.lng, punchOutAccuracy: geo?.acc, punchOutSelfie: selfiePath, punchOutBranchId: branchId };

    // The unique (employeeId, date) index makes a double-tap race fail instead of creating two records.
    const record = existing
      ? await prisma.attendanceRecord.update({
          where: { id: existing.id, ...(kind === "IN" ? { punchInAt: null } : { punchOutAt: null }) },
          data,
        })
      : await prisma.attendanceRecord.create({ data: { employeeId: employee.id, date: ymdToDb(today), source: arrival ? "ARRIVAL" : "WEB", ...data } });

    await recomputeDay(employee.id, today);
    await writeAudit({ actorId: user.id, action: kind === "IN" ? "PUNCH_IN" : "PUNCH_OUT", entity: "AttendanceRecord", entityId: record.id, after: { at: now.toISOString(), location: geo, ...(branchId && located.ok && { branch: located.branch?.name, how: located.via === "network" ? "office network" : "location" }), ...(arrival ? { via: "arrival notification" } : parsed.data.via === "app" ? { via: "mobile app" } : {}) } });

    // GPS put them inside the office: note the network they came from (keeps the office Wi-Fi list current).
    if (located.ok && located.via === "gps" && located.branch) await recordOfficeSighting({ branchId: located.branch.id, employeeId: employee.id, ip });

    revalidatePath("/dashboard");
    revalidatePath("/attendance");
    return { ok: true, message: kind === "IN" ? "Punched in" : "Punched out" };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    if (isUniqueOrMissing(err)) return fail(kind === "IN" ? "You have already punched in today." : "You have already punched out today.");
    console.error("punch failed", err);
    return fail("Could not record the punch. Try again.");
  }
}

async function saveSelfie(employeeId: number, ymd: string, kind: "IN" | "OUT", dataUrl: string) {
  const rel = path.join("selfies", ymd.slice(0, 7), `${employeeId}-${ymd}-${kind.toLowerCase()}.jpg`);
  const abs = path.join(STORAGE, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"));
  return rel.replaceAll("\\", "/");
}

function isUniqueOrMissing(err: unknown) {
  const code = (err as { code?: string } | null)?.code;
  return code === "P2002" || code === "P2025";
}

function fail(error: string): ActionResult {
  return { ok: false, error };
}
