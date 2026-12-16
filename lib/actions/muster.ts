"use server";

import { unlink } from "node:fs/promises";
import path from "node:path";
import type { AttendanceRecord, AttendanceStatus, Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { computeFromContext, loadContext, recomputeDay, shiftFor } from "@/lib/attendance/service";
import { writeAudit } from "@/lib/audit";
import { notifyUsers } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { getBalances, lockedOn, onFullLeave } from "@/lib/requests";
import { recordLeaveDay } from "@/lib/actions/requests";
import { actionUser, canReachEmployee, Forbidden, hasPermission, scopeEmployeeIds } from "@/lib/session";
import { STATUS_META } from "@/lib/status";
import { dbToYmd, formatDate, formatHhmm, formatTime, istAt, istDate, istMinutes, minutesToHhmm, monthLabel, weekdayOf, ymdToDb } from "@/lib/time";
import { bulkMarkSchema, musterDeleteSchema, musterEditSchema, type BulkMarkInput, type MusterDeleteInput, type MusterEditInput } from "@/lib/validations/muster";

type Fail = { ok: false; error: string; field?: string };
const fail = (error: string, field?: string): Fail => ({ ok: false, error, field });

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The editable part of a record, as shown in the audit trail. */
interface Snapshot {
  punchIn: string | null;
  punchOut: string | null;
  statusOverride: AttendanceStatus | null;
  remarks: string | null;
  source: string;
  /** Branch office each punch counts at (left out where an edit doesn't touch it) */
  punchInBranchId?: number | null;
  punchOutBranchId?: number | null;
}

function snapshot(r: Pick<AttendanceRecord, "punchInAt" | "punchOutAt" | "statusOverride" | "remarks" | "source" | "punchInBranchId" | "punchOutBranchId">, date: string): Snapshot {
  return {
    punchIn: r.punchInAt ? minutesToHhmm(istMinutes(r.punchInAt, date)) : null,
    punchOut: r.punchOutAt ? minutesToHhmm(istMinutes(r.punchOutAt, date)) : null,
    statusOverride: r.statusOverride,
    remarks: r.remarks,
    source: r.source,
    punchInBranchId: r.punchInBranchId,
    punchOutBranchId: r.punchOutBranchId,
  };
}

const sameEdit = (a: Snapshot | null, b: Snapshot) =>
  !!a &&
  a.punchIn === b.punchIn &&
  a.punchOut === b.punchOut &&
  a.statusOverride === b.statusOverride &&
  (a.remarks ?? null) === (b.remarks ?? null) &&
  (b.punchInBranchId === undefined || (a.punchInBranchId ?? null) === b.punchInBranchId) &&
  (b.punchOutBranchId === undefined || (a.punchOutBranchId ?? null) === b.punchOutBranchId);

const STORAGE = path.join(process.cwd(), "storage");

/** Removes stored selfie files; a file already gone is fine. */
async function removeFiles(files: (string | null | undefined)[]) {
  await Promise.all(files.filter((f): f is string => !!f).map((f) => unlink(path.join(STORAGE, f)).catch(() => {})));
}

/** "Present · in 09:30 AM · out 06:30 PM" for the employee's notice. */
function describeDay(s: Snapshot): string {
  const status = s.statusOverride ? STATUS_META[s.statusOverride].label : "worked out from the punches";
  const times = [s.punchIn && `in ${formatHhmm(s.punchIn)}`, s.punchOut && `out ${formatHhmm(s.punchOut)}`].filter(Boolean).join(" · ");
  return [`Status: ${status}`, times].filter(Boolean).join(" · ");
}

/** Tells people HR changed their attendance: what it is now, who did it and why. Never fails the edit. */
async function tellEmployees(employeeIds: number[], date: string, by: string, after: Snapshot, reason: string | null | undefined, bellOnly: boolean) {
  try {
    const users = await prisma.employee.findMany({ where: { id: { in: employeeIds }, userId: { not: null } }, select: { userId: true } });
    await notifyUsers(
      users.map((u) => u.userId!),
      {
        title: `Your attendance for ${formatDate(date)} was updated`,
        body: `${by} changed it. ${describeDay(after)}.${reason ? ` Reason: ${reason}` : ""} If something looks wrong, ask for a punch fix or talk to HR.`,
        link: `/attendance?month=${date.slice(0, 7)}`,
        bellOnly,
      },
    );
  } catch (e) {
    console.error("attendance change notice failed", e);
  }
}

function revalidate() {
  revalidatePath("/muster");
  revalidatePath("/reports");
  revalidatePath("/attendance");
  revalidatePath("/dashboard");
}

/** Whether a date can be edited for an employee: not upcoming, inside employment. */
function editBlock(date: string, joining: string, exit: string | null): string | null {
  if (date > istDate()) return "Upcoming days can't be edited.";
  if (date < joining) return `Before their joining date (${formatDate(joining)}).`;
  if (exit && date > exit) return `After their exit date (${formatDate(exit)}).`;
  return null;
}

// ---------------------------------------------------------------------------
// Day detail (read)
// ---------------------------------------------------------------------------

const FIELD_LABEL: Record<string, string> = {
  punchIn: "Punch in",
  punchOut: "Punch out",
  statusOverride: "Status",
  status: "Status",
  remarks: "Remarks",
  source: "Source",
  punchInBranchId: "Punch-in branch",
  punchOutBranchId: "Punch-out branch",
  locationCleared: "Locations",
  selfiesCleared: "Selfies",
};

/** Audit keys that only describe the day, never a change. */
const CONTEXT_KEYS = new Set(["source", "employeeId", "date"]);

function showValue(field: string, v: unknown, branchName: (id: number) => string): string {
  if (field === "locationCleared" || field === "selfiesCleared") return v ? "Cleared" : "Kept";
  if (v === null || v === undefined || v === "") return field === "statusOverride" ? "Automatic" : "—";
  if ((field === "punchInBranchId" || field === "punchOutBranchId") && typeof v === "number") return branchName(v);
  if ((field === "punchIn" || field === "punchOut") && typeof v === "string") {
    if (/^\d{2}:\d{2}$/.test(v)) return formatHhmm(v);
    if (!Number.isNaN(Date.parse(v))) return formatTime(v);
  }
  if ((field === "statusOverride" || field === "status") && typeof v === "string" && v in STATUS_META) return STATUS_META[v as AttendanceStatus].label;
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export interface AuditItem {
  id: number;
  when: string;
  actor: string;
  action: string;
  reason: string | null;
  changes: { field: string; before: string; after: string }[];
}

export interface DayDetail {
  employee: { id: number; name: string; code: string; department: string | null };
  date: string;
  status: AttendanceStatus | null;
  flags: string[];
  workedMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  holiday: string | null;
  weeklyOff: boolean;
  shift: { start: number; end: number } | null;
  record: {
    id: number;
    punchIn: string | null;
    punchOut: string | null;
    inLocation: { lat: number; lng: number; accuracy: number | null } | null;
    outLocation: { lat: number; lng: number; accuracy: number | null } | null;
    inSelfie: string | null;
    outSelfie: string | null;
    statusOverride: AttendanceStatus | null;
    source: string;
    remarks: string | null;
    updated: string;
    punchInBranchId: number | null;
    punchOutBranchId: number | null;
  } | null;
  requests: { type: string; detail: string }[];
  audit: AuditItem[];
  editBlock: string | null;
  /** Branches a punch can be counted at (for the editor) */
  branches: { id: number; name: string }[];
  /** An approved full-day leave covers the day (a status set by hand wins over it) */
  onLeave: boolean;
  /** Leave types HR can mark the day against, with what's left that year */
  leaveTypes: { id: number; name: string; available: number; isPaid: boolean }[];
}

function changesOf(before: unknown, after: unknown, branchName: (id: number) => string): AuditItem["changes"] {
  const b = (before && typeof before === "object" ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === "object" ? after : {}) as Record<string, unknown>;
  // A deleted day lists what was removed.
  if (after == null) {
    return Object.keys(b)
      .filter((k) => !CONTEXT_KEYS.has(k) && b[k] !== null && b[k] !== undefined && b[k] !== "")
      .map((k) => ({ field: FIELD_LABEL[k] ?? k, before: showValue(k, b[k], branchName), after: "Deleted" }));
  }
  // An edit lists only what it changed (fields it didn't touch are left out of its "after").
  return Object.keys(a)
    .filter((k) => !CONTEXT_KEYS.has(k) && JSON.stringify(b[k] ?? null) !== JSON.stringify(a[k] ?? null))
    .map((k) => ({ field: FIELD_LABEL[k] ?? k, before: showValue(k, b[k], branchName), after: showValue(k, a[k], branchName) }));
}

/** Everything the muster side sheet shows for one employee-day, including its audit trail. */
export async function getMusterDay(employeeId: number, date: string): Promise<{ ok: true; day: DayDetail } | Fail> {
  try {
    const actor = await actionUser("attendance.view");
    const id = z.number().int().positive().parse(employeeId);
    const d = ymd.parse(date);
    if (!(await canReachEmployee(actor, id))) return fail("Employee not found.");
    const emp = await prisma.employee.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, fullName: true, code: true, joiningDate: true, exitDate: true, department: { select: { name: true } } },
    });
    if (!emp) return fail("Employee not found.");

    const ctx = await loadContext([id], d, d);
    const view = computeFromContext(ctx, id, d);
    const r = view.record;
    const [audit, requests, balances, branches] = await Promise.all([
      prisma.auditLog.findMany({
        where: {
          entity: "AttendanceRecord",
          OR: [
            ...(r ? [{ entityId: String(r.id) }] : []),
            // Records deleted from this day (their history went with them; the deletion is kept).
            { action: "DELETE", AND: [{ before: { path: "$.employeeId", equals: id } }, { before: { path: "$.date", equals: d } }] },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { actor: { select: { name: true, username: true, employee: { select: { fullName: true } } } } },
      }),
      prisma.attendanceRequest.findMany({
        where: { employeeId: id, status: { in: ["APPROVED", "CANCEL_REQUESTED"] }, fromDate: { lte: ymdToDb(d) }, toDate: { gte: ymdToDb(d) } },
        include: { leaveType: { select: { name: true } } },
      }),
      hasPermission(actor, "attendance.edit") ? getBalances(id, Number(d.slice(0, 4))) : [],
      prisma.branch.findMany({ orderBy: [{ isMain: "desc" }, { name: "asc" }], select: { id: true, name: true, active: true } }),
    ]);
    const branchNames = new Map(branches.map((b) => [b.id, b.name]));
    const branchName = (bid: number) => branchNames.get(bid) ?? "A deleted branch";
    const onLeave = requests.some((q) => q.type === "LEAVE" && !q.halfDay);

    const loc = (lat: Prisma.Decimal | null, lng: Prisma.Decimal | null, accuracy: number | null) =>
      lat !== null && lng !== null ? { lat: Number(lat), lng: Number(lng), accuracy } : null;
    const hhmm = (t: Date | null) => (t ? minutesToHhmm(istMinutes(t, d)) : null);

    return {
      ok: true,
      day: {
        employee: { id: emp.id, name: emp.fullName, code: emp.code, department: emp.department?.name ?? null },
        date: d,
        status: view.status,
        flags: view.flags,
        workedMinutes: view.workedMinutes,
        lateMinutes: view.lateMinutes,
        earlyLeaveMinutes: view.earlyLeaveMinutes,
        overtimeMinutes: view.overtimeMinutes,
        holiday: view.holiday,
        weeklyOff: view.weeklyOff,
        shift: view.timing ? { start: view.timing.start, end: view.timing.end } : null,
        record: r
          ? {
              id: r.id,
              punchIn: hhmm(r.punchInAt),
              punchOut: hhmm(r.punchOutAt),
              inLocation: loc(r.punchInLat, r.punchInLng, r.punchInAccuracy),
              outLocation: loc(r.punchOutLat, r.punchOutLng, r.punchOutAccuracy),
              inSelfie: r.punchInSelfie ? `/api/files/${r.punchInSelfie}` : null,
              outSelfie: r.punchOutSelfie ? `/api/files/${r.punchOutSelfie}` : null,
              statusOverride: r.statusOverride,
              source: r.source,
              remarks: r.remarks,
              updated: `${formatDate(istDate(r.updatedAt))}, ${formatTime(r.updatedAt)}`,
              punchInBranchId: r.punchInBranchId,
              punchOutBranchId: r.punchOutBranchId,
            }
          : null,
        branches: branches.filter((b) => b.active || b.id === r?.punchInBranchId || b.id === r?.punchOutBranchId).map((b) => ({ id: b.id, name: b.name })),
        onLeave,
        requests: requests.map((q) => ({
          type: q.type,
          detail: [q.leaveType?.name, q.halfDay ? `${q.halfDay === "FIRST" ? "first" : "second"} half` : null, q.startTime && q.endTime ? `${formatHhmm(q.startTime)} – ${formatHhmm(q.endTime)}` : null]
            .filter(Boolean)
            .join(" · "),
        })),
        audit: audit.map((a) => ({
          id: a.id,
          when: `${formatDate(istDate(a.createdAt))}, ${formatTime(a.createdAt)}`,
          actor: a.actor?.employee?.fullName ?? (a.actor?.name || a.actor?.username) ?? "System",
          action: a.action,
          reason: a.reason,
          changes: changesOf(a.before, a.after, branchName),
        })),
        leaveTypes: balances.map((b) => ({ id: b.leaveTypeId, name: b.name, available: b.available, isPaid: b.isPaid })),
        editBlock: hasPermission(actor, "attendance.edit")
          ? editBlock(d, dbToYmd(emp.joiningDate), emp.exitDate ? dbToYmd(emp.exitDate) : null)
          : "You can view this day but not change it.",
      },
    };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("getMusterDay failed", err);
    return fail("Could not load this day. Try again.");
  }
}

// ---------------------------------------------------------------------------
// Edit one day
// ---------------------------------------------------------------------------

export async function saveMusterDay(input: MusterEditInput): Promise<{ ok: true; message: string } | Fail> {
  try {
    const actor = await actionUser("attendance.edit");
    const parsed = musterEditSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    if (!(await canReachEmployee(actor, v.employeeId))) throw new Forbidden("That employee is outside your team.");
    if (!actor.isSuperAdmin && v.employeeId === actor.employeeId) throw new Forbidden("You can't change your own attendance. Ask HR or your manager, or send a punch fix request.");

    const emp = await prisma.employee.findFirst({ where: { id: v.employeeId, deletedAt: null }, select: { fullName: true, joiningDate: true, exitDate: true } });
    if (!emp) return fail("Employee not found.");
    const block = editBlock(v.date, dbToYmd(emp.joiningDate), emp.exitDate ? dbToYmd(emp.exitDate) : null);
    if (block) return fail(block);
    // A locked payroll month is final: its days can't change until the month is unlocked (a Super Admin may still correct them).
    if (!actor.isSuperAdmin && (await lockedOn([v.employeeId], v.date)).size) return fail(`Payroll for ${monthLabel(v.date.slice(0, 7))} is locked, so this day can't change. Unlock the month in Payroll first.`);
    // A status set by hand wins over an approved leave; the leave itself (and its balance) stays as it is.
    const overLeave = v.status !== "AUTO" && v.status !== "LEAVE" && (await onFullLeave([v.employeeId], v.date)).size > 0;
    for (const bid of [v.punchInBranchId, v.punchOutBranchId]) {
      if (bid && !(await prisma.branch.findUnique({ where: { id: bid }, select: { id: true } }))) return fail("That branch no longer exists. Reload and pick another.", bid === v.punchInBranchId ? "punchInBranchId" : "punchOutBranchId");
    }

    const existing = await prisma.attendanceRecord.findUnique({ where: { employeeId_date: { employeeId: v.employeeId, date: ymdToDb(v.date) } } });
    const before = existing ? snapshot(existing, v.date) : null;
    const clearLocation = !!v.clearLocation && !!existing && [existing.punchInLat, existing.punchOutLat].some((x) => x !== null);
    const clearSelfies = !!v.clearSelfies && !!existing && [existing.punchInSelfie, existing.punchOutSelfie].some((x) => !!x);
    // Leave is recorded as an approved leave request (it comes out of the balance and is paid by its
    // type), not as a bare status: the status itself goes back to automatic.
    const onLeave = v.status === "LEAVE";
    if (onLeave) {
      const leave = await recordLeaveDay({ employeeId: v.employeeId, date: v.date, leaveTypeId: v.leaveTypeId!, halfDay: v.leaveHalf && v.leaveHalf !== "NONE" ? v.leaveHalf : null, reason: v.reason });
      if (!leave.ok) return fail(leave.error, "leaveTypeId");
    }
    const after: Snapshot = {
      punchIn: v.punchIn || null,
      punchOut: v.punchOut || null,
      statusOverride: v.status === "AUTO" || onLeave ? null : v.status,
      remarks: v.remarks || null,
      source: "MANUAL",
      punchInBranchId: v.punchInBranchId === undefined ? (existing?.punchInBranchId ?? null) : v.punchInBranchId,
      punchOutBranchId: v.punchOutBranchId === undefined ? (existing?.punchOutBranchId ?? null) : v.punchOutBranchId,
    };
    if ((sameEdit(before, after) && !clearLocation && !clearSelfies) || (onLeave && !existing && !after.punchIn && !after.remarks)) {
      if (!onLeave) return fail("Nothing changed.");
      await recomputeDay(v.employeeId, v.date);
      revalidate();
      return { ok: true, message: `${emp.fullName} marked on leave for ${formatDate(v.date)}, taken from the leave balance` };
    }

    const data = {
      punchInAt: after.punchIn ? istAt(v.date, after.punchIn) : null,
      punchOutAt: after.punchOut ? istAt(v.date, after.punchOut) : null,
      statusOverride: after.statusOverride,
      remarks: after.remarks,
      source: "MANUAL" as const,
      punchInBranchId: after.punchInBranchId ?? null,
      punchOutBranchId: after.punchOutBranchId ?? null,
      ...(clearLocation && { punchInLat: null, punchInLng: null, punchInAccuracy: null, punchOutLat: null, punchOutLng: null, punchOutAccuracy: null }),
      ...(clearSelfies && { punchInSelfie: null, punchOutSelfie: null }),
    };
    const extras = { ...(clearLocation && { locationCleared: true }), ...(clearSelfies && { selfiesCleared: true }) };
    await prisma.$transaction(async (tx) => {
      const rec = await tx.attendanceRecord.upsert({
        where: { employeeId_date: { employeeId: v.employeeId, date: ymdToDb(v.date) } },
        create: { employeeId: v.employeeId, date: ymdToDb(v.date), ...data },
        update: data,
      });
      await writeAudit({ actorId: actor.id, action: existing ? "UPDATE" : "CREATE", entity: "AttendanceRecord", entityId: rec.id, before, after: { ...after, ...extras }, reason: v.reason }, tx);
    });
    if (clearSelfies) await removeFiles([existing?.punchInSelfie, existing?.punchOutSelfie]);
    await recomputeDay(v.employeeId, v.date);
    revalidate();
    await tellEmployees([v.employeeId], v.date, actor.name, after, v.reason, false);
    const leaveNote = overLeave ? ". The approved leave stays on record and in the balance; cancel it under Requests to give the day back" : "";
    return { ok: true, message: `Saved ${emp.fullName}, ${formatDate(v.date)}${leaveNote}` };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("saveMusterDay failed", err);
    return fail("Could not save the change. Try again.");
  }
}

// ---------------------------------------------------------------------------
// Delete one day's record
// ---------------------------------------------------------------------------

/**
 * Removes the stored record of one employee-day (punches, status set by hand, remarks, location,
 * selfies). The day is then worked out again as if nobody had punched: absent on a working day,
 * holiday or weekly off on those, leave when an approved leave covers it.
 */
export async function deleteMusterDay(input: MusterDeleteInput): Promise<{ ok: true; message: string } | Fail> {
  try {
    const actor = await actionUser("attendance.edit");
    const parsed = musterDeleteSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    if (!(await canReachEmployee(actor, v.employeeId))) throw new Forbidden("That employee is outside your team.");
    if (!actor.isSuperAdmin && v.employeeId === actor.employeeId) throw new Forbidden("You can't change your own attendance. Ask HR or your manager, or send a punch fix request.");

    const emp = await prisma.employee.findFirst({ where: { id: v.employeeId, deletedAt: null }, select: { fullName: true } });
    if (!emp) return fail("Employee not found.");
    if (!actor.isSuperAdmin && (await lockedOn([v.employeeId], v.date)).size) return fail(`Payroll for ${monthLabel(v.date.slice(0, 7))} is locked, so this day can't change. Unlock the month in Payroll first.`);
    const rec = await prisma.attendanceRecord.findUnique({ where: { employeeId_date: { employeeId: v.employeeId, date: ymdToDb(v.date) } } });
    if (!rec) return fail("There is nothing stored for this day.");

    const before = { employeeId: v.employeeId, date: v.date, ...snapshot(rec, v.date), status: rec.status };
    await prisma.$transaction(async (tx) => {
      // An Excel import's undo list must not point at a record that is gone.
      await tx.importChange.deleteMany({ where: { recordId: rec.id } });
      await tx.attendanceRecord.delete({ where: { id: rec.id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "AttendanceRecord", entityId: rec.id, before, reason: v.reason || null }, tx);
    });
    await removeFiles([rec.punchInSelfie, rec.punchOutSelfie]);
    // Past days get their worked-out status stored again; today and upcoming days stay open.
    const fresh = v.date <= istDate() ? await recomputeDay(v.employeeId, v.date) : null;
    revalidate();
    const now = fresh?.status ? STATUS_META[fresh.status].label.toLowerCase() : null;
    await tellEmployees([v.employeeId], v.date, actor.name, { punchIn: null, punchOut: null, statusOverride: null, remarks: null, source: "MANUAL" }, v.reason, false);
    return { ok: true, message: `${formatDate(v.date)} cleared for ${emp.fullName}${now ? `. The day now counts as ${now}` : ""}` };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("deleteMusterDay failed", err);
    return fail("Could not delete this day. Try again.");
  }
}

// ---------------------------------------------------------------------------
// Bulk mark
// ---------------------------------------------------------------------------

export async function bulkMark(input: BulkMarkInput): Promise<{ ok: true; message: string; changed: number; skipped: string[] } | Fail> {
  try {
    const actor = await actionUser("attendance.edit");
    const parsed = bulkMarkSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    // "Everyone" means everyone in the actor's reach; hand-picked people must all be in it.
    const reach = await scopeEmployeeIds(actor);
    if (reach && v.scope === "SELECTED" && v.employeeIds.some((id) => !reach.includes(id))) throw new Forbidden("Some of the selected people are outside your team.");
    // Your own attendance goes through a request like everyone else's (Super Admins excepted).
    const self = !actor.isSuperAdmin && actor.employeeId ? actor.employeeId : null;
    if (self && v.scope === "SELECTED" && v.employeeIds.includes(self)) throw new Forbidden("You can't change your own attendance. Ask HR or your manager, or send a punch fix request.");
    if (v.date > istDate()) return fail("Upcoming days can't be marked.", "date");

    const day = ymdToDb(v.date);
    let employed = await prisma.employee.findMany({
      where: {
        deletedAt: null,
        joiningDate: { lte: day },
        OR: [{ exitDate: null }, { exitDate: { gte: day } }],
        ...(v.scope === "SELECTED" ? { id: { in: v.employeeIds } } : reach ? { id: { in: reach } } : {}),
        ...(self ? { NOT: { id: self } } : {}),
      },
      select: { id: true, fullName: true },
      orderBy: { fullName: "asc" },
    });
    const skipped: string[] = [];
    if (v.scope === "SELECTED" && employed.length < v.employeeIds.length) {
      const ok = new Set(employed.map((e) => e.id));
      const others = await prisma.employee.findMany({ where: { id: { in: v.employeeIds.filter((id) => !ok.has(id)) } }, select: { fullName: true } });
      skipped.push(...others.map((e) => `${e.fullName} (not employed that day)`));
    }
    if (!employed.length) return fail("No one selected was employed on that date.", "employeeIds");

    // A locked payroll month is final for the people paid in it (a Super Admin may still correct it).
    const locked = actor.isSuperAdmin ? new Set<number>() : await lockedOn(employed.map((e) => e.id), v.date);
    if (locked.size) {
      for (const e of employed) if (locked.has(e.id)) skipped.push(`${e.fullName} (payroll for ${monthLabel(v.date.slice(0, 7))} is locked)`);
      employed = employed.filter((e) => !locked.has(e.id));
    }
    // A status set by hand wins over an approved leave; the leave (and its balance) stays as it is.
    const onLeaveCount = v.action !== "LEAVE" && v.action !== "PRESENT_SHIFT" ? (await onFullLeave(employed.map((e) => e.id), v.date)).size : 0;
    if (!employed.length) return fail(`No one could be marked: ${skipped.join(", ")}.`, "employeeIds");

    // Leave: an approved leave for each person out of the chosen type's balance (see saveMusterDay).
    if (v.action === "LEAVE") {
      let marked = 0;
      for (const e of employed) {
        const res = await recordLeaveDay({ employeeId: e.id, date: v.date, leaveTypeId: v.leaveTypeId!, halfDay: null, reason: v.reason });
        if (!res.ok) {
          skipped.push(`${e.fullName} (${res.error.replace(/\.$/, "")})`);
          continue;
        }
        marked++;
        // A status set by hand earlier would hide the leave: back to automatic.
        const rec = await prisma.attendanceRecord.findUnique({ where: { employeeId_date: { employeeId: e.id, date: day } } });
        if (rec?.statusOverride) {
          const before = snapshot(rec, v.date);
          await prisma.$transaction(async (tx) => {
            await tx.attendanceRecord.update({ where: { id: rec.id }, data: { statusOverride: null } });
            await writeAudit({ actorId: actor.id, action: "BULK_MARK", entity: "AttendanceRecord", entityId: rec.id, before, after: { ...before, statusOverride: null }, reason: v.reason }, tx);
          });
          await recomputeDay(e.id, v.date);
        }
      }
      revalidate();
      const parts = [`${marked} ${marked === 1 ? "person" : "people"} marked on leave on ${formatDate(v.date)}, taken from their leave balance`];
      if (skipped.length) parts.push(`${skipped.length} skipped`);
      return { ok: true, message: parts.join(" · "), changed: marked, skipped };
    }

    const ids = employed.map((e) => e.id);
    const ctx = await loadContext(ids, v.date, v.date);
    const records = new Map((await prisma.attendanceRecord.findMany({ where: { employeeId: { in: ids }, date: day } })).map((r) => [r.employeeId, r]));

    type Plan = { id: number; existing: AttendanceRecord | null; before: Snapshot | null; after: Snapshot };
    const plans: Plan[] = [];
    let unchanged = 0;
    for (const e of employed) {
      const existing = records.get(e.id) ?? null;
      const before = existing ? snapshot(existing, v.date) : null;
      let after: Snapshot;
      if (v.action === "PRESENT_SHIFT") {
        const shift = shiftFor(ctx, e.id, v.date);
        const timing = shift?.days.find((x) => x.weekday === weekdayOf(v.date));
        if (!timing) {
          skipped.push(`${e.fullName} (no shift timing that day)`);
          continue;
        }
        // Punches that exist are kept; only the missing ones get the shift times.
        after = { punchIn: before?.punchIn ?? timing.startTime, punchOut: before?.punchOut ?? timing.endTime, statusOverride: null, remarks: before?.remarks ?? null, source: "MANUAL" };
      } else {
        after = { punchIn: before?.punchIn ?? null, punchOut: before?.punchOut ?? null, statusOverride: v.action, remarks: before?.remarks ?? null, source: "MANUAL" };
      }
      if (sameEdit(before, after)) {
        unchanged++;
        continue;
      }
      plans.push({ id: e.id, existing, before, after });
    }

    if (plans.length) {
      await prisma.$transaction(
        async (tx) => {
          for (const p of plans) {
            const data = {
              punchInAt: p.after.punchIn ? istAt(v.date, p.after.punchIn) : null,
              punchOutAt: p.after.punchOut ? istAt(v.date, p.after.punchOut) : null,
              statusOverride: p.after.statusOverride,
              source: "MANUAL" as const,
            };
            const rec = await tx.attendanceRecord.upsert({
              where: { employeeId_date: { employeeId: p.id, date: day } },
              create: { employeeId: p.id, date: day, ...data },
              update: data,
            });
            await writeAudit({ actorId: actor.id, action: "BULK_MARK", entity: "AttendanceRecord", entityId: rec.id, before: p.before, after: p.after, reason: v.reason }, tx);
          }
        },
        { timeout: 30_000 },
      );
      for (const p of plans) await recomputeDay(p.id, v.date);
      revalidate();
      // Same change for everyone except kept punches; one bell notice each (no flood of emails).
      for (const p of plans) await tellEmployees([p.id], v.date, actor.name, p.after, v.reason, true);
    }

    const what = v.action === "PRESENT_SHIFT" ? "present with shift times" : STATUS_META[v.action].label.toLowerCase();
    const parts = [`${plans.length} ${plans.length === 1 ? "person" : "people"} marked ${what} on ${formatDate(v.date)}`];
    if (unchanged) parts.push(`${unchanged} already set`);
    if (skipped.length) parts.push(`${skipped.length} skipped`);
    if (onLeaveCount && plans.length) parts.push(`${onLeaveCount} had approved leave: it stays on record and in the balance`);
    return { ok: true, message: parts.join(" · "), changed: plans.length, skipped };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("bulkMark failed", err);
    return fail("Could not mark attendance. Nothing was changed.");
  }
}
