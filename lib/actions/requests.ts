"use server";

import { randomBytes } from "node:crypto";
import { loadAllocation, refreshCarryForward } from "@/lib/leave-allocation";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recomputeRange } from "@/lib/attendance/service";
import { writeAudit } from "@/lib/audit";
import { approversFor, recipientsFor } from "@/lib/access/recipients";
import { approverLevel, canDecideStep, isFirstStepApproval, nextStep, type ApprovalFlows, type NextStep } from "@/lib/approval-flow";
import { publish } from "@/lib/live-signal";
import { notifyUsers } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { leaveYearParts, lockedPayrollMonth, requestDetail, requestFormOptions, requestSummary, validateNewRequest, type RequestDetail, type RequestFormOptions } from "@/lib/requests";
import { actionUser, canReachEmployee, Forbidden, hasPermission, type SessionUser } from "@/lib/session";
import { getSetting } from "@/lib/settings";
import { dbToYmd, formatDate, istDate, monthLabel, ymdToDb } from "@/lib/time";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_TYPES,
  checkRegularization,
  decisionSchema,
  enteredNoticeTitle,
  fmtDays,
  normalizeRequest,
  REQUEST_TYPE_META,
  regularizedPunches,
  requestSchema,
  sniffAttachment,
  type DecisionInput,
  type NormalizedRequest,
  type SandwichRule,
} from "@/lib/validations/requests";

export type RequestResult = { ok: true; id: number; message: string; warning?: string } | { ok: false; error: string; field?: string };
export type DecisionResult = { ok: true; message: string; failed: { id: number; error: string }[] } | { ok: false; error: string };

const STORAGE = path.join(process.cwd(), "storage");
const fail = (error: string, field?: string) => ({ ok: false as const, error, field });

/** Refreshes the pages and tells open screens (lib/live.ts) whose requests changed. */
function revalidate(...employeeIds: number[]) {
  publish("requests", { employeeIds });
  revalidatePath("/requests");
  revalidatePath("/dashboard");
  revalidatePath("/attendance");
}

// ---- Shared: read and store a new request -----------------------------------

type Submission = { v: NormalizedRequest; days: number | null; warning?: string; sandwich?: SandwichRule; attachment: { bytes: Uint8Array; kind: "pdf" | "jpg" | "png" } | null };

/**
 * Parses FormData (`payload` = JSON matching requestSchema, optional `attachment` for leave)
 * and runs every business rule for `employeeId`. `who` = the employee's name when HR enters it.
 */
async function readSubmission(form: FormData, employeeId: number, who?: string): Promise<{ ok: true; s: Submission } | ReturnType<typeof fail>> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("payload") ?? ""));
  } catch {
    return fail("The form was incomplete. Try again.");
  }
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
  const v = normalizeRequest(parsed.data);

  const check = await validateNewRequest(employeeId, v, who);
  if (!check.ok) return fail(check.error, check.field);

  // Attachment (leave only): PDF / JPG / PNG up to 5 MB, verified by content.
  const file = form.get("attachment");
  let attachment: Submission["attachment"] = null;
  if (file instanceof File && file.size > 0) {
    if (v.type !== "LEAVE") return fail("Attachments are only for leave requests.", "attachment");
    if (file.size > ATTACHMENT_MAX_BYTES) return fail("The attachment must be 5 MB or smaller.", "attachment");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = sniffAttachment(bytes);
    if (!kind || !ATTACHMENT_TYPES[file.type]) return fail("Attach a PDF, JPG or PNG file.", "attachment");
    attachment = { bytes, kind };
  }
  return { ok: true, s: { v, days: check.days, warning: check.warning, sandwich: check.sandwich, attachment } };
}

async function storeAttachment(employeeId: number, a: NonNullable<Submission["attachment"]>): Promise<string> {
  const rel = `attachments/${employeeId}-${Date.now()}-${randomBytes(4).toString("hex")}.${a.kind}`;
  await mkdir(path.join(STORAGE, "attachments"), { recursive: true });
  await writeFile(path.join(STORAGE, rel), a.bytes);
  return rel;
}

const decideInclude = { leaveType: true, employee: { select: { userId: true, fullName: true, exitDate: true, deletedAt: true } } } satisfies Prisma.AttendanceRequestInclude;
type DecidableRequest = Prisma.AttendanceRequestGetPayload<{ include: typeof decideInclude }>;

/**
 * The rules again, inside the transaction and after holding the employee's row. Two requests sent
 * at the same moment are then checked one after the other, so together they can't pass a limit
 * (leave balance, permissions a month, clashing dates) that each passes alone.
 */
async function recheck(tx: Prisma.TransactionClient, employeeId: number, s: Submission, who?: string) {
  await tx.$queryRaw`SELECT id FROM Employee WHERE id = ${employeeId} FOR UPDATE`;
  const again = await validateNewRequest(employeeId, s.v, who);
  if (!again.ok) throw new Forbidden(again.error);
}

