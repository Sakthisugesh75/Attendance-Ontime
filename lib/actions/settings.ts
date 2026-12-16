"use server";

import { mkdir, unlink, writeFile } from "node:fs/promises";
import { loadAllocation, refreshCarryForward } from "@/lib/leave-allocation";
import { musterLeave } from "@/lib/leave-summary";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recomputeRange } from "@/lib/attendance/service";
import { ruleInForce, type WeeklyOffPattern } from "@/lib/attendance/weekly-off";
import { approvalFlowsSchema, type ApprovalFlows } from "@/lib/approval-flow";
import { writeAudit } from "@/lib/audit";
import { recountLeaves } from "@/lib/leave-recount";
import { prisma } from "@/lib/prisma";
import { choiceOf, valueOf, type PhoneWebChoice } from "@/lib/phone-web-rule";
import { actionUser, canReachEmployee, Forbidden, scopeEmployeeIds } from "@/lib/session";
import { getSetting, setSetting } from "@/lib/settings";
import { looksLikeImage } from "@/lib/upload-guards";
import { addDays, dbToYmd, formatDate, istDate, monthLabel, ymdToDb } from "@/lib/time";
import { eachDate } from "@/lib/validations/requests";
import {
  adjustBalanceSchema,
  type AdjustBalanceInput,
  allocateYearSchema,
  buildPattern,
  capsSchema,
  companyFormSchema,
  customDateSchema,
  describePattern,
  LOGO_TYPES,
  leaveTypeSchema,
  lookupKindSchema,
  lookupNameSchema,
  MAX_LOGO_BYTES,
  punchingFormSchema,
  quotaRuleSchema,
  shiftSchema,
  weeklyOffSchema,
  groupWeeklyOffSchema,
  type GroupWeeklyOffInput,
  exportFormatSchema,
  wfhHoursSchema,
  type WfhHours,
  type ExportFormat,
  type CapsFormInput,
  type CompanyFormInput,
  type CustomDateInput,
  type LeaveTypeInput,
  type LookupKind,
  type PunchingFormInput,
  type ShiftInput,
  type WeeklyOffInput,
} from "@/lib/validations/settings";
import { reportFormSchema, type ReportFormInput } from "@/lib/validations/report-forms";
import type { QuotaRuleInput } from "@/lib/validations/settings";

export type SettingsResult = { ok: true; message: string } | { ok: false; error: string; field?: string };

const STORAGE = path.join(process.cwd(), "storage");
/** Recomputing further back than this is refused work, not history: older months stay as stored. */
const MAX_RECOMPUTE_DAYS = 400;

const ok = (message: string): SettingsResult => ({ ok: true, message });
const fail = (error: string, field?: string): SettingsResult => ({ ok: false, error, field });
const zodFail = (err: z.ZodError) => fail(err.issues[0]!.message, err.issues[0]!.path.join("."));

/** Shared error handling: Forbidden becomes a message, anything unexpected is logged. */
async function guarded(name: string, run: () => Promise<SettingsResult>): Promise<SettingsResult> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return fail("That name is already in use.", "name");
    console.error(`${name} failed`, err);
    return fail("Could not save. Try again.");
  }
}

function revalidateSettings() {
  revalidatePath("/settings");
}

/**
 * Re-stores computed statuses for employees affected by a change to shifts or weekly offs.
 * Only past days are rewritten (recomputeRange stops at yesterday) and never more than 400 days back.
 */
async function recomputeEmployees(
  from: string,
  to: string,
  scope: { shiftId?: number; includeUnassigned?: boolean; departmentId?: number; designationId?: number; employeeIds?: number[]; includeLocked?: boolean } = {},
) {
  if (scope.employeeIds && !scope.employeeIds.length) return;
  const today = istDate();
  const floor = addDays(today, -MAX_RECOMPUTE_DAYS);
  const start = from < floor ? floor : from;
  const end = to < today ? to : addDays(today, -1);
  if (start > end) return;

  const shiftFilter: Prisma.EmployeeWhereInput[] = [];
  if (scope.shiftId !== undefined) {
    shiftFilter.push({ shifts: { some: { shiftId: scope.shiftId, effectiveFrom: { lte: ymdToDb(end) }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: ymdToDb(start) } }] } } });
    if (scope.includeUnassigned) shiftFilter.push({ shifts: { none: {} } });
  }
  const employees = await prisma.employee.findMany({
    where: {
      deletedAt: null,
      ...(scope.departmentId !== undefined && { departmentId: scope.departmentId }),
      ...(scope.designationId !== undefined && { designationId: scope.designationId }),
      ...(scope.employeeIds && { id: { in: scope.employeeIds } }),
      joiningDate: { lte: ymdToDb(end) },
      AND: [{ OR: [{ exitDate: null }, { exitDate: { gte: ymdToDb(start) } }] }, ...(shiftFilter.length ? [{ OR: shiftFilter }] : [])],
    },
    select: { id: true, joiningDate: true },
  });
  // Locked payroll months are final: their stored days are left as they were paid (unless a Super Admin changed them).
  const locked = scope.includeLocked ? [] : await prisma.payslip.findMany({
    where: { employeeId: { in: employees.map((e) => e.id) }, run: { status: "LOCKED", month: { gte: start.slice(0, 7), lte: end.slice(0, 7) } } },
    select: { employeeId: true, run: { select: { month: true } } },
  });
  const isLocked = new Set(locked.map((p) => `${p.employeeId}:${p.run.month}`));
  for (const e of employees) {
    const joined = dbToYmd(e.joiningDate);
    let from = joined > start ? joined : start;
    while (from <= end) {
      const monthEnd = addDays(`${addDays(`${from.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);
      const to = monthEnd < end ? monthEnd : end;
      if (!isLocked.has(`${e.id}:${from.slice(0, 7)}`)) await recomputeRange(e.id, from, to);
      from = addDays(to, 1);
    }
  }
}

/**
 * Refuses a weekly-off change reaching into a locked payroll month (from `from` to `to`, open-ended
 * when null). A Super Admin may change locked months.
 */
async function weeklyOffLock(from: string, to: string | null, actor: { isSuperAdmin: boolean }): Promise<string | null> {
  if (actor.isSuperAdmin) return null;
  const run = await prisma.payrollRun.findFirst({
    where: { status: "LOCKED", month: { gte: from.slice(0, 7), ...(to && { lte: to.slice(0, 7) }) } },
    orderBy: { month: "asc" },
    select: { month: true },
  });
  return run ? `Payroll for ${monthLabel(run.month)} is locked, so its weekly offs can't change. Pick a date after that month, or unlock it in Payroll first.` : null;
}

/** Approved leaves over changed off days are counted again; a note for the message when any changed. */
async function recountNote(from: string, to: string | null, actorId: number, why: string): Promise<string> {
  const n = await recountLeaves(eachDate(from, to ?? addDays(from, MAX_RECOMPUTE_DAYS)), actorId, why);
  return n ? ` · ${n} approved leave${n === 1 ? "" : "s"} counted again` : "";
}

// ---- Company ----------------------------------------------------------------------

export async function saveCompany(input: CompanyFormInput): Promise<SettingsResult> {
  return guarded("saveCompany", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = companyFormSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const before = await getSetting("company");
    const after = { ...before, ...parsed.data };
    await setSetting("company", after);
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Setting", entityId: "company", before, after });
    revalidatePath("/", "layout");
    return ok("Company details saved");
  });
}