/** Inserts a PENDING request (and its CREATE audit row) inside the caller's transaction. */
async function insertRequest(
  tx: Prisma.TransactionClient,
  p: { actorId: number; employeeId: number; s: Submission; attachmentPath: string | null; enteredById: number | null },
): Promise<DecidableRequest> {
  const { v, days } = p.s;
  const r = await tx.attendanceRequest.create({
    data: {
      employeeId: p.employeeId,
      type: v.type,
      leaveTypeId: v.leaveTypeId,
      fromDate: ymdToDb(v.fromDate),
      toDate: ymdToDb(v.toDate),
      halfDay: v.halfDay,
      startTime: v.startTime,
      endTime: v.endTime,
      days: days === null ? null : new Prisma.Decimal(days),
      // The leave type's sandwich rule as it is now: attendance follows the same count as the balance.
      sandwichWeeklyOffs: p.s.sandwich?.weeklyOffs ?? false,
      sandwichHolidays: p.s.sandwich?.holidays ?? false,
      reason: v.reason,
      attachmentPath: p.attachmentPath,
      enteredById: p.enteredById,
    },
    include: decideInclude,
  });
  await writeAudit(
    {
      actorId: p.actorId,
      action: "CREATE",
      entity: "AttendanceRequest",
      entityId: r.id,
      after: { ...v, days, attachment: !!p.attachmentPath, ...(p.enteredById && { enteredFor: p.employeeId }) },
    },
    tx,
  );
  return r;
}

/** Tells whoever decides the request's current step (never `exceptUserId`) about a new request. */
async function notifyApprovers(r: DecidableRequest, s: Submission, exceptUserId: number, step: NextStep, enteredBy?: string) {
  const summary = requestSummary({ ...s.v, days: s.days, leaveType: r.leaveType });
  const approvers = await approversFor(r.employeeId, step, exceptUserId);
  const label = REQUEST_TYPE_META[s.v.type].label.toLowerCase();
  await notifyUsers(approvers, {
    title: enteredBy ? `New ${label} request for ${r.employee.fullName} (entered by ${enteredBy})` : `New ${label} request from ${r.employee.fullName}`,
    body: `${summary}\nReason: ${s.v.reason}`,
    link: `/requests?view=approvals&id=${r.id}`,
  }).catch((e) => console.error("notify failed", e));
}

// ---- Employee: submit -------------------------------------------------------

/**
 * Submits a request. FormData carries `payload` (JSON matching requestSchema) and an
 * optional `attachment` (leave only). Days, balance, caps and clashes are all re-checked here.
 */
export async function createRequest(form: FormData): Promise<RequestResult> {
  let savedFile: string | null = null;
  try {
    const actor = await actionUser();
    if (!actor.employeeId) return fail("Your sign-in isn't linked to an employee record.");
    const employeeId = actor.employeeId;
    const read = await readSubmission(form, employeeId);
    if (!read.ok) return read;
    const { s } = read;

    const flow = (await getSetting("approvals"))[s.v.type];
    const attachmentPath = s.attachment ? await storeAttachment(employeeId, s.attachment) : null;
    savedFile = attachmentPath;
    const { created, decided } = await prisma.$transaction(async (tx) => {
      await recheck(tx, employeeId, s);
      const created = await insertRequest(tx, { actorId: actor.id, employeeId, s, attachmentPath, enteredById: null });
      // "No approval needed": approved on entry (the limits were already checked above).
      const decided = flow === "AUTO" ? await applyDecision(tx, actor, created, "APPROVE", "", { auto: true }) : null;
      return { created, decided };
    });
    savedFile = null;

    if (decided) {
      await settle(decided, null);
      revalidate(employeeId);
      return { ok: true, id: created.id, message: `${REQUEST_TYPE_META[s.v.type].label} approved (no approval needed)`, warning: s.warning };
    }
    await notifyApprovers(created, s, actor.id, nextStep(flow, "PENDING", false));
    revalidate(employeeId);
    return { ok: true, id: created.id, message: "Request sent for approval", warning: s.warning };
  } catch (err) {
    if (savedFile) await unlink(path.join(STORAGE, savedFile)).catch(() => {});
    if (err instanceof Forbidden || err instanceof DecisionError) return fail(err.message);
    console.error("createRequest failed", err);
    return fail("Could not send the request. Try again.");
  }
}

// ---- HR / manager: record on an employee's behalf ----------------------------

const entrySchema = z.object({
  employeeId: z.coerce.number<number>().int().positive(),
  approve: z.enum(["0", "1"]).default("1"),
});

/** Who HR may enter requests for: someone else, in reach, with a live employee record. */
async function entryTarget(actor: SessionUser, employeeId: number) {
  if (employeeId === actor.employeeId) throw new Forbidden("That's you. Use New request for your own requests.");
  if (!(await canReachEmployee(actor, employeeId))) throw new Forbidden("That employee is outside your team.");
  const employee = await prisma.employee.findFirst({ where: { id: employeeId, deletedAt: null }, select: { id: true, fullName: true, code: true, userId: true } });
  if (!employee) throw new Forbidden("That employee wasn't found.");
  if (employee.userId === actor.id) throw new Forbidden("That's you. Use New request for your own requests.");
  return employee;
}

/**
 * HR / a manager records a request for an employee who asked in person ("I'll leave at 4 for
 * an hour"). FormData: `employeeId`, `approve` ("1" = approve now, the default; "0" = leave it
 * pending), plus `payload` and optional `attachment` exactly as createRequest. The same rules
 * run for that employee; approving goes through the same decision path as the approvals inbox.
 */
export async function createRequestForEmployee(form: FormData): Promise<RequestResult> {
  let savedFile: string | null = null;
  try {
    const actor = await actionUser("requests.approve");
    const entry = entrySchema.safeParse({ employeeId: form.get("employeeId"), approve: form.get("approve") ?? undefined });
    if (!entry.success) return fail("Pick an employee.", "employeeId");
    const employee = await entryTarget(actor, entry.data.employeeId);
    const approve = entry.data.approve === "1";

    const read = await readSubmission(form, employee.id, employee.fullName);
    if (!read.ok) return read;
    const { s } = read;

    // What "approve now" can do under the approval flow: approve outright, approve the team
    // lead's step (the request then waits for an admin), or nothing (an admin must decide).
    const flow = (await getSetting("approvals"))[s.v.type];
    const step = nextStep(flow, "PENDING", false);
    const level = approverLevel(actor);
    const mode: "final" | "first" | "none" =
      flow === "AUTO" ? "final" : !approve || !canDecideStep(step, level) ? "none" : isFirstStepApproval(step, level) ? "first" : "final";

    const attachmentPath = s.attachment ? await storeAttachment(employee.id, s.attachment) : null;
    savedFile = attachmentPath;
    const { created, decided } = await prisma.$transaction(async (tx) => {
      await recheck(tx, employee.id, s, employee.fullName);
      const created = await insertRequest(tx, { actorId: actor.id, employeeId: employee.id, s, attachmentPath, enteredById: actor.id });
      if (mode === "first") await applyFirstStep(tx, actor, created, "");
      const decided = mode === "final" ? await applyDecision(tx, actor, created, "APPROVE", "", { auto: flow === "AUTO" && !approve }) : null;
      return { created, decided };
    });
    savedFile = null;

    const summary = requestSummary({ ...s.v, days: s.days, leaveType: created.leaveType });
    const label = REQUEST_TYPE_META[s.v.type].label;
    const notice = {
      title: mode === "first" ? `${label} request approved by ${actor.name}, waiting for an admin` : enteredNoticeTitle(s.v.type, mode === "final"),
      body: `${summary}\nReason: ${s.v.reason}\nEntered by ${actor.name}`,
      link: "/requests",
    };
    if (decided) await settle(decided, notice);
    else {
      if (employee.userId) await notifyUsers([employee.userId], notice).catch((e) => console.error("notify failed", e));
      await notifyApprovers(created, s, actor.id, mode === "first" ? "ADMIN" : step, actor.name);
    }
    revalidate(created.employeeId);
    const message =
      mode === "final"
        ? `${label} recorded and approved for ${employee.fullName}`
        : mode === "first"
          ? `${label} recorded for ${employee.fullName} · sent to an admin for final approval`
          : approve
            ? `${label} recorded for ${employee.fullName} · an admin approves ${label.toLowerCase()} requests`
            : `${label} request recorded for ${employee.fullName}`;
    return { ok: true, id: created.id, message, warning: s.warning };
  } catch (err) {
    if (savedFile) await unlink(path.join(STORAGE, savedFile)).catch(() => {});
    if (err instanceof Forbidden || err instanceof DecisionError) return fail(err.message);
    console.error("createRequestForEmployee failed", err);
    return fail("Could not record the request. Try again.");
  }
}

/**
 * HR marking someone on leave from the muster: an approved leave request for that day, entered by
 * HR, so it comes out of the chosen leave type's balance and is paid (or not) like any other leave.
 * Needs the muster's edit permission and the person in reach (never yourself, Super Admins excepted).
 * Every leave rule applies (balance, clashes, closed payroll months).
 */