/** Checks the first bytes so a renamed file can't pass as an image. */
export async function uploadLogo(form: FormData): Promise<SettingsResult> {
  return guarded("uploadLogo", async () => {
    const actor = await actionUser("settings.manage");
    const file = form.get("logo");
    if (!(file instanceof File) || file.size === 0) return fail("Choose an image.", "logo");
    const ext = LOGO_TYPES[file.type];
    if (!ext) return fail("Use a PNG, JPG or WebP image.", "logo");
    if (file.size > MAX_LOGO_BYTES) return fail("The logo must be 1 MB or smaller.", "logo");
    const buf = Buffer.from(await file.arrayBuffer());
    if (!looksLikeImage(buf, ext)) return fail("That file isn't a valid image.", "logo");

    const rel = `logos/logo-${Date.now()}.${ext}`;
    await mkdir(path.join(STORAGE, "logos"), { recursive: true });
    await writeFile(path.join(STORAGE, rel), buf);
    const before = await getSetting("company");
    await setSetting("company", { ...before, logoPath: rel });
    if (before.logoPath) await unlink(path.join(STORAGE, before.logoPath)).catch(() => {});
    await writeAudit({ actorId: actor.id, action: "LOGO", entity: "Setting", entityId: "company", before: { logoPath: before.logoPath }, after: { logoPath: rel } });
    revalidatePath("/", "layout");
    return ok("Logo updated");
  });
}

export async function removeLogo(): Promise<SettingsResult> {
  return guarded("removeLogo", async () => {
    const actor = await actionUser("settings.manage");
    const before = await getSetting("company");
    if (!before.logoPath) return ok("No logo to remove");
    await setSetting("company", { ...before, logoPath: null });
    await unlink(path.join(STORAGE, before.logoPath)).catch(() => {});
    await writeAudit({ actorId: actor.id, action: "LOGO", entity: "Setting", entityId: "company", before: { logoPath: before.logoPath }, after: { logoPath: null } });
    revalidatePath("/", "layout");
    return ok("Logo removed");
  });
}

// ---- Policies & punching ----------------------------------------------------------

export async function saveCaps(input: CapsFormInput): Promise<SettingsResult> {
  return guarded("saveCaps", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = capsSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const before = await getSetting("caps");
    await setSetting("caps", parsed.data);
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Setting", entityId: "caps", before, after: parsed.data });
    revalidateSettings();
    return ok("Policies saved");
  });
}

/**
 * Who approves each request type. Applies to requests from now on and to ones still waiting
 * (a pending request follows the current flow); decided requests are never touched.
 */
export async function saveApprovalFlows(input: ApprovalFlows): Promise<SettingsResult> {
  return guarded("saveApprovalFlows", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = approvalFlowsSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const before = await getSetting("approvals");
    await setSetting("approvals", parsed.data);
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Setting", entityId: "approvals", before, after: parsed.data });
    revalidateSettings();
    revalidatePath("/requests");
    return ok("Approval flow saved");
  });
}

/** How far back saved WFH days are re-checked when the WFH hours change. */
const WFH_RECHECK_DAYS = 62;

/**
 * WFH working hours. Saving re-checks the approved WFH days of the last two months, so the stored
 * statuses (lists, reports) match the new times; older days keep the result they had.
 */
export async function saveWfhHours(input: WfhHours): Promise<SettingsResult> {
  return guarded("saveWfhHours", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = wfhHoursSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const before = await getSetting("wfhHours");
    await setSetting("wfhHours", parsed.data);
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Setting", entityId: "wfhHours", before, after: parsed.data });

    const today = istDate();
    const from = addDays(today, -WFH_RECHECK_DAYS);
    const wfh = await prisma.attendanceRequest.findMany({
      where: { type: "WFH", status: { in: ["APPROVED", "CANCEL_REQUESTED"] }, toDate: { gte: ymdToDb(from) }, fromDate: { lte: ymdToDb(today) } },
      select: { employeeId: true, fromDate: true, toDate: true },
    });
    for (const r of wfh) {
      const start = dbToYmd(r.fromDate) > from ? dbToYmd(r.fromDate) : from;
      const end = dbToYmd(r.toDate) < today ? dbToYmd(r.toDate) : today;
      await recomputeRange(r.employeeId, start, end);
    }

    revalidateSettings();
    revalidatePath("/dashboard");
    return ok(parsed.data.enabled ? "WFH hours saved" : "WFH hours switched off");
  });
}

export async function saveExportFormat(input: ExportFormat): Promise<SettingsResult> {
  return guarded("saveExportFormat", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = exportFormatSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const before = await getSetting("exportFormat");
    await setSetting("exportFormat", parsed.data);
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Setting", entityId: "exportFormat", before, after: parsed.data });
    revalidateSettings();
    return ok("Export format saved");
  });
}

export async function savePunching(input: PunchingFormInput): Promise<SettingsResult> {
  return guarded("savePunching", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = punchingFormSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const [geofence, punch] = await Promise.all([getSetting("geofence"), getSetting("punch")]);
    await setSetting("geofence", parsed.data.geofence);
    await setSetting("punch", parsed.data.punch);
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Setting", entityId: "geofence,punch", before: { geofence, punch }, after: parsed.data });
    revalidateSettings();
    revalidatePath("/dashboard");
    return ok("Punching rules saved");
  });
}

// ---- Weekly offs ------------------------------------------------------------------

/** Company-wide rules only (not tied to a shift, department or designation). */
const COMPANY_RULE = { shiftId: null, departmentId: null, designationId: null };

async function companyRules() {
  const rows = await prisma.weeklyOffRule.findMany({ where: COMPANY_RULE, orderBy: { effectiveFrom: "asc" } });
  return rows.map((r) => ({
    id: r.id,
    shiftId: null,
    effectiveFrom: dbToYmd(r.effectiveFrom),
    pattern: r.pattern as WeeklyOffPattern,
    customOffDates: (r.customOffDates as string[] | null) ?? [],
    customWorkDates: (r.customWorkDates as string[] | null) ?? [],
    label: r.label,
  }));
}

/** Starts a new weekly-off policy on a date, or changes the one starting that day (even one already in force: its days are worked out again). */
export async function scheduleWeeklyOff(input: WeeklyOffInput): Promise<SettingsResult> {
  return guarded("scheduleWeeklyOff", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = weeklyOffSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const { saturday, sundayOff, effectiveFrom } = parsed.data;
    const today = istDate();
    if (effectiveFrom < addDays(today, -MAX_RECOMPUTE_DAYS)) return fail("The start date can be at most 400 days back.", "effectiveFrom");

    const pattern = buildPattern(saturday, sundayOff);
    const label = describePattern(pattern);
    const rules = await companyRules();
    const previous = ruleInForce(rules.filter((r) => r.effectiveFrom < effectiveFrom), effectiveFrom, null);
    const sameDay = rules.find((r) => r.effectiveFrom === effectiveFrom);
    const next = rules.find((r) => r.effectiveFrom > effectiveFrom);
    // A rule that has started can be changed too: its days are worked out again below.
    const lockedMsg = await weeklyOffLock(effectiveFrom, next ? addDays(next.effectiveFrom, -1) : null, actor);
    if (lockedMsg) return fail(lockedMsg, "effectiveFrom");
    const base = sameDay ?? previous;
    if (base && JSON.stringify(buildPattern(saturday, sundayOff)) === JSON.stringify(normalise(base.pattern))) {
      return fail(`${label} is already the policy on ${formatDate(effectiveFrom)}.`, "saturday");
    }

    // Custom dates already planned for the period the new rule takes over move with it.
    const inPeriod = (d: string) => d >= effectiveFrom && (!next || d < next.effectiveFrom);
    const customOffDates = (base?.customOffDates ?? []).filter(inPeriod);
    const customWorkDates = (base?.customWorkDates ?? []).filter(inPeriod);

    const data = { pattern, label, customOffDates, customWorkDates };
    const saved = sameDay
      ? await prisma.weeklyOffRule.update({ where: { id: sameDay.id }, data })
      : await prisma.weeklyOffRule.create({ data: { ...data, effectiveFrom: ymdToDb(effectiveFrom) } });
    await writeAudit({
      actorId: actor.id,
      action: sameDay ? "UPDATE" : "CREATE",
      entity: "WeeklyOffRule",
      entityId: saved.id,
      before: sameDay ? { effectiveFrom, pattern: sameDay.pattern } : previous ? { effectiveFrom: previous.effectiveFrom, pattern: previous.pattern } : undefined,
      after: { effectiveFrom, ...data },
    });

    await recomputeEmployees(effectiveFrom, next ? addDays(next.effectiveFrom, -1) : today, { includeLocked: actor.isSuperAdmin });
    const note = await recountNote(effectiveFrom, next ? addDays(next.effectiveFrom, -1) : null, actor.id, "Weekly offs changed");
    revalidateSettings();
    return ok((effectiveFrom > today ? `${label} from ${formatDate(effectiveFrom)}. Scheduled.` : `${label} from ${formatDate(effectiveFrom)}`) + note);
  });
}