export async function recordLeaveDay(input: { employeeId: number; date: string; leaveTypeId: number; halfDay: "FIRST" | "SECOND" | null; reason: string }): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const input_ = z
    .object({ employeeId: z.number().int().positive(), date: z.string(), leaveTypeId: z.number().int().positive({ error: "Pick a leave type" }), halfDay: z.enum(["FIRST", "SECOND"]).nullable(), reason: z.string() })
    .safeParse(input);
  if (!input_.success) return { ok: false, error: input_.error.issues[0]!.message };
  const p = input_.data;
  let actor: SessionUser;
  try {
    actor = await actionUser("attendance.edit");
  } catch (err) {
    if (err instanceof Forbidden) return { ok: false, error: err.message };
    throw err;
  }
  if (!(await canReachEmployee(actor, p.employeeId))) return { ok: false, error: "That employee is outside your team." };
  if (!actor.isSuperAdmin && p.employeeId === actor.employeeId) return { ok: false, error: "You can't change your own attendance. Ask HR or your manager." };
  // Marking leave approves it on the spot, so only someone who may give the final approval for
  // leave under the approval flow can do it (Settings → Policies → Approval flow).
  const flow = (await getSetting("approvals")).LEAVE;
  if (flow !== "AUTO") {
    const step = nextStep(flow, "PENDING", false);
    const level = approverLevel(actor);
    if (!hasPermission(actor, "requests.approve") || !canDecideStep(step, level) || isFirstStepApproval(step, level)) {
      return { ok: false, error: "Leave needs an admin's approval here. Record it under Requests so it goes for approval, or ask an admin to mark it." };
    }
  }
  const emp = await prisma.employee.findFirst({ where: { id: p.employeeId, deletedAt: null }, select: { fullName: true } });
  if (!emp) return { ok: false, error: "Employee not found." };
  const name = emp.fullName;
  const parsed = requestSchema.safeParse({ type: "LEAVE", leaveTypeId: p.leaveTypeId, fromDate: p.date, toDate: p.date, halfDay: p.halfDay ?? "NONE", startTime: "", endTime: "", reason: p.reason });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message };
  const v = normalizeRequest(parsed.data);
  const check = await validateNewRequest(p.employeeId, v, name);
  if (!check.ok) return { ok: false, error: check.error };
  const s: Submission = { v, days: check.days, sandwich: check.sandwich, attachment: null };
  try {
    const { decided, created } = await prisma.$transaction(async (tx) => {
      await recheck(tx, p.employeeId, s, name);
      const created = await insertRequest(tx, { actorId: actor.id, employeeId: p.employeeId, s, attachmentPath: null, enteredById: actor.id });
      return { created, decided: await applyDecision(tx, actor, created, "APPROVE", `Marked on leave from the muster by ${actor.name}`) };
    });
    const summary = requestSummary({ ...v, days: s.days, leaveType: created.leaveType });
    await settle(decided, { title: enteredNoticeTitle("LEAVE", true), body: `${summary}\nReason: ${v.reason}\nEntered by ${actor.name}`, link: "/requests" });
    revalidate(p.employeeId);
    return { ok: true, message: `${name}: ${summary}, taken from the leave balance` };
  } catch (err) {
    if (err instanceof Forbidden || err instanceof DecisionError) return { ok: false, error: err.message };
    console.error("recordLeaveDay failed", err);
    return { ok: false, error: "Could not record the leave. Try again." };
  }
}

/** The "New request" form figures (balances, caps used, punches, clashes) for another employee. */
export async function loadEntryOptions(
  employeeId: number,
): Promise<{ ok: true; options: RequestFormOptions; employee: { id: number; name: string; code: string } } | { ok: false; error: string }> {
  try {
    const actor = await actionUser("requests.approve");
    z.number().int().positive().parse(employeeId);
    const employee = await entryTarget(actor, employeeId);
    const options = await requestFormOptions(employee.id);
    if (!options) return { ok: false, error: "That employee wasn't found." };
    return { ok: true, options, employee: { id: employee.id, name: employee.fullName, code: employee.code } };
  } catch (err) {
    if (err instanceof Forbidden) return { ok: false, error: err.message };
    console.error("loadEntryOptions failed", err);
    return { ok: false, error: "Could not load that employee." };
  }
}

// ---- Employee: cancel -------------------------------------------------------

async function ownRequest(actor: SessionUser, id: number) {
  z.number().int().positive().parse(id);
  const r = await prisma.attendanceRequest.findUnique({ where: { id } });
  if (!r || !actor.employeeId || r.employeeId !== actor.employeeId) throw new Forbidden("That request isn't yours.");
  return r;
}