/**
 * Starts a weekly-off policy for one department or designation from a date (or, with
 * mode "company", makes that group follow the company policy again from the date).
 * Picking the start date of an existing rule changes that rule, even one already in force.
 */
export async function scheduleGroupWeeklyOff(input: GroupWeeklyOffInput): Promise<SettingsResult> {
  return guarded("scheduleGroupWeeklyOff", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = groupWeeklyOffSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const { target, targetId, mode, saturday, sundayOff, effectiveFrom } = parsed.data;
    const today = istDate();
    if (effectiveFrom < addDays(today, -MAX_RECOMPUTE_DAYS)) return fail("The start date can be at most 400 days back.", "effectiveFrom");

    const group =
      target === "department"
        ? await prisma.department.findUnique({ where: { id: targetId }, select: { name: true } })
        : await prisma.designation.findUnique({ where: { id: targetId }, select: { name: true } });
    if (!group) return fail(`Pick a ${target}.`, "targetId");
    const where = target === "department" ? { departmentId: targetId, designationId: null } : { designationId: targetId };
    const rows = await prisma.weeklyOffRule.findMany({ where, orderBy: { effectiveFrom: "asc" } });
    const rules = rows.map((r) => ({ ...r, effectiveFrom: dbToYmd(r.effectiveFrom), pattern: r.pattern as WeeklyOffPattern }));
    const sameDay = rules.find((r) => r.effectiveFrom === effectiveFrom);
    const next = rules.find((r) => r.effectiveFrom > effectiveFrom);
    const lockedMsg = await weeklyOffLock(effectiveFrom, next ? addDays(next.effectiveFrom, -1) : null, actor);
    if (lockedMsg) return fail(lockedMsg, "effectiveFrom");
    const previous = rules.filter((r) => r.effectiveFrom < effectiveFrom).at(-1) ?? null;
    const base = sameDay ?? previous;

    const inherit = mode === "company";
    const pattern: WeeklyOffPattern = inherit ? {} : buildPattern(saturday, sundayOff);
    const label = inherit ? "Company policy" : describePattern(pattern);
    if (inherit && (!base || base.inherit)) return fail(`${group.name} already follows the company policy on ${formatDate(effectiveFrom)}.`, "mode");
    if (!inherit && base && !base.inherit && JSON.stringify(pattern) === JSON.stringify(normalise(base.pattern))) {
      return fail(`${group.name} already has ${label} on ${formatDate(effectiveFrom)}.`, "saturday");
    }

    const data = { pattern: pattern as Prisma.InputJsonValue, label, inherit, customOffDates: [], customWorkDates: [] };
    const saved = sameDay
      ? await prisma.weeklyOffRule.update({ where: { id: sameDay.id }, data })
      : await prisma.weeklyOffRule.create({
          data: { ...data, effectiveFrom: ymdToDb(effectiveFrom), ...(target === "department" ? { departmentId: targetId } : { designationId: targetId }) },
        });
    await writeAudit({
      actorId: actor.id,
      action: sameDay ? "UPDATE" : "CREATE",
      entity: "WeeklyOffRule",
      entityId: saved.id,
      before: base ? { effectiveFrom: base.effectiveFrom, label: base.label } : undefined,
      after: { [target]: group.name, effectiveFrom, label },
    });

    await recomputeEmployees(effectiveFrom, next ? addDays(next.effectiveFrom, -1) : today, {
      ...(target === "department" ? { departmentId: targetId } : { designationId: targetId }),
      includeLocked: actor.isSuperAdmin,
    });
    const note = await recountNote(effectiveFrom, next ? addDays(next.effectiveFrom, -1) : null, actor.id, "Weekly offs changed");
    revalidateSettings();
    const when = effectiveFrom > today ? `from ${formatDate(effectiveFrom)}. Scheduled.` : `from ${formatDate(effectiveFrom)}`;
    return ok((inherit ? `${group.name} follows the company policy ${when}` : `${group.name}: ${label} ${when}`) + note);
  });
}

/** Sorted copy so comparisons don't depend on key or array order. */
function normalise(p: WeeklyOffPattern): WeeklyOffPattern {
  const out: WeeklyOffPattern = {};
  if (p["0"] !== undefined) out["0"] = p["0"];
  for (const k of Object.keys(p).filter((k) => k !== "0" && k !== "6").sort()) out[k] = p[k];
  const sat = p["6"];
  if (sat !== undefined) out["6"] = Array.isArray(sat) ? [...sat].sort((a, b) => a - b) : sat;
  return out;
}

/**
 * Withdraws a scheduled rule, or deletes one that has already started: the rule before it (or the
 * next level up for a team) covers those days again, and they are worked out again.
 */
export async function deleteScheduledRule(id: number): Promise<SettingsResult> {
  return guarded("deleteScheduledRule", async () => {
    const actor = await actionUser("settings.manage");
    z.number().int().positive().parse(id);
    const rule = await prisma.weeklyOffRule.findUnique({ where: { id } });
    if (!rule || rule.shiftId !== null) return fail("This policy no longer exists.");
    const from = dbToYmd(rule.effectiveFrom);
    const today = istDate();
    const started = from <= today;
    // The same level's next rule ends this one's period.
    const level = rule.designationId ? { designationId: rule.designationId } : rule.departmentId ? { departmentId: rule.departmentId, designationId: null } : COMPANY_RULE;
    const next = await prisma.weeklyOffRule.findFirst({ where: { ...level, effectiveFrom: { gt: rule.effectiveFrom } }, orderBy: { effectiveFrom: "asc" }, select: { effectiveFrom: true } });
    const to = next ? addDays(dbToYmd(next.effectiveFrom), -1) : null;
    if (started) {
      const lockedMsg = await weeklyOffLock(from, to, actor);
      if (lockedMsg) return fail(lockedMsg);
    }
    await prisma.$transaction(async (tx) => {
      await tx.weeklyOffRule.delete({ where: { id } });
      await writeAudit(
        {
          actorId: actor.id,
          action: "DELETE",
          entity: "WeeklyOffRule",
          entityId: id,
          before: { effectiveFrom: from, pattern: rule.pattern, label: rule.label, departmentId: rule.departmentId, designationId: rule.designationId, inherit: rule.inherit, customOffDates: rule.customOffDates, customWorkDates: rule.customWorkDates },
        },
        tx,
      );
    });
    if (!started) {
      revalidateSettings();
      return ok("Scheduled policy withdrawn");
    }
    await recomputeEmployees(from, to ?? today, {
      ...(rule.designationId ? { designationId: rule.designationId } : rule.departmentId ? { departmentId: rule.departmentId } : {}),
      includeLocked: actor.isSuperAdmin,
    });
    const note = await recountNote(from, to, actor.id, "Weekly-off policy deleted");
    revalidateSettings();
    revalidatePath("/muster");
    return ok(`Policy from ${formatDate(from)} deleted. Those days were worked out again${note}`);
  });
}

/** Marks one date as an extra off day or an extra working day on the rule in force for that date. */
export async function setCustomDate(input: CustomDateInput): Promise<SettingsResult> {
  return guarded("setCustomDate", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = customDateSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const { date, kind } = parsed.data;
    if (date < addDays(istDate(), -MAX_RECOMPUTE_DAYS)) return fail("That date is more than 400 days back.", "date");
    const rule = ruleInForce(await companyRules(), date, null);
    if (!rule) return fail("No weekly-off policy covers that date.", "date");
    const lockedMsg = await weeklyOffLock(date, date, actor);
    if (lockedMsg) return fail(lockedMsg, "date");

    const off = new Set(rule.customOffDates);
    const work = new Set(rule.customWorkDates);
    if ((kind === "OFF" ? off : work).has(date)) return fail(`${formatDate(date)} is already a custom ${kind === "OFF" ? "off" : "working"} day.`, "date");
    off.delete(date);
    work.delete(date);
    (kind === "OFF" ? off : work).add(date);
    const after = { customOffDates: [...off].sort(), customWorkDates: [...work].sort() };
    await prisma.weeklyOffRule.update({ where: { id: rule.id }, data: after });
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "WeeklyOffRule", entityId: rule.id, before: { customOffDates: rule.customOffDates, customWorkDates: rule.customWorkDates }, after });
    await recomputeEmployees(date, date, { includeLocked: actor.isSuperAdmin });
    const note = await recountNote(date, date, actor.id, "Custom date changed");
    revalidateSettings();
    return ok(`${formatDate(date)} marked as ${kind === "OFF" ? "an off day" : "a working day"}${note}`);
  });
}

export async function removeCustomDate(date: string): Promise<SettingsResult> {
  return guarded("removeCustomDate", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = customDateSchema.shape.date.safeParse(date);
    if (!parsed.success) return zodFail(parsed.error);
    const rule = ruleInForce(await companyRules(), parsed.data, null);
    if (!rule || (!rule.customOffDates.includes(date) && !rule.customWorkDates.includes(date))) return fail("That custom date no longer exists.");
    const lockedMsg = await weeklyOffLock(date, date, actor);
    if (lockedMsg) return fail(lockedMsg);
    const after = { customOffDates: rule.customOffDates.filter((d) => d !== date), customWorkDates: rule.customWorkDates.filter((d) => d !== date) };
    await prisma.weeklyOffRule.update({ where: { id: rule.id }, data: after });
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "WeeklyOffRule", entityId: rule.id, before: { customOffDates: rule.customOffDates, customWorkDates: rule.customWorkDates }, after });
    await recomputeEmployees(date, date, { includeLocked: actor.isSuperAdmin });
    const note = await recountNote(date, date, actor.id, "Custom date changed");
    revalidateSettings();
    return ok(`${formatDate(date)} follows the weekly pattern again${note}`);
  });
}

// ---- Shifts -------------------------------------------------------------------------

type ShiftSnapshot = ReturnType<typeof shiftSnapshot>;
function shiftSnapshot(s: Prisma.ShiftGetPayload<{ include: { days: true } }>) {
  return {
    name: s.name,
    isDefault: s.isDefault,
    graceMinutes: s.graceMinutes,
    fullDayMinutes: s.fullDayMinutes,
    halfDayMinutes: s.halfDayMinutes,
    earlyLeaveMinutes: s.earlyLeaveMinutes,
    overtimeAfterMinutes: s.overtimeAfterMinutes,
    days: [...s.days].sort((a, b) => a.weekday - b.weekday).map((d) => ({ weekday: d.weekday, startTime: d.startTime, endTime: d.endTime, fullDayMinutes: d.fullDayMinutes })),
  };
}
/** Everything except the name and default flag changes computed results. */
const timingKey = (s: ShiftSnapshot) =>
  JSON.stringify([s.graceMinutes, s.fullDayMinutes, s.halfDayMinutes, s.earlyLeaveMinutes, s.overtimeAfterMinutes, s.days]);

export async function saveShift(id: number | null, input: ShiftInput): Promise<SettingsResult> {
  return guarded("saveShift", async () => {
    const actor = await actionUser("settings.manage");
    if (id !== null) z.number().int().positive().parse(id);
    const parsed = shiftSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const v = parsed.data;

    const before = id ? await prisma.shift.findUnique({ where: { id }, include: { days: true } }) : null;
    if (id && !before) return fail("This shift no longer exists.");
    const count = await prisma.shift.count();
    // Exactly one default: the first shift is it, and the default can only move to another shift.
    const isDefault = v.isDefault || count === 0 || (id !== null && before?.isDefault === true);
    if (before?.isDefault && !v.isDefault) return fail("Make another shift the default instead of switching this one off.", "isDefault");

    const days = v.days.flatMap((d, weekday) =>
      d.enabled ? [{ weekday, startTime: d.startTime, endTime: d.endTime, fullDayMinutes: d.fullDayMinutes === "" ? null : d.fullDayMinutes }] : [],
    );
    const fields = {
      name: v.name,
      isDefault,
      graceMinutes: v.graceMinutes,
      fullDayMinutes: v.fullDayMinutes,
      halfDayMinutes: v.halfDayMinutes,
      earlyLeaveMinutes: v.earlyLeaveMinutes,
      overtimeAfterMinutes: v.overtimeAfterMinutes,
    };

    const saved = await prisma.$transaction(async (tx) => {
      if (isDefault) await tx.shift.updateMany({ where: { isDefault: true, ...(id && { id: { not: id } }) }, data: { isDefault: false } });
      const s = id
        ? await tx.shift.update({ where: { id }, data: { ...fields, days: { deleteMany: {}, create: days } }, include: { days: true } })
        : await tx.shift.create({ data: { ...fields, days: { create: days } }, include: { days: true } });
      await writeAudit({ actorId: actor.id, action: id ? "UPDATE" : "CREATE", entity: "Shift", entityId: s.id, before: before ? shiftSnapshot(before) : undefined, after: shiftSnapshot(s) }, tx);
      return s;
    });

    // Shift timings have no history of their own, so changed timings re-store past days of everyone on the shift.
    const today = istDate();
    const from = addDays(today, -MAX_RECOMPUTE_DAYS);
    const becameDefault = isDefault && !before?.isDefault;
    if (before && timingKey(shiftSnapshot(before)) !== timingKey(shiftSnapshot(saved))) {
      await recomputeEmployees(from, today, { shiftId: saved.id, includeUnassigned: isDefault });
    } else if (becameDefault && count > 0) {
      // Employees without an assignment follow the default shift.
      await recomputeEmployees(from, today, { shiftId: -1, includeUnassigned: true });
    }
    revalidateSettings();
    revalidatePath("/employees");
    return ok(id ? `${saved.name} saved` : `${saved.name} created`);
  });
}

export async function deleteShift(id: number): Promise<SettingsResult> {
  return guarded("deleteShift", async () => {
    const actor = await actionUser("settings.manage");
    z.number().int().positive().parse(id);
    const shift = await prisma.shift.findUnique({ where: { id }, include: { days: true, _count: { select: { assignments: true } } } });
    if (!shift) return fail("This shift no longer exists.");
    if (shift.isDefault) return fail("The default shift can't be deleted. Make another shift the default first.");
    // Its assignments (past ones too) move to the default shift, so every day keeps a shift.
    const fallback = await prisma.shift.findFirst({ where: { isDefault: true, id: { not: id } }, select: { id: true, name: true } });
    const assignments = shift._count.assignments ? await prisma.shiftAssignment.findMany({ where: { shiftId: id }, select: { employeeId: true, effectiveFrom: true } }) : [];
    if (assignments.length && !fallback) return fail("Set a default shift first: people on this shift move to it.");
    const employeeIds = [...new Set(assignments.map((a) => a.employeeId))];
    if (assignments.length && !actor.isSuperAdmin) {
      const earliest = assignments.map((a) => dbToYmd(a.effectiveFrom)).sort()[0]!;
      const lockedMsg = await prisma.payrollRun.findFirst({
        where: { status: "LOCKED", month: { gte: earliest.slice(0, 7) }, payslips: { some: { employeeId: { in: employeeIds } } } },
        orderBy: { month: "asc" },
        select: { month: true },
      });
      if (lockedMsg) return fail(`Payroll for ${monthLabel(lockedMsg.month)} is locked and paid people on ${shift.name}. Moving them would change paid days, so only a Super Admin can delete it now.`);
    }
    await prisma.$transaction(async (tx) => {
      if (assignments.length) await tx.shiftAssignment.updateMany({ where: { shiftId: id }, data: { shiftId: fallback!.id } });
      // Its own weekly-off rules go with it (cleared here as not every MySQL install enforces the cascade).
      await tx.weeklyOffRule.deleteMany({ where: { shiftId: id } });
      await tx.shift.delete({ where: { id } });
      await writeAudit(
        { actorId: actor.id, action: "DELETE", entity: "Shift", entityId: id, before: shiftSnapshot(shift), after: assignments.length ? { movedTo: fallback!.name, assignments: assignments.length, employees: employeeIds.length } : undefined },
        tx,
      );
    });
    if (employeeIds.length) {
      const today = istDate();
      await recomputeEmployees(addDays(today, -MAX_RECOMPUTE_DAYS), today, { employeeIds, includeLocked: actor.isSuperAdmin });
      revalidatePath("/employees");
      revalidatePath("/muster");
    }
    revalidateSettings();
    return ok(employeeIds.length ? `${shift.name} deleted. ${employeeIds.length} ${employeeIds.length === 1 ? "person moves" : "people move"} to ${fallback!.name}; their days were worked out again` : `${shift.name} deleted`);
  });
}