/** Withdraws a request that is still waiting for a decision. */
export async function cancelRequest(id: number): Promise<RequestResult> {
  try {
    const actor = await actionUser();
    const r = await ownRequest(actor, id);
    if (r.status !== "PENDING") return fail("Only a pending request can be withdrawn.");
    await prisma.$transaction(async (tx) => {
      const res = await tx.attendanceRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "CANCELLED" } });
      if (res.count !== 1) throw new Forbidden("This request was decided in the meantime. Refresh the page.");
      await writeAudit({ actorId: actor.id, action: "CANCEL", entity: "AttendanceRequest", entityId: id, before: { status: "PENDING" }, after: { status: "CANCELLED" } }, tx);
    });
    revalidate(r.employeeId);
    // Approvers saw it arrive, so tell them it's gone (it moves to their Cancelled tab).
    const withdrawn = await prisma.attendanceRequest.findUnique({ where: { id }, include: { leaveType: true, employee: { select: { fullName: true } } } });
    if (withdrawn) {
      const approvers = (await recipientsFor("requests.approve", withdrawn.employeeId)).filter((u) => u !== actor.id);
      await notifyUsers(approvers, {
        title: `${withdrawn.employee.fullName} withdrew a request`,
        body: requestSummary({ type: withdrawn.type, fromDate: dbToYmd(withdrawn.fromDate), toDate: dbToYmd(withdrawn.toDate), days: withdrawn.days === null ? null : Number(withdrawn.days), leaveType: withdrawn.leaveType }),
        link: `/requests?view=approvals&status=CANCELLED`,
      }).catch((e) => console.error("notify failed", e));
    }
    return { ok: true, id, message: "Request withdrawn" };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("cancelRequest failed", err);
    return fail("Could not withdraw the request. Try again.");
  }
}

/** Asks HR to cancel an approved request. It stays in force until HR approves the cancellation. */
export async function requestCancellation(id: number, reason: string): Promise<RequestResult> {
  try {
    const actor = await actionUser();
    const parsedReason = z.string().trim().min(3, "Say why (at least 3 characters)").max(500).safeParse(reason);
    if (!parsedReason.success) return fail(parsedReason.error.issues[0]!.message, "reason");
    const r = await ownRequest(actor, id);
    if (r.status !== "APPROVED") return fail("Only an approved request can be cancelled this way.");
    if (r.type === "REGULARIZATION") return fail("An approved regularization has already corrected the day. Ask HR to change it.");

    const updated = await prisma.$transaction(async (tx) => {
      const res = await tx.attendanceRequest.updateMany({ where: { id, status: "APPROVED" }, data: { status: "CANCEL_REQUESTED" } });
      if (res.count !== 1) throw new Forbidden("This request changed in the meantime. Refresh the page.");
      await writeAudit({ actorId: actor.id, action: "CANCEL_REQUEST", entity: "AttendanceRequest", entityId: id, before: { status: "APPROVED" }, after: { status: "CANCEL_REQUESTED" }, reason: parsedReason.data }, tx);
      return tx.attendanceRequest.findUniqueOrThrow({ where: { id }, include: { leaveType: true, employee: { select: { fullName: true } } } });
    });

    const flow = (await getSetting("approvals"))[r.type];
    const approvers = await approversFor(r.employeeId, nextStep(flow, "CANCEL_REQUESTED", false), actor.id);
    await notifyUsers(approvers, {
      title: `${updated.employee.fullName} wants to cancel an approved request`,
      body: `${requestSummary({ type: updated.type, fromDate: dbToYmd(updated.fromDate), toDate: dbToYmd(updated.toDate), days: updated.days === null ? null : Number(updated.days), leaveType: updated.leaveType })}\nReason: ${parsedReason.data}`,
      link: `/requests?view=approvals&id=${id}`,
    }).catch((e) => console.error("notify failed", e));
    revalidate(r.employeeId);
    return { ok: true, id, message: "Cancellation sent to HR" };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("requestCancellation failed", err);
    return fail("Could not send the cancellation. Try again.");
  }
}

// ---- Approver: decide -------------------------------------------------------

class DecisionError extends Error {}

type Decided = { employeeId: number; userId: number | null; from: string; to: string; title: string; body: string };
/** A team lead's approval of the first of two steps: the request now waits for an admin. */
type Forwarded = { id: number; employeeId: number; userId: number | null; name: string; label: string; summary: string };
type Outcome = { final: Decided } | { forwarded: Forwarded };

const summaryOf = (r: DecidableRequest) =>
  requestSummary({ type: r.type, fromDate: dbToYmd(r.fromDate), toDate: dbToYmd(r.toDate), days: r.days === null ? null : Number(r.days), leaveType: r.leaveType, startTime: r.startTime, endTime: r.endTime });