// ---- Leave types -----------------------------------------------------------------------

const leaveSnapshot = (t: { code: string; name: string; yearlyQuota: Prisma.Decimal | number; isPaid: boolean; carryForward: boolean; maxCarryForward: Prisma.Decimal | number; isActive: boolean; sandwichWeeklyOffs: boolean; sandwichHolidays: boolean; prorateJoiners: boolean }) => ({
  code: t.code,
  name: t.name,
  yearlyQuota: Number(t.yearlyQuota),
  isPaid: t.isPaid,
  carryForward: t.carryForward,
  maxCarryForward: Number(t.maxCarryForward),
  isActive: t.isActive,
  sandwichWeeklyOffs: t.sandwichWeeklyOffs,
  sandwichHolidays: t.sandwichHolidays,
  prorateJoiners: t.prorateJoiners,
});

export async function saveLeaveType(id: number | null, input: LeaveTypeInput): Promise<SettingsResult> {
  return guarded("saveLeaveType", async () => {
    const actor = await actionUser("settings.manage");
    if (id !== null) z.number().int().positive().parse(id);
    const parsed = leaveTypeSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const { designationIds: wanted, ...v } = parsed.data;
    const before = id ? await prisma.leaveType.findUnique({ where: { id }, include: { designations: { select: { designationId: true } } } }) : null;
    if (id && !before) return fail("This leave type no longer exists.");
    const clash = await prisma.leaveType.findFirst({ where: { code: v.code, ...(id && { id: { not: id } }) } });
    if (clash) return fail(`${v.code} is already used by ${clash.name}.`, "code");
    const designationIds = (await prisma.designation.findMany({ where: { id: { in: [...new Set(wanted)] } }, select: { id: true } })).map((d) => d.id);

    const saved = await prisma.$transaction(async (tx) => {
      const t = id ? await tx.leaveType.update({ where: { id }, data: v }) : await tx.leaveType.create({ data: v });
      await tx.leaveTypeDesignation.deleteMany({ where: { leaveTypeId: t.id } });
      if (designationIds.length) await tx.leaveTypeDesignation.createMany({ data: designationIds.map((designationId) => ({ leaveTypeId: t.id, designationId })) });
      await writeAudit(
        {
          actorId: actor.id,
          action: id ? "UPDATE" : "CREATE",
          entity: "LeaveType",
          entityId: t.id,
          before: before ? { ...leaveSnapshot(before), designationIds: before.designations.map((d) => d.designationId) } : undefined,
          after: { ...leaveSnapshot(t), designationIds },
        },
        tx,
      );
      return t;
    });
    revalidateSettings();
    return ok(id ? `${saved.name} saved` : `${saved.name} added`);
  });
}

export async function deleteLeaveType(id: number): Promise<SettingsResult> {
  return guarded("deleteLeaveType", async () => {
    const actor = await actionUser("settings.manage");
    z.number().int().positive().parse(id);
    const t = await prisma.leaveType.findUnique({ where: { id }, include: { _count: { select: { requests: true, balances: true } } } });
    if (!t) return fail("This leave type no longer exists.");
    if (t._count.requests > 0) return fail(`${t.name} has leave requests. Mark it inactive instead so history stays intact.`);
    await prisma.$transaction(async (tx) => {
      await tx.leaveBalance.deleteMany({ where: { leaveTypeId: id } });
      await tx.leaveType.delete({ where: { id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "LeaveType", entityId: id, before: { ...leaveSnapshot(t), balances: t._count.balances } }, tx);
    });
    revalidateSettings();
    return ok(`${t.name} deleted`);
  });
}

// ---- Custom leave quotas (by designation or person) -----------------------------------------

/**
 * After a quota rule changes: this year's stored balances for the affected employees get the new
 * allotment. Used days and carry forward are kept; years without a stored row follow automatically.
 */
async function refreshAllotments(tx: Prisma.TransactionClient, leaveTypeId: number, where: { designationId?: number; employeeId?: number }) {
  const year = Number(istDate().slice(0, 4));
  const emps = await tx.employee.findMany({ where: { deletedAt: null, ...(where.employeeId ? { id: where.employeeId } : { designationId: where.designationId }) }, select: { id: true } });
  if (!emps.length) return 0;
  const ids = emps.map((e) => e.id);
  const plan = await loadAllocation(tx, ids, year);
  // Balances set by hand keep their allotment.
  const adjusted = await adjustedBalanceIds(tx, ids.map((id) => plan.stored(id, leaveTypeId, year)?.id).filter((x): x is number => !!x));
  let changed = 0;
  for (const id of ids) {
    const row = plan.stored(id, leaveTypeId, year);
    const quota = plan.quota(id, leaveTypeId).quota;
    if (row && !adjusted.has(row.id) && row.allotted !== quota) {
      await tx.leaveBalance.update({ where: { id: row.id }, data: { allotted: quota } });
      changed++;
    }
  }
  return changed;
}

export async function saveQuotaRule(id: number | null, input: QuotaRuleInput): Promise<SettingsResult> {
  return guarded("saveQuotaRule", async () => {
    const actor = await actionUser("settings.manage");
    if (id !== null) z.number().int().positive().parse(id);
    const parsed = quotaRuleSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const v = parsed.data;
    const [type, target, before] = await Promise.all([
      prisma.leaveType.findUnique({ where: { id: v.leaveTypeId } }),
      v.employeeId
        ? prisma.employee.findFirst({ where: { id: v.employeeId, deletedAt: null }, select: { fullName: true } }).then((e) => e?.fullName)
        : prisma.designation.findUnique({ where: { id: v.designationId! } }).then((d) => d?.name),
      id ? prisma.leaveQuotaRule.findUnique({ where: { id } }) : null,
    ]);
    if (!type) return fail("This leave type no longer exists.", "leaveTypeId");
    if (!target) return fail(v.employeeId ? "This employee no longer exists." : "This designation no longer exists.", "targetId");
    if (id && !before) return fail("This custom quota no longer exists.");
    const clash = await prisma.leaveQuotaRule.findFirst({ where: { leaveTypeId: v.leaveTypeId, designationId: v.designationId, employeeId: v.employeeId, ...(id && { id: { not: id } }) } });
    if (clash) return fail(`${target} already has a custom ${type.name} quota. Edit that one instead.`, "targetId");

    const changed = await prisma.$transaction(async (tx) => {
      const rule = id ? await tx.leaveQuotaRule.update({ where: { id }, data: v }) : await tx.leaveQuotaRule.create({ data: v });
      let n = await refreshAllotments(tx, v.leaveTypeId, v.employeeId ? { employeeId: v.employeeId } : { designationId: v.designationId! });
      // Moving a rule to someone else: the previous target goes back to its own quota.
      if (before && (before.employeeId !== v.employeeId || before.designationId !== v.designationId || before.leaveTypeId !== v.leaveTypeId)) {
        n += await refreshAllotments(tx, before.leaveTypeId, before.employeeId ? { employeeId: before.employeeId } : { designationId: before.designationId! });
      }
      await writeAudit(
        {
          actorId: actor.id,
          action: id ? "UPDATE" : "CREATE",
          entity: "LeaveQuotaRule",
          entityId: rule.id,
          before: before ? { leaveTypeId: before.leaveTypeId, designationId: before.designationId, employeeId: before.employeeId, yearlyQuota: Number(before.yearlyQuota) } : undefined,
          after: { leaveType: type.code, for: target, yearlyQuota: v.yearlyQuota, balancesUpdated: n },
        },
        tx,
      );
      return n;
    });
    revalidateSettings();
    revalidatePath("/requests");
    return ok(`${target}: ${v.yearlyQuota} ${type.code} a year${changed ? ` (${changed} balance${changed === 1 ? "" : "s"} updated)` : ""}`);
  });
}

export async function deleteQuotaRule(id: number): Promise<SettingsResult> {
  return guarded("deleteQuotaRule", async () => {
    const actor = await actionUser("settings.manage");
    z.number().int().positive().parse(id);
    const rule = await prisma.leaveQuotaRule.findUnique({ where: { id }, include: { leaveType: true, designation: true, employee: { select: { fullName: true } } } });
    if (!rule) return fail("This custom quota no longer exists.");
    const target = rule.employee?.fullName ?? rule.designation?.name ?? "—";
    await prisma.$transaction(async (tx) => {
      await tx.leaveQuotaRule.delete({ where: { id } });
      const n = await refreshAllotments(tx, rule.leaveTypeId, rule.employeeId ? { employeeId: rule.employeeId } : { designationId: rule.designationId! });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "LeaveQuotaRule", entityId: id, before: { leaveType: rule.leaveType.code, for: target, yearlyQuota: Number(rule.yearlyQuota), balancesUpdated: n } }, tx);
    });
    revalidateSettings();
    revalidatePath("/requests");
    return ok(`Custom ${rule.leaveType.code} quota for ${target} removed`);
  });
}

/** Balance rows HR set by hand (an ADJUST in the audit log): allocations and quota changes leave them alone. */
async function adjustedBalanceIds(db: Prisma.TransactionClient | typeof prisma, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const rows = await db.auditLog.findMany({ where: { entity: "LeaveBalance", action: "ADJUST", entityId: { in: ids.map(String) } }, select: { entityId: true } });
  return new Set(rows.map((r) => Number(r.entityId)));
}

/**
 * Sets one employee's balance for a leave type and year by hand: allotted, carried forward and used.
 * Later "Allocate balances" runs and quota changes keep these figures; approved, cancelled and
 * recounted leaves still add to or take from "used", so it stays in step from here on.
 */
export async function adjustLeaveBalance(input: AdjustBalanceInput): Promise<SettingsResult> {
  return guarded("adjustLeaveBalance", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = adjustBalanceSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const v = parsed.data;
    if (!(await canReachEmployee(actor, v.employeeId))) throw new Forbidden("That employee is outside your team.");
    const [emp, type] = await Promise.all([
      prisma.employee.findUnique({ where: { id: v.employeeId }, select: { fullName: true } }),
      prisma.leaveType.findUnique({ where: { id: v.leaveTypeId }, select: { code: true, name: true } }),
    ]);
    if (!emp) return fail("This employee no longer exists.");
    if (!type) return fail("This leave type no longer exists.", "leaveTypeId");

    const where = { employeeId_leaveTypeId_year: { employeeId: v.employeeId, leaveTypeId: v.leaveTypeId, year: v.year } };
    // The "used" shown includes leave on the muster roll without a request (imported, or a day changed
    // to Leave). Those days are counted from the muster every time, so only the rest is stored.
    const fromMuster = (await musterLeave([v.employeeId], v.year)).get(v.employeeId)?.unrequested.get(v.leaveTypeId) ?? 0;
    if (v.used < fromMuster) return fail(`At least ${fromMuster} day${fromMuster === 1 ? "" : "s"} of ${type.name} are on the muster roll without a request. To lower it further, change those days in the muster.`, "used");
    const after = { allotted: v.allotted, carriedForward: v.carriedForward, used: Math.round((v.used - fromMuster) * 10) / 10 };
    const changed = await prisma.$transaction(async (tx) => {
      const row = await tx.leaveBalance.findUnique({ where });
      const before = row
        ? { allotted: Number(row.allotted), carriedForward: Number(row.carriedForward), used: Number(row.used) }
        : (await loadAllocation(tx, [v.employeeId], v.year)).figures(v.employeeId, v.leaveTypeId);
      if (before.allotted === after.allotted && before.carriedForward === after.carriedForward && before.used === after.used) return false;
      const saved = await tx.leaveBalance.upsert({ where, create: { employeeId: v.employeeId, leaveTypeId: v.leaveTypeId, year: v.year, ...after }, update: after });
      // Next year's carry forward follows this year's unused days.
      await refreshCarryForward(tx, v.employeeId, v.leaveTypeId, v.year);
      await writeAudit(
        { actorId: actor.id, action: "ADJUST", entity: "LeaveBalance", entityId: saved.id, before: { ...before, stored: !!row }, after: { ...after, employee: emp.fullName, leaveType: type.code, year: v.year }, reason: v.reason || null },
        tx,
      );
      return true;
    });
    if (!changed) return fail("Nothing changed.");
    revalidatePath(`/employees/${v.employeeId}`);
    revalidatePath("/requests");
    revalidateSettings();
    const left = Math.round((v.allotted + v.carriedForward - v.used) * 10) / 10;
    return ok(`${emp.fullName}: ${type.name} for ${v.year} saved · ${left} day${left === 1 ? "" : "s"} left`);
  });
}

/**
 * Creates or refreshes every active employee's balance for each active leave type in `year`.
 * Allotted = the custom quota (person > designation) or the type's yearly quota; carried forward =
 * unused days of the year before (stored or not), capped. "Used" is never touched,
 * so running it twice gives the same result.
 */
export async function allocateBalances(yearInput: number): Promise<SettingsResult> {
  return guarded("allocateBalances", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = allocateYearSchema.safeParse(yearInput);
    if (!parsed.success) return fail("Pick a valid year.");
    const year = parsed.data;
    const yearStart = ymdToDb(`${year}-01-01`);
    const yearEnd = ymdToDb(`${year}-12-31`);

    const [employees, types] = await Promise.all([
      prisma.employee.findMany({
        where: { deletedAt: null, status: { not: "EXITED" }, joiningDate: { lte: yearEnd }, OR: [{ exitDate: null }, { exitDate: { gte: yearStart } }] },
        select: { id: true },
      }),
      prisma.leaveType.findMany({ where: { isActive: true } }),
    ]);
    if (!employees.length) return fail("There are no active employees to allocate to.");
    if (!types.length) return fail("Add or activate a leave type first.");

    const ids = employees.map((e) => e.id);
    // Custom quotas (person > designation > type) and carry forward from last year, stored or not.
    const plan = await loadAllocation(prisma, ids, year);

    let created = 0;
    let updated = 0;
    let kept = 0;
    // Balances set by hand keep their figures.
    const storedIds = ids.flatMap((e) => types.map((t) => plan.stored(e, t.id, year)?.id).filter((x): x is number => !!x));
    const adjusted = await adjustedBalanceIds(prisma, storedIds);
    await prisma.$transaction(async (tx) => {
      for (const e of ids) {
        for (const t of types) {
          const alloc = plan.plan(e, t.id);
          const current = plan.stored(e, t.id, year);
          if (!current) {
            await tx.leaveBalance.create({ data: { employeeId: e, leaveTypeId: t.id, year, ...alloc } });
            created++;
          } else if (adjusted.has(current.id)) {
            if (Number(current.allotted) !== alloc.allotted || Number(current.carriedForward) !== alloc.carriedForward) kept++;
          } else if (Number(current.allotted) !== alloc.allotted || Number(current.carriedForward) !== alloc.carriedForward) {
            await tx.leaveBalance.update({ where: { id: current.id }, data: alloc });
            updated++;
          }
        }
      }
      await writeAudit({ actorId: actor.id, action: "ALLOCATE", entity: "LeaveBalance", entityId: String(year), after: { year, employees: ids.length, leaveTypes: types.map((t) => t.code), created, updated, keptAdjusted: kept } }, tx);
    }, { timeout: 60_000 });

    revalidateSettings();
    const keptNote = kept ? ` · ${kept} set by hand kept as they are` : "";
    return ok(
      (created || updated
        ? `${year} balances: ${created} created, ${updated} updated for ${ids.length} employee${ids.length === 1 ? "" : "s"}`
        : `${year} balances were already up to date`) + keptNote,
    );
  });
}