async function decideOne(actor: SessionUser, id: number, decision: "APPROVE" | "REJECT", comment: string, flows: ApprovalFlows): Promise<Outcome> {
  const r = await prisma.attendanceRequest.findUnique({ where: { id }, include: decideInclude });
  if (!r) throw new DecisionError("This request no longer exists.");
  // Approvers decide only for people in their reach, and never their own request (unless Super Admin).
  if (!(await canReachEmployee(actor, r.employeeId))) throw new DecisionError("That request is outside your team.");
  if (r.employee.userId === actor.id && !actor.isSuperAdmin) throw new DecisionError("You can't decide your own request.");
  if (r.status !== "PENDING" && r.status !== "CANCEL_REQUESTED") throw new DecisionError("Already decided.");
  // The approval flow decides who may act at this step (Settings → Policies → Approval flow).
  const step = nextStep(flows[r.type], r.status, !!r.firstApprovedAt);
  const level = approverLevel(actor);
  const label = REQUEST_TYPE_META[r.type].label;
  if (!canDecideStep(step, level)) {
    throw new DecisionError(r.firstApprovedAt ? "Approved by the team lead already. It's waiting for an admin." : `Only an admin can decide ${label.toLowerCase()} requests.`);
  }
  if (decision === "REJECT" && comment.length < 3) throw new DecisionError("Add a comment saying why it's rejected.");
  if (decision === "APPROVE" && isFirstStepApproval(step, level)) {
    await prisma.$transaction((tx) => applyFirstStep(tx, actor, r, comment));
    return { forwarded: { id: r.id, employeeId: r.employeeId, userId: r.employee.userId, name: r.employee.fullName, label, summary: summaryOf(r) } };
  }
  return { final: await prisma.$transaction((tx) => applyDecision(tx, actor, r, decision, comment)) };
}

/** Records the team lead's approval (first of two steps); the request stays PENDING for an admin. */
async function applyFirstStep(tx: Prisma.TransactionClient, actor: SessionUser, r: DecidableRequest, comment: string) {
  const res = await tx.attendanceRequest.updateMany({
    where: { id: r.id, status: "PENDING", firstApprovedAt: null },
    data: { firstApproverId: actor.id, firstApprovedAt: new Date(), firstComment: comment || null },
  });
  if (res.count !== 1) throw new DecisionError("Someone else decided this request in the meantime.");
  await writeAudit(
    { actorId: actor.id, action: "APPROVE_STEP", entity: "AttendanceRequest", entityId: r.id, before: { status: "PENDING" }, after: { status: "PENDING", waitingFor: "admin" }, reason: comment || null },
    tx,
  );
}

/**
 * Takes one year's share of a leave from that year's balance: the stored row, or the planned one
 * (custom quota + carry forward) if the year has none yet. Paid leave can't go past what's left.
 */
async function chargeLeave(
  tx: Prisma.TransactionClient,
  employeeId: number,
  leaveTypeId: number,
  type: { name: string; isPaid: boolean },
  part: { year: number; days: number },
  named: boolean,
) {
  const { year, days } = part;
  const where = named ? ` in ${year}` : "";
  const alloc = await loadAllocation(tx, [employeeId], year);
  const bal = alloc.figures(employeeId, leaveTypeId);
  const left = bal.allotted + bal.carriedForward - bal.used;
  if (type.isPaid && days > left + 1e-9) throw new DecisionError(`Not enough ${type.name} left${where} (${fmtDays(Math.max(left, 0))}).`);
  await tx.leaveBalance.upsert({
    where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
    create: { employeeId, leaveTypeId, year, allotted: bal.allotted, carriedForward: bal.carriedForward, used: days },
    update: { used: { increment: days } },
  });
  // Next year's carry forward follows what is left this year.
  await refreshCarryForward(tx, employeeId, leaveTypeId, year);
  // Read back with a lock: two approvals at the same moment can each fit alone but not together.
  if (type.isPaid) {
    const [row] = await tx.$queryRaw<{ used: unknown; allotted: unknown; carriedForward: unknown }[]>`SELECT used, allotted, carriedForward FROM LeaveBalance WHERE employeeId = ${employeeId} AND leaveTypeId = ${leaveTypeId} AND year = ${year} FOR UPDATE`;
    if (row && Number(row.used) > Number(row.allotted) + Number(row.carriedForward) + 1e-9) throw new DecisionError(`Not enough ${type.name} left${where}.`);
  }
}

/**
 * Gives a cancelled leave's days back, latest year first. A year never goes below zero used: what it
 * doesn't hold goes back to the year before (a leave across the new year approved before the
 * split was charged wholly to its first year).
 */
async function refundLeave(tx: Prisma.TransactionClient, employeeId: number, leaveTypeId: number, parts: { year: number; days: number }[]) {
  let carry = 0;
  for (const part of [...parts].reverse()) {
    const want = part.days + carry;
    const row = await tx.leaveBalance.findUnique({ where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year: part.year } }, select: { used: true } });
    const back = Math.min(want, Math.max(0, Number(row?.used ?? 0)));
    if (back > 0) {
      await tx.leaveBalance.update({ where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year: part.year } }, data: { used: { decrement: back } } });
      await refreshCarryForward(tx, employeeId, leaveTypeId, part.year);
    }
    carry = Math.round((want - back) * 10) / 10;
  }
}