// ---- Departments & designations --------------------------------------------------------------

const LOOKUP_LABEL: Record<LookupKind, string> = { department: "Department", designation: "Designation" };

export async function createLookup(kindInput: LookupKind, nameInput: string): Promise<SettingsResult> {
  return guarded("createLookup", async () => {
    const actor = await actionUser("settings.manage");
    const kind = lookupKindSchema.parse(kindInput);
    const parsed = lookupNameSchema.safeParse(nameInput);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, "name");
    const name = parsed.data;
    const label = LOOKUP_LABEL[kind];
    const clash = kind === "department" ? await prisma.department.findUnique({ where: { name } }) : await prisma.designation.findUnique({ where: { name } });
    if (clash) return fail(`${label} "${clash.name}" already exists.`, "name");
    await prisma.$transaction(async (tx) => {
      const created = kind === "department" ? await tx.department.create({ data: { name } }) : await tx.designation.create({ data: { name } });
      await writeAudit({ actorId: actor.id, action: "CREATE", entity: label, entityId: created.id, after: { name } }, tx);
    });
    revalidateSettings();
    revalidatePath("/employees");
    return ok(`${name} added`);
  });
}

export async function renameLookup(kindInput: LookupKind, id: number, nameInput: string): Promise<SettingsResult> {
  return guarded("renameLookup", async () => {
    const actor = await actionUser("settings.manage");
    const kind = lookupKindSchema.parse(kindInput);
    z.number().int().positive().parse(id);
    const parsed = lookupNameSchema.safeParse(nameInput);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, "name");
    const name = parsed.data;
    const label = LOOKUP_LABEL[kind];

    const before = kind === "department" ? await prisma.department.findUnique({ where: { id } }) : await prisma.designation.findUnique({ where: { id } });
    if (!before) return fail(`This ${label.toLowerCase()} no longer exists.`);
    if (before.name === name) return ok("No changes");
    const clash = kind === "department" ? await prisma.department.findUnique({ where: { name } }) : await prisma.designation.findUnique({ where: { name } });
    if (clash && clash.id !== id) return fail(`${label} "${name}" already exists.`, "name");

    if (kind === "department") await prisma.department.update({ where: { id }, data: { name } });
    else await prisma.designation.update({ where: { id }, data: { name } });
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: label, entityId: id, before: { name: before.name }, after: { name } });
    revalidateSettings();
    revalidatePath("/employees");
    return ok(`Renamed to ${name}`);
  });
}

export async function deleteLookup(kindInput: LookupKind, id: number): Promise<SettingsResult> {
  return guarded("deleteLookup", async () => {
    const actor = await actionUser("settings.manage");
    const kind = lookupKindSchema.parse(kindInput);
    z.number().int().positive().parse(id);
    const label = LOOKUP_LABEL[kind];
    const isDept = kind === "department";
    const field = isDept ? "departmentId" : "designationId";
    const row = isDept ? await prisma.department.findUnique({ where: { id } }) : await prisma.designation.findUnique({ where: { id } });
    if (!row) return fail(`This ${label.toLowerCase()} no longer exists.`);

    // Everyone who has it now or had it before (moves keep the old one from a date), removed people included.
    const [current, placed, rules, quotaRules, limitedTypes] = await Promise.all([
      prisma.employee.findMany({ where: { [field]: id }, select: { id: true } }),
      prisma.employeePlacement.findMany({ where: { [field]: id }, select: { employeeId: true } }),
      prisma.weeklyOffRule.findMany({ where: isDept ? { departmentId: id } : { designationId: id }, select: { effectiveFrom: true } }),
      isDept ? Promise.resolve([]) : prisma.leaveQuotaRule.findMany({ where: { designationId: id }, select: { leaveTypeId: true } }),
      isDept ? Promise.resolve([]) : prisma.leaveType.findMany({ where: { designations: { some: { designationId: id } } }, select: { id: true, code: true, isActive: true, _count: { select: { designations: true } } } }),
    ]);
    const employeeIds = [...new Set([...current.map((e) => e.id), ...placed.map((p) => p.employeeId)])];
    // A leave type limited to this designation alone would open up to everyone: it is switched off instead.
    const closedTypes = limitedTypes.filter((t) => t._count.designations === 1 && t.isActive);

    await prisma.$transaction(
      async (tx) => {
        await tx.employee.updateMany({ where: { [field]: id }, data: { [field]: null } });
        await tx.employeePlacement.updateMany({ where: { [field]: id }, data: { [field]: null } });
        // Report forms aimed at it stop listing it (cleared by hand: they hold plain id lists).
        for (const t of await tx.reportTemplate.findMany({ where: { isDefault: false } })) {
          const key = isDept ? "departmentIds" : "designationIds";
          const list = (t[key] as number[] | null) ?? [];
          if (list.includes(id)) await tx.reportTemplate.update({ where: { id: t.id }, data: { [key]: list.filter((x) => x !== id) } });
        }
        // Cleared here too: not every MySQL install enforces the cascades.
        await tx.weeklyOffRule.deleteMany({ where: isDept ? { departmentId: id } : { designationId: id } });
        if (isDept) {
          await tx.department.delete({ where: { id } });
        } else {
          if (closedTypes.length) await tx.leaveType.updateMany({ where: { id: { in: closedTypes.map((t) => t.id) } }, data: { isActive: false } });
          await tx.leaveQuotaRule.deleteMany({ where: { designationId: id } });
          await tx.leaveTypeDesignation.deleteMany({ where: { designationId: id } });
          await tx.expenseLimit.deleteMany({ where: { designationId: id } });
          await tx.designation.delete({ where: { id } });
          // Their allotment falls back to their own rule or the leave type's quota.
          for (const leaveTypeId of new Set(quotaRules.map((r) => r.leaveTypeId))) {
            for (const employeeId of current.map((e) => e.id)) await refreshAllotments(tx, leaveTypeId, { employeeId });
          }
        }
        await writeAudit(
          {
            actorId: actor.id,
            action: "DELETE",
            entity: label,
            entityId: id,
            before: { name: row.name, employees: current.length, weeklyOffRules: rules.length, ...(!isDept && { quotaRules: quotaRules.length }) },
            after: { cleared: employeeIds.length, ...(closedTypes.length && { leaveTypesSwitchedOff: closedTypes.map((t) => t.code) }) },
          },
          tx,
        );
      },
      { timeout: 60_000 },
    );

    // Their own weekly offs are gone: those days follow the next level again.
    let note = "";
    if (rules.length && employeeIds.length) {
      const from = rules.map((r) => dbToYmd(r.effectiveFrom)).sort()[0]!;
      const today = istDate();
      await recomputeEmployees(from, today, { employeeIds, includeLocked: actor.isSuperAdmin });
      note = await recountNote(from < addDays(today, -MAX_RECOMPUTE_DAYS) ? addDays(today, -MAX_RECOMPUTE_DAYS) : from, null, actor.id, `${label} deleted`);
    }
    revalidateSettings();
    revalidatePath("/employees");
    revalidatePath("/muster");
    const parts = [`${row.name} deleted`];
    if (current.length) parts.push(`${current.length} ${current.length === 1 ? "person has" : "people have"} no ${kind} now`);
    if (closedTypes.length) parts.push(`${closedTypes.map((t) => t.code).join(", ")} switched off (only ${row.name} could use ${closedTypes.length === 1 ? "it" : "them"})`);
    return ok(parts.join(" · ") + note);
  });
}

// ---- Daily report forms ------------------------------------------------------------