/**
 * The decision itself, inside the caller's transaction: status (guarded against a second
 * approver), leave balance, regularized punches and the audit rows. Shared by the approvals
 * inbox and by HR recording a request that is approved on the spot.
 */
async function applyDecision(
  tx: Prisma.TransactionClient,
  actor: SessionUser,
  r: DecidableRequest,
  decision: "APPROVE" | "REJECT",
  comment: string,
  opts: { auto?: boolean } = {},
): Promise<Decided> {
  // "No approval needed": no approver is named, and the comment says why.
  if (opts.auto) comment = "Approved automatically: this request type needs no approval.";
  const id = r.id;
  const from = dbToYmd(r.fromDate);
  const to = dbToYmd(r.toDate);
  const days = r.days === null ? 0 : Number(r.days);
  const cancelling = r.status === "CANCEL_REQUESTED";
  const next = cancelling ? (decision === "APPROVE" ? "CANCELLED" : "APPROVED") : decision === "APPROVE" ? "APPROVED" : "REJECTED";
  const summary = requestSummary({ type: r.type, fromDate: from, toDate: to, days: r.days === null ? null : days, leaveType: r.leaveType, startTime: r.startTime, endTime: r.endTime });

  // Guard against two approvers deciding at once.
  const res = await tx.attendanceRequest.updateMany({
    where: { id, status: r.status },
    data: { status: next, approverId: opts.auto ? null : actor.id, decidedAt: new Date(), decisionComment: comment || null },
  });
  if (res.count !== 1) throw new DecisionError("Someone else decided this request in the meantime.");

  // A closed payroll month is final: approving (or cancelling) would change paid days after the fact.
  if (decision === "APPROVE") {
    const locked = await lockedPayrollMonth(tx, r.employeeId, from, to);
    if (locked) throw new DecisionError(`Payroll for ${monthLabel(locked)} is already locked, so these days can't change now. Unlock that month first.`);
  }
  // Things may have changed since the request was sent: the person left, or the leave type was retired.
  if (decision === "APPROVE" && !cancelling) {
    if (r.employee.deletedAt) throw new DecisionError(`${r.employee.fullName} is no longer in the employee list.`);
    if (r.employee.exitDate && dbToYmd(r.employee.exitDate) < to) {
      throw new DecisionError(`${r.employee.fullName}'s last working day is ${formatDate(dbToYmd(r.employee.exitDate))}, before the end of this request. Reject it, or ask them to send it again for the right dates.`);
    }
    if (r.type === "LEAVE" && r.leaveType && !r.leaveType.isActive) throw new DecisionError(`${r.leaveType.name} is no longer in use. Reject this one and ask for another leave type.`);
  }

  if (r.type === "LEAVE" && r.leaveTypeId && days > 0 && decision === "APPROVE") {
    // Leave across the new year is charged to (and given back to) each year's balance.
    const parts = await leaveYearParts({ ...r, fromDate: from, toDate: to, days });
    if (!cancelling) {
      for (const part of parts) await chargeLeave(tx, r.employeeId, r.leaveTypeId, r.leaveType!, part, parts.length > 1);
    } else {
      await refundLeave(tx, r.employeeId, r.leaveTypeId, parts);
    }
  }

  if (r.type === "REGULARIZATION" && !cancelling && decision === "APPROVE") {
    const record = await tx.attendanceRecord.findUnique({ where: { employeeId_date: { employeeId: r.employeeId, date: r.fromDate } } });
    const v = { fromDate: from, startTime: r.startTime, endTime: r.endTime };
    const error = checkRegularization(record, v);
    if (error) throw new DecisionError(error);
    const punches = regularizedPunches(record, v);
    const after = await tx.attendanceRecord.upsert({
      where: { employeeId_date: { employeeId: r.employeeId, date: r.fromDate } },
      create: { employeeId: r.employeeId, date: r.fromDate, ...punches, source: "MANUAL", remarks: r.reason.slice(0, 500) },
      update: { ...punches, source: "MANUAL", remarks: r.reason.slice(0, 500) },
    });
    await writeAudit(
      {
        actorId: actor.id,
        action: "REGULARIZE",
        entity: "AttendanceRecord",
        entityId: after.id,
        before: record ? { punchInAt: record.punchInAt, punchOutAt: record.punchOutAt, source: record.source, remarks: record.remarks } : null,
        after: { punchInAt: after.punchInAt, punchOutAt: after.punchOutAt, source: after.source, requestId: id },
        reason: r.reason.slice(0, 500),
      },
      tx,
    );
  }

  await writeAudit(
    {
      actorId: actor.id,
      action: cancelling ? (decision === "APPROVE" ? "APPROVE_CANCEL" : "REJECT_CANCEL") : decision,
      entity: "AttendanceRequest",
      entityId: id,
      before: { status: r.status },
      after: { status: next, days: r.type === "LEAVE" ? days : undefined },
      reason: comment || null,
    },
    tx,
  );

  const label = REQUEST_TYPE_META[r.type].label;
  const title = cancelling
    ? decision === "APPROVE"
      ? `Cancellation approved: ${label.toLowerCase()}`
      : `Cancellation declined: ${label.toLowerCase()} stays approved`
    : `${label} request ${decision === "APPROVE" ? "approved" : "rejected"}`;
  return { employeeId: r.employeeId, userId: r.employee.userId, from, to, title, body: comment ? `${summary}\nComment: ${comment}` : summary };
}

/** After commit: the stored day statuses up to today, and the employee's bell (default: the decision). */
async function settle(d: Decided, message?: { title: string; body: string; link: string } | null) {
  const today = istDate();
  await recomputeRange(d.employeeId, d.from, d.to < today ? d.to : today).catch((e) => console.error("recompute failed", e));
  // null: the employee made the change themselves; there's nothing to tell them.
  if (message === null) return;
  if (d.userId) await notifyUsers([d.userId], message ?? { title: d.title, body: d.body, link: "/requests" }).catch((e) => console.error("notify failed", e));
}

/** Approve or reject one or more requests (bulk approve uses the same path). Each runs in its own transaction. */
export async function decideRequests(input: DecisionInput): Promise<DecisionResult> {
  try {
    const actor = await actionUser("requests.approve");
    const parsed = decisionSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message };
    const { ids, decision, comment } = parsed.data;

    const flows = await getSetting("approvals");
    const done: Decided[] = [];
    const forwarded: Forwarded[] = [];
    const failed: { id: number; error: string }[] = [];
    for (const id of [...new Set(ids)]) {
      try {
        const out = await decideOne(actor, id, decision, comment, flows);
        if ("final" in out) done.push(out.final);
        else forwarded.push(out.forwarded);
      } catch (err) {
        if (err instanceof DecisionError) failed.push({ id, error: err.message });
        else {
          console.error("decideOne failed", id, err);
          failed.push({ id, error: "Could not save the decision." });
        }
      }
    }

    for (const d of done) await settle(d);
    for (const f of forwarded) {
      const body = comment ? `${f.summary}\nComment: ${comment}` : f.summary;
      if (f.userId) await notifyUsers([f.userId], { title: `${f.label} request approved by ${actor.name}, waiting for an admin`, body, link: "/requests" }).catch((e) => console.error("notify failed", e));
      const admins = await approversFor(f.employeeId, "ADMIN", actor.id);
      await notifyUsers(admins, { title: `${f.name}'s ${f.label.toLowerCase()} request needs your final approval`, body: `${body}\nApproved by ${actor.name}`, link: `/requests?view=approvals&id=${f.id}` }).catch((e) =>
        console.error("notify failed", e),
      );
    }
    revalidate(...done.map((d) => d.employeeId), ...forwarded.map((f) => f.employeeId));

    const count = done.length + forwarded.length;
    if (!count) return { ok: false, error: failed[0]?.error ?? "Nothing was decided." };
    const verb = decision === "APPROVE" ? "Approved" : "Rejected";
    const message =
      forwarded.length && !done.length
        ? forwarded.length === 1
          ? "Approved · sent to an admin for final approval"
          : `Approved ${forwarded.length} · sent to an admin for final approval`
        : count === 1
          ? verb
          : `${verb} ${count} requests`;
    return { ok: true, message, failed };
  } catch (err) {
    if (err instanceof Forbidden) return { ok: false, error: err.message };
    console.error("decideRequests failed", err);
    return { ok: false, error: "Could not save the decision. Try again." };
  }
}

// ---- Read: detail for the drawer --------------------------------------------

export async function loadRequestDetail(id: number): Promise<{ ok: true; detail: RequestDetail } | { ok: false; error: string }> {
  try {
    const actor = await actionUser();
    z.number().int().positive().parse(id);
    const detail = await requestDetail(id);
    if (!detail) return { ok: false, error: "This request no longer exists." };
    const own = detail.request.employee.id === actor.employeeId;
    if (!own && !(hasPermission(actor, "requests.approve") && (await canReachEmployee(actor, detail.request.employee.id)))) throw new Forbidden();
    return { ok: true, detail };
  } catch (err) {
    if (err instanceof Forbidden) return { ok: false, error: err.message };
    console.error("loadRequestDetail failed", err);
    return { ok: false, error: "Could not load the request." };
  }
}