export async function saveReportForm(id: number | null, input: ReportFormInput): Promise<SettingsResult> {
  return guarded("saveReportForm", async () => {
    const actor = await actionUser("settings.manage");
    if (id !== null) z.number().int().positive().parse(id);
    const parsed = reportFormSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const v = parsed.data;
    const before = id ? await prisma.reportTemplate.findUnique({ where: { id } }) : null;
    if (id && !before) return fail("This form no longer exists.");
    const ids = new Set<string>();
    for (const f of v.fields) {
      if (ids.has(f.id)) return fail("Two fields share an id. Remove one and add it again.");
      ids.add(f.id);
    }
    // The default form is for everyone, so it never has targets; the others need at least one.
    const isDefault = !!before?.isDefault;
    const designationIds = isDefault ? [] : [...new Set(v.designationIds)];
    const departmentIds = isDefault ? [] : [...new Set(v.departmentIds)];
    if (!isDefault && !designationIds.length && !departmentIds.length) return fail("Pick the designations or departments this form is for.", "designationIds");
    // A designation / department can only use one form.
    const others = await prisma.reportTemplate.findMany({ where: { isDefault: false, ...(id && { id: { not: id } }) } });
    for (const o of others) {
      const taken = (o.designationIds as number[]).find((d) => designationIds.includes(d)) ?? null;
      if (taken !== null) {
        const name = (await prisma.designation.findUnique({ where: { id: taken }, select: { name: true } }))?.name ?? "A designation";
        return fail(`${name} already uses the form "${o.name}".`, "designationIds");
      }
      const dept = (o.departmentIds as number[]).find((d) => departmentIds.includes(d)) ?? null;
      if (dept !== null) {
        const name = (await prisma.department.findUnique({ where: { id: dept }, select: { name: true } }))?.name ?? "A department";
        return fail(`${name} already uses the form "${o.name}".`, "departmentIds");
      }
    }
    const data = {
      name: v.name,
      sections: v.sections as unknown as Prisma.InputJsonValue,
      fields: v.fields as unknown as Prisma.InputJsonValue,
      designationIds,
      departmentIds,
    };
    await prisma.$transaction(async (tx) => {
      const t = id ? await tx.reportTemplate.update({ where: { id }, data }) : await tx.reportTemplate.create({ data: { ...data, isDefault: false } });
      await writeAudit({ actorId: actor.id, action: id ? "UPDATE" : "CREATE", entity: "ReportTemplate", entityId: t.id, after: { name: v.name, fields: v.fields.length, designationIds, departmentIds } }, tx);
    });
    revalidateSettings();
    revalidatePath("/daily-reports");
    return ok(id ? "Form saved" : "Form added");
  });
}

export async function deleteReportForm(id: number): Promise<SettingsResult> {
  return guarded("deleteReportForm", async () => {
    const actor = await actionUser("settings.manage");
    z.number().int().positive().parse(id);
    const t = await prisma.reportTemplate.findUnique({ where: { id } });
    if (!t) return fail("This form no longer exists.");
    if (t.isDefault) return fail("The default form can't be deleted. Change it instead.");
    await prisma.$transaction(async (tx) => {
      await tx.reportTemplate.delete({ where: { id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "ReportTemplate", entityId: id, before: { name: t.name } }, tx);
    });
    revalidateSettings();
    revalidatePath("/daily-reports");
    return ok(`${t.name} deleted. Those people now use the default form.`);
  });
}

// ---- Phone browser (per role) -------------------------------------------------------

/**
 * Settings → Mobile app → Phone browser: may people with this role use the website in a browser
 * on an Android phone? Off = they must use the app there; computers, tablets and iPhones are not
 * affected. Anyone already signed in on a phone browser is sent to /app on their next page.
 */
export async function savePhoneWeb(roleId: number, allowed: boolean): Promise<SettingsResult> {
  return guarded("savePhoneWeb", async () => {
    const actor = await actionUser("settings.manage", "mobile.manage", "access.manage");
    const parsed = z.object({ roleId: z.number().int().positive(), allowed: z.boolean() }).safeParse({ roleId, allowed });
    if (!parsed.success) return fail("Pick a role.");
    const role = await prisma.accessRole.findUnique({ where: { id: parsed.data.roleId }, select: { id: true, name: true, systemKey: true, phoneWeb: true } });
    if (!role) return fail("That role no longer exists. Reload the page.");
    if (role.systemKey === "SUPER_ADMIN" && !actor.isSuperAdmin) return fail("Only a Super Admin can change this for the Super Admin role.");
    if (role.phoneWeb === parsed.data.allowed) return ok("Already saved");
    await prisma.accessRole.update({ where: { id: role.id }, data: { phoneWeb: parsed.data.allowed } });
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "AccessRole", entityId: String(role.id), before: { name: role.name, phoneWeb: role.phoneWeb }, after: { name: role.name, phoneWeb: parsed.data.allowed } });
    revalidateSettings();
    revalidatePath("/access");
    return ok(parsed.data.allowed ? `${role.name}: website allowed on phones` : `${role.name}: mobile app only on phones`);
  });
}

// ---- Phone browser (per department and per person) -----------------------------------

const choiceSchema = z.enum(["follow", "app", "allow"]);
const choiceWords: Record<PhoneWebChoice, string> = { follow: "follows the role", app: "mobile app only on phones", allow: "website allowed on phones" };

/**
 * A department's phone browser rule: "app" / "allow" for everyone in it (unless a person has their
 * own setting), or "follow" each person's role. It covers everyone in the department, so only
 * someone who reaches every employee may change it.
 */
export async function savePhoneWebDepartment(departmentId: number, choice: PhoneWebChoice): Promise<SettingsResult> {
  return guarded("savePhoneWebDepartment", async () => {
    const actor = await actionUser("settings.manage", "mobile.manage", "access.manage");
    const parsed = z.object({ departmentId: z.number().int().positive(), choice: choiceSchema }).safeParse({ departmentId, choice });
    if (!parsed.success) return fail("Pick a department and a setting.");
    if ((await scopeEmployeeIds(actor)) !== null) return fail("A department's setting covers everyone in it. Ask someone who can see every employee.");
    const dept = await prisma.department.findUnique({ where: { id: parsed.data.departmentId }, select: { id: true, name: true, phoneWeb: true } });
    if (!dept) return fail("That department no longer exists. Reload the page.");
    const next = valueOf(parsed.data.choice);
    if (dept.phoneWeb === next) return ok("Already saved");
    await prisma.department.update({ where: { id: dept.id }, data: { phoneWeb: next } });
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Department", entityId: String(dept.id), before: { name: dept.name, phoneWeb: choiceOf(dept.phoneWeb) }, after: { name: dept.name, phoneWeb: parsed.data.choice } });
    revalidateSettings();
    return ok(`${dept.name}: ${choiceWords[parsed.data.choice]}`);
  });
}

/** One person's phone browser rule: "app" / "allow" whatever their department and role say, or "follow" them. */
export async function savePhoneWebPerson(employeeId: number, choice: PhoneWebChoice): Promise<SettingsResult> {
  return guarded("savePhoneWebPerson", async () => {
    const actor = await actionUser("settings.manage", "mobile.manage", "access.manage");
    const parsed = z.object({ employeeId: z.number().int().positive(), choice: choiceSchema }).safeParse({ employeeId, choice });
    if (!parsed.success) return fail("Pick a person and a setting.");
    const e = await prisma.employee.findFirst({
      where: { id: parsed.data.employeeId, deletedAt: null },
      select: { id: true, fullName: true, phoneWeb: true, user: { select: { role: true } } },
    });
    if (!e || !(await canReachEmployee(actor, e.id))) return fail("That person isn't in your list. Reload the page.");
    if (e.user?.role === "SUPER_ADMIN" && !actor.isSuperAdmin) return fail("Only a Super Admin can change this for a Super Admin.");
    const next = valueOf(parsed.data.choice);
    if (e.phoneWeb === next) return ok("Already saved");
    await prisma.employee.update({ where: { id: e.id }, data: { phoneWeb: next } });
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Employee", entityId: String(e.id), before: { name: e.fullName, phoneWeb: choiceOf(e.phoneWeb) }, after: { name: e.fullName, phoneWeb: parsed.data.choice } });
    revalidateSettings();
    return ok(`${e.fullName}: ${choiceWords[parsed.data.choice]}`);
  });
}
