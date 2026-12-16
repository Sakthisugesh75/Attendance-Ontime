"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { notifyUsers } from "@/lib/notifications";
import type { Adjustment } from "@/lib/payroll/calculate";
import { dropSheet, readSheet, SheetError, storeSheet, type StoredSheet } from "@/lib/payroll/import";
import { buildImportRows, codeFromHeader, duplicateRows, type ImportRow } from "@/lib/payroll/import-map";
import { employedDaysIn, employeePay, payrollSettings, payslipsUsing, type EmployeePay } from "@/lib/payroll/queries";
import { lockNotBefore } from "@/lib/payroll/lock";
import { computeMonth, detailsFor, payslipData, recalculate, toJson } from "@/lib/payroll/run";
import { payslipEditSchema, payslipTotals, type PayslipEditInput } from "@/lib/payroll/edit";
import { readAdjustments, readDetails, readLines } from "@/lib/payroll/types";
import { prisma } from "@/lib/prisma";
import { actionUser, Forbidden, scopeEmployeeIds, type SessionUser } from "@/lib/session";
import { setSetting } from "@/lib/settings";
import { formatDate, istDate, monthDates, monthLabel, ymdToDb } from "@/lib/time";
import { formatRupees } from "@/lib/validations/expenses";
import {
  adjustmentSchema,
  componentSchema,
  DEFAULT_COMPONENTS,
  importSchema,
  monthSchema,
  payInfoSchema,
  payrollSettingsSchema,
  salarySchema,
  unlockSchema,
  type AdjustmentInput,
  type ComponentInput,
  type ImportInput,
  type PayInfoInput,
  type SalaryInput,
} from "@/lib/validations/payroll";

export type PayrollResult = { ok: true; message: string } | { ok: false; error: string; field?: string };
type DataResult<T> = { ok: true; data: T } | { ok: false; error: string };

const fail = (error: string, field?: string): PayrollResult => ({ ok: false, error, field });
const done = (message: string): PayrollResult => {
  revalidatePath("/payroll");
  revalidatePath("/payslips");
  return { ok: true, message };
};

async function guarded<T extends { ok: boolean }>(name: string, fn: () => Promise<T>): Promise<T | { ok: false; error: string }> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Forbidden || err instanceof SheetError) return { ok: false, error: err.message };
    if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Check the details and try again." };
    console.error(`${name} failed`, err);
    return { ok: false, error: "Something went wrong. Try again." };
  }
}

const firstIssue = (e: z.ZodError) => fail(e.issues[0]!.message, String(e.issues[0]!.path[0] ?? ""));

/**
 * payroll.manage, and the employee within the actor's reach. Changes to a person's own pay need
 * someone else (Super Admins excepted), like approving your own request or expense claim.
 */
async function manager(employeeId?: number, { readOnly = false } = {}): Promise<{ actor: SessionUser; reach: number[] | null }> {
  const actor = await actionUser("payroll.manage");
  const reach = await scopeEmployeeIds(actor);
  if (employeeId !== undefined && reach !== null && !reach.includes(employeeId)) throw new Forbidden("This person isn't in the part of the team you look after.");
  if (employeeId !== undefined && !readOnly && !actor.isSuperAdmin && employeeId === actor.employeeId) throw new Forbidden("You can't change your own pay. Ask another payroll admin or a Super Admin.");
  return { actor, reach };
}

/**
 * Company-wide pay settings (salary parts, how pay is worked out) change everyone's pay, so only a
 * payroll manager who looks after the whole company may change them: a manager limited to part of
 * the team could otherwise change pay outside it, or their own (e.g. HRA as a percent of Basic).
 */
async function companyWide() {
  const m = await manager();
  if (m.reach !== null) throw new Forbidden("Only a payroll admin who looks after the whole company can change company-wide pay settings.");
  return m;
}

// ---- Salary parts ------------------------------------------------------------------

export async function saveComponent(id: number | null, input: ComponentInput): Promise<PayrollResult> {
  return guarded("saveComponent", async () => {
    const { actor } = await companyWide();
    if (id !== null) z.number().int().positive().parse(id);
    const parsed = componentSchema.safeParse(input);
    if (!parsed.success) return firstIssue(parsed.error);
    const v = parsed.data;
    const clash = await prisma.payComponent.findFirst({ where: { code: v.code, ...(id && { id: { not: id } }) } });
    if (clash) return fail(`${clash.name} already uses the code ${v.code}.`, "code");
    if (v.isBasic) {
      const other = await prisma.payComponent.findFirst({ where: { isBasic: true, isActive: true, ...(id && { id: { not: id } }) } });
      if (other && v.isActive) return fail(`${other.name} is already the Basic part. Turn that off first.`, "isBasic");
    }
    const before = id ? await prisma.payComponent.findUnique({ where: { id } }) : null;
    if (id && !before) return fail("This salary part no longer exists.");
    // Switching a part in use between earning and deduction is allowed (the dialog warns first):
    // past payslips keep their printed lines; salaries and draft months use the new kind when calculated.
    await prisma.$transaction(async (tx) => {
      const c = id
        ? await tx.payComponent.update({ where: { id }, data: { ...v, slabs: v.slabs ? toJson(v.slabs) : Prisma.DbNull } })
        : await tx.payComponent.create({ data: { ...v, slabs: v.slabs ? toJson(v.slabs) : undefined } });
      await writeAudit({ actorId: actor.id, action: id ? "UPDATE" : "CREATE", entity: "PayComponent", entityId: c.id, before: before ?? undefined, after: v }, tx);
    });
    return done(id ? `${v.name} saved` : `${v.name} added`);
  });
}

export async function deleteComponent(id: number): Promise<PayrollResult> {
  return guarded("deleteComponent", async () => {
    const { actor } = await companyWide();
    z.number().int().positive().parse(id);
    const c = await prisma.payComponent.findUnique({ where: { id }, include: { _count: { select: { lines: true } } } });
    if (!c) return fail("This salary part no longer exists.");
    const onPayslips = await payslipsUsing(id);
    // Payslips print a copy of each line, so they keep this part either way. A Super Admin may delete
    // a part that is in use: it comes off every salary that has it (in the audit log below).
    if (!actor.isSuperAdmin) {
      if (onPayslips > 0) return fail(`${c.name} is on payslips. Turn it off instead so those payslips stay as they are, or ask a Super Admin to delete it.`);
      if (c._count.lines) return fail(`${c.name} is in ${c._count.lines} salar${c._count.lines === 1 ? "y" : "ies"}. Turn it off instead.`);
    }
    await prisma.$transaction(async (tx) => {
      const salaryLines = c._count.lines ? await tx.salaryLine.findMany({ where: { componentId: id }, select: { structureId: true, amount: true } }) : [];
      if (salaryLines.length) await tx.salaryLine.deleteMany({ where: { componentId: id } });
      await tx.payComponent.delete({ where: { id } });
      await writeAudit(
        {
          actorId: actor.id,
          action: "DELETE",
          entity: "PayComponent",
          entityId: id,
          before: { name: c.name, code: c.code, kind: c.kind, onPayslips, salaryLines: salaryLines.map((l) => ({ structureId: l.structureId, amount: Number(l.amount) })) },
        },
        tx,
      );
    });
    const n = c._count.lines;
    return done(`${c.name} deleted${n ? ` and taken off ${n} salar${n === 1 ? "y" : "ies"}` : ""}${onPayslips ? ". Payslips that print it keep it" : ""}`);
  });
}

/** Adds Basic, HRA, Special allowance, PF, ESI, professional tax and TDS when there are no parts yet. */
export async function addDefaultComponents(): Promise<PayrollResult> {
  return guarded("addDefaultComponents", async () => {
    const { actor } = await companyWide();
    if (await prisma.payComponent.count()) return fail("Salary parts already exist. Add any others one by one.");
    const parts = DEFAULT_COMPONENTS.map((c) => componentSchema.parse(c));
    await prisma.$transaction(async (tx) => {
      for (const p of parts) {
        const c = await tx.payComponent.create({ data: { ...p, slabs: p.slabs ? toJson(p.slabs) : undefined } });
        await writeAudit({ actorId: actor.id, action: "CREATE", entity: "PayComponent", entityId: c.id, after: p }, tx);
      }
    });
    return done("The usual salary parts are added. Check the professional tax slabs for your state.");
  });
}

export async function savePayrollSettings(input: z.input<typeof payrollSettingsSchema>): Promise<PayrollResult> {
  return guarded("savePayrollSettings", async () => {
    const { actor } = await companyWide();
    const parsed = payrollSettingsSchema.safeParse(input);
    if (!parsed.success) return firstIssue(parsed.error);
    const before = await payrollSettings();
    await setSetting("payroll", parsed.data);
    await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "CompanySetting", entityId: "payroll", before, after: parsed.data });
    return done("Payroll settings saved. Calculate a draft month again to use them.");
  });
}

// ---- A person's salary and bank details --------------------------------------------

export async function loadEmployeePay(employeeId: number): Promise<DataResult<EmployeePay>> {
  return guarded("loadEmployeePay", async () => {
    z.number().int().positive().parse(employeeId);
    const { actor } = await manager(employeeId, { readOnly: true });
    const data = await employeePay(employeeId, { superAdmin: actor.isSuperAdmin });
    return data ? { ok: true as const, data } : { ok: false as const, error: "This person no longer exists." };
  });
}

export async function saveSalary(employeeId: number, input: SalaryInput): Promise<PayrollResult> {
  return guarded("saveSalary", async () => {
    z.number().int().positive().parse(employeeId);
    const { actor } = await manager(employeeId);
    const parsed = salarySchema.safeParse(input);
    if (!parsed.success) return firstIssue(parsed.error);
    const v = parsed.data;
    const e = await prisma.employee.findFirst({ where: { id: employeeId, deletedAt: null }, select: { fullName: true, joiningDate: true } });
    if (!e) return fail("This person no longer exists.");
    // Locked payslips are copies, so a new salary never changes them. Others pick a date after the
    // last locked month so the salary history keeps explaining those payslips; a Super Admin may not.
    const locked = actor.isSuperAdmin ? null : await prisma.payrollRun.findFirst({ where: { status: "LOCKED", month: { gte: v.effectiveFrom.slice(0, 7) }, payslips: { some: { employeeId } } }, select: { month: true } });
    if (locked) return fail(`${monthLabel(locked.month)} is already locked for ${e.fullName}. Pick a date after it.`, "effectiveFrom");
    const parts = await prisma.payComponent.findMany({ where: { isActive: true, calc: "FIXED" }, select: { id: true, name: true, isBasic: true, kind: true } });
    const allowed = new Set(parts.map((p) => p.id));
    const lines = v.amounts.filter((a) => allowed.has(a.componentId) && a.amount > 0);
    if (!lines.length) return fail("Enter at least one amount.");
    // PF, ESI wages, gratuity and percent-of-Basic parts all work from Basic: without it they'd quietly be 0.
    const basic = parts.find((p) => p.isBasic && p.kind === "EARNING");
    if (basic && !lines.some((l) => l.componentId === basic.id)) return fail(`Enter the ${basic.name}. PF, gratuity and parts worked out as a percent of it need it.`);
    const exists = await prisma.salaryStructure.findUnique({ where: { employeeId_effectiveFrom: { employeeId, effectiveFrom: ymdToDb(v.effectiveFrom) } }, include: { lines: true } });
    await prisma.$transaction(async (tx) => {
      if (exists) await tx.salaryStructure.delete({ where: { id: exists.id } });
      const s = await tx.salaryStructure.create({
        data: {
          employeeId,
          effectiveFrom: ymdToDb(v.effectiveFrom),
          note: v.note || null,
          createdById: actor.id,
          createdByName: actor.name,
          lines: { create: lines.map((l) => ({ componentId: l.componentId, amount: l.amount })) },
        },
      });
      await writeAudit(
        {
          actorId: actor.id,
          action: exists ? "UPDATE" : "CREATE",
          entity: "SalaryStructure",
          entityId: s.id,
          before: exists ? { effectiveFrom: v.effectiveFrom, lines: exists.lines.map((l) => ({ componentId: l.componentId, amount: Number(l.amount) })) } : undefined,
          after: { employee: e.fullName, effectiveFrom: v.effectiveFrom, lines, note: v.note },
        },
        tx,
      );
    });
    return done(`Salary saved for ${e.fullName} from ${formatDate(v.effectiveFrom)}`);
  });
}

export async function deleteSalary(structureId: number): Promise<PayrollResult> {
  return guarded("deleteSalary", async () => {
    z.number().int().positive().parse(structureId);
    const s = await prisma.salaryStructure.findUnique({ where: { id: structureId }, include: { employee: { select: { fullName: true } }, lines: true } });
    if (!s) return fail("This salary no longer exists.");
    const { actor } = await manager(s.employeeId);
    const month = s.effectiveFrom.toISOString().slice(0, 7);
    const locked = actor.isSuperAdmin ? null : await prisma.payrollRun.findFirst({ where: { status: "LOCKED", month: { gte: month }, payslips: { some: { employeeId: s.employeeId } } } });
    if (locked) return fail("Locked payslips were worked out from this salary, so it stays. Add a new salary instead, or ask a Super Admin.");
    await prisma.$transaction(async (tx) => {
      await tx.salaryStructure.delete({ where: { id: structureId } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "SalaryStructure", entityId: structureId, before: { employee: s.employee.fullName, effectiveFrom: s.effectiveFrom.toISOString().slice(0, 10), lines: s.lines.map((l) => ({ componentId: l.componentId, amount: Number(l.amount) })) } }, tx);
    });
    return done("Salary removed");
  });
}

export async function savePayInfo(employeeId: number, input: PayInfoInput): Promise<PayrollResult> {
  return guarded("savePayInfo", async () => {
    z.number().int().positive().parse(employeeId);
    const { actor } = await manager(employeeId);
    const parsed = payInfoSchema.safeParse(input);
    if (!parsed.success) return firstIssue(parsed.error);
    const e = await prisma.employee.findFirst({ where: { id: employeeId, deletedAt: null }, select: { fullName: true, payInfo: true } });
    if (!e) return fail("This person no longer exists.");
    const mask = (v: { accountNumber?: string | null } | null) => (v ? { ...v, accountNumber: v.accountNumber ? `…${v.accountNumber.slice(-4)}` : null } : undefined);
    await prisma.$transaction(async (tx) => {
      await tx.employeePayInfo.upsert({ where: { employeeId }, create: { employeeId, ...parsed.data }, update: parsed.data });
      // The audit log keeps only the last 4 digits of the account number.
      await writeAudit({ actorId: actor.id, action: e.payInfo ? "UPDATE" : "CREATE", entity: "EmployeePayInfo", entityId: employeeId, before: mask(e.payInfo), after: { employee: e.fullName, ...mask(parsed.data) } }, tx);
    });
    return done(`Bank details saved for ${e.fullName}`);
  });
}

// ---- Monthly run -------------------------------------------------------------------

/** Creates or refreshes the month's DRAFT payroll for the people in reach (keeps their adjustments). */
export async function calculatePayroll(month: string): Promise<PayrollResult> {
  return guarded("calculatePayroll", async () => {
    const { actor, reach } = await manager();
    monthSchema.parse(month);
    if (month > istDate().slice(0, 7)) return fail("That month hasn't started yet.");
    const run = await prisma.payrollRun.findUnique({ where: { month }, include: { payslips: { select: { id: true, employeeId: true, adjustments: true } } } });
    if (run?.status === "LOCKED") return fail(`${monthLabel(month)} is locked. Unlock it first to calculate again.`);
    if (run?.source === "IMPORTED") return fail(`${monthLabel(month)} was imported from Excel. Delete the draft first to calculate it from attendance.`);

    const keep = new Map<number, Adjustment[]>((run?.payslips ?? []).map((p) => [p.employeeId, readAdjustments(p.adjustments)]));
    const { slips, missing } = await computeMonth(month, reach, keep);
    const ours = new Set(slips.map((s) => s.employeeId));
    const stale = (run?.payslips ?? []).filter((p) => (reach === null || reach.includes(p.employeeId)) && !ours.has(p.employeeId)).map((p) => p.id);

    await prisma.$transaction(
      async (tx) => {
        if (run && !(await stillDraft(tx, run.id))) throw new Forbidden(LOCKED_MEANWHILE);
        const r = run
          ? await tx.payrollRun.update({ where: { id: run.id }, data: { calculatedAt: new Date() } })
          : await tx.payrollRun.create({ data: { month, status: "DRAFT", source: "CALCULATED", calculatedAt: new Date() } });
        if (stale.length) await tx.payslip.deleteMany({ where: { id: { in: stale } } });
        for (const s of slips) {
          const data = { ...payslipData(s.result), details: toJson(s.details), source: "CALCULATED" as const };
          await tx.payslip.upsert({ where: { runId_employeeId: { runId: r.id, employeeId: s.employeeId } }, create: { runId: r.id, employeeId: s.employeeId, ...data }, update: data });
        }
        await writeAudit(
          { actorId: actor.id, action: "PAYROLL_CALCULATE", entity: "PayrollRun", entityId: r.id, after: { month, payslips: slips.length, gross: sum(slips.map((s) => s.result.gross)), net: sum(slips.map((s) => s.result.net)), missingSalary: missing } },
          tx,
        );
      },
      { timeout: 60_000 },
    );
    const n = slips.length;
    return done(`${monthLabel(month)}: ${n} payslip${n === 1 ? "" : "s"} worked out${missing ? ` · ${missing} without a salary` : ""}`);
  });
}

const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;

const LOCKED_MEANWHILE = "This month was locked a moment ago. Unlock it to make changes.";

/**
 * Holds the month's row until the transaction ends and says whether it is still a draft. A lock
 * at the same moment either waits for this change or wins, so nothing lands on a locked month.
 */
async function stillDraft(tx: Prisma.TransactionClient, runId: number): Promise<boolean> {
  const rows = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM PayrollRun WHERE id = ${runId} FOR UPDATE`;
  return rows[0]?.status === "DRAFT";
}

/**
 * A payslip HR may change: its month is a draft, or the actor is a Super Admin (who may change a
 * locked month's payslips without unlocking it; everyone else unlocks first).
 */
async function changeablePayslip(payslipId: number) {
  z.number().int().positive().parse(payslipId);
  const p = await prisma.payslip.findUnique({ where: { id: payslipId }, include: { run: true } });
  if (!p) throw new Forbidden("This payslip no longer exists.");
  const ctx = await manager(p.employeeId);
  if (p.run.status === "LOCKED" && !ctx.actor.isSuperAdmin) throw new Forbidden(`${monthLabel(p.run.month)} is locked. Unlock it to make changes.`);
  return { p, ...ctx };
}

/** Inside the change's transaction: a draft must still be a draft (a Super Admin may change a locked month). */
async function guardDraft(tx: Prisma.TransactionClient, runId: number, actor: SessionUser) {
  if (!actor.isSuperAdmin && !(await stillDraft(tx, runId))) throw new Forbidden(LOCKED_MEANWHILE);
}

const maskDetails = <T extends { accountNumber?: string | null }>(d: T) => ({ ...d, accountNumber: d.accountNumber ? `…${d.accountNumber.slice(-4)}` : null });

async function saveAdjustments(payslipId: number, change: (list: Adjustment[]) => Adjustment[], what: (list: Adjustment[]) => unknown) {
  const { p, actor } = await changeablePayslip(payslipId);
  const details = readDetails(p.details);
  const before = readAdjustments(p.adjustments);
  const next = change(before);
  const re = recalculate(details, next);
  // Imported or hand-edited payslips have no saved inputs to work out again: the adjustments change
  // gross, deductions and net directly (an imported gross may not be the sum of its lines).
  const kindSum = (list: Adjustment[], k: Adjustment["kind"]) => list.filter((a) => a.kind === k).reduce((s, a) => s + a.amount, 0);
  const dE = kindSum(next, "EARNING") - kindSum(before, "EARNING");
  const dD = kindSum(next, "DEDUCTION") - kindSum(before, "DEDUCTION");
  const data = re
    ? { ...payslipData(re.result), adjustments: next.length ? toJson(next) : Prisma.DbNull, details: toJson(re.details) }
    : {
        gross: sum([Number(p.gross), dE]),
        deductions: sum([Number(p.deductions), dD]),
        net: Math.max(0, sum([Number(p.net), dE, -dD])),
        adjustments: next.length ? toJson(next) : Prisma.DbNull,
      };
  const net = Number(data.net);
  await prisma.$transaction(async (tx) => {
    await guardDraft(tx, p.runId, actor);
    await tx.payslip.update({ where: { id: p.id }, data });
    await writeAudit(
      {
        actorId: actor.id,
        action: "PAYSLIP_ADJUST",
        entity: "Payslip",
        entityId: p.id,
        before: { adjustments: before, net: Number(p.net) },
        after: { employee: details.name, month: p.run.month, change: what(before), net, ...(p.run.status === "LOCKED" && { lockedMonth: true }) },
      },
      tx,
    );
  });
  return done(`Net pay is now ${formatRupees(net)}`);
}

export async function addAdjustment(payslipId: number, input: AdjustmentInput): Promise<PayrollResult> {
  return guarded("addAdjustment", async () => {
    const parsed = adjustmentSchema.safeParse(input);
    if (!parsed.success) return firstIssue(parsed.error);
    const a: Adjustment = { ...parsed.data, note: parsed.data.note || null };
    return saveAdjustments(
      payslipId,
      (list) => {
        if (list.length >= 20) throw new Forbidden("A payslip can have up to 20 adjustments.");
        return [...list, a];
      },
      () => ({ added: a }),
    );
  });
}

export async function removeAdjustment(payslipId: number, index: number): Promise<PayrollResult> {
  return guarded("removeAdjustment", async () => {
    z.number().int().min(0).parse(index);
    return saveAdjustments(
      payslipId,
      (list) => {
        if (!list[index]) throw new Forbidden("This adjustment was already removed. Refresh to see the payslip.");
        return list.filter((_, i) => i !== index);
      },
      (list) => ({ removed: list[index] }),
    );
  });
}

/**
 * Edits a payslip by hand: days, every line, and the name, job and bank numbers it prints.
 * Gross, deductions and net are worked out again from the lines and adjustments. Once lines or
 * days change, the payslip can't be worked out from its saved inputs any more (adjustments then
 * change the totals directly); "Calculate again" on a draft month still replaces it.
 */
export async function editPayslip(payslipId: number, input: PayslipEditInput): Promise<PayrollResult> {
  return guarded("editPayslip", async () => {
    const parsed = payslipEditSchema.safeParse(input);
    if (!parsed.success) return firstIssue(parsed.error);
    const v = parsed.data;
    const { p, actor } = await changeablePayslip(payslipId);
    const details = readDetails(p.details);
    const adjustments = readAdjustments(p.adjustments);
    const oldLines = readLines(p.lines);
    const lines = v.lines.map((l) => ({ ...l, code: l.code || "" }));
    const totals = payslipTotals(lines, adjustments);
    const days = { monthDays: v.monthDays, employedDays: v.employedDays, payableDays: v.payableDays, lopDays: v.lopDays, overtimeHours: v.overtimeHours };
    const oldDays = { monthDays: Number(p.monthDays), employedDays: Number(p.employedDays), payableDays: Number(p.payableDays), lopDays: Number(p.lopDays), overtimeHours: Number(p.overtimeHours) };
    const payChanged = JSON.stringify(lines) !== JSON.stringify(oldLines) || JSON.stringify(days) !== JSON.stringify(oldDays);
    const { calc, ...rest } = details;
    const nextDetails = { ...rest, ...v.details, ...(!payChanged && calc && { calc }) };
    const snapshot = (d: typeof v.details) => maskDetails({ name: d.name, code: d.code, designation: d.designation, department: d.department, joiningDate: d.joiningDate, pan: d.pan, uan: d.uan, esiNumber: d.esiNumber, bankName: d.bankName, accountNumber: d.accountNumber, ifsc: d.ifsc });

    await prisma.$transaction(async (tx) => {
      await guardDraft(tx, p.runId, actor);
      await tx.payslip.update({ where: { id: p.id }, data: { ...days, ...totals, lines: toJson(lines), details: toJson(nextDetails) } });
      await writeAudit(
        {
          actorId: actor.id,
          action: "PAYSLIP_EDIT",
          entity: "Payslip",
          entityId: p.id,
          before: { ...oldDays, gross: Number(p.gross), deductions: Number(p.deductions), net: Number(p.net), lines: oldLines, details: snapshot(details) },
          after: { employee: v.details.name, month: p.run.month, ...days, ...totals, lines, details: snapshot(v.details), ...(p.run.status === "LOCKED" && { lockedMonth: true }) },
          reason: v.reason || null,
        },
        tx,
      );
    });
    return done(`Payslip saved. Net pay is ${formatRupees(totals.net)}`);
  });
}

/** Removes one person's payslip from a month (draft, or any month for a Super Admin). */
export async function deletePayslip(payslipId: number, reason = ""): Promise<PayrollResult> {
  return guarded("deletePayslip", async () => {
    const why = z.string().trim().max(500, "Keep the reason under 500 characters").parse(reason);
    const { p, actor } = await changeablePayslip(payslipId);
    const details = readDetails(p.details);
    await prisma.$transaction(async (tx) => {
      await guardDraft(tx, p.runId, actor);
      await tx.payslip.delete({ where: { id: p.id } });
      await writeAudit(
        {
          actorId: actor.id,
          action: "DELETE",
          entity: "Payslip",
          entityId: p.id,
          before: {
            employee: details.name,
            code: details.code,
            month: p.run.month,
            status: p.run.status,
            source: p.source,
            gross: Number(p.gross),
            deductions: Number(p.deductions),
            net: Number(p.net),
            payableDays: Number(p.payableDays),
            lopDays: Number(p.lopDays),
            lines: readLines(p.lines),
            adjustments: readAdjustments(p.adjustments),
          },
          reason: why || null,
        },
        tx,
      );
    });
    return done(`${details.name}'s payslip for ${monthLabel(p.run.month)} deleted`);
  });
}

/** Every payslip of the run must be within the actor's reach to lock, unlock or delete it. */
async function wholeRun(month: string) {
  const { actor, reach } = await manager();
  monthSchema.parse(month);
  const run = await prisma.payrollRun.findUnique({ where: { month }, include: { payslips: { select: { employeeId: true, net: true, employee: { select: { userId: true } } } } } });
  if (!run) throw new Forbidden(`There is no payroll for ${monthLabel(month)} yet.`);
  if (reach !== null && run.payslips.some((p) => !reach.includes(p.employeeId))) {
    throw new Forbidden("This month has payslips for people outside the part of the team you look after. Ask someone who handles everyone.");
  }
  return { actor, run };
}

export async function lockPayroll(month: string): Promise<PayrollResult> {
  return guarded("lockPayroll", async () => {
    const { actor, run } = await wholeRun(month);
    if (run.status === "LOCKED") return fail(`${monthLabel(month)} is already locked.`);
    if (!run.payslips.length) return fail("There are no payslips to lock. Calculate the month first.");
    const wait = lockNotBefore(month, istDate(), (await payrollSettings()).lockFromDay);
    if (wait) return fail(`${monthLabel(month)} can be locked from ${formatDate(wait)}, once its attendance is complete. Change this in Payroll → Setup.`);
    const updated = await prisma.$transaction(async (tx) => {
      const r = await tx.payrollRun.updateMany({ where: { id: run.id, status: "DRAFT" }, data: { status: "LOCKED", lockedAt: new Date(), lockedById: actor.id, lockedByName: actor.name } });
      if (!r.count) return false;
      await writeAudit({ actorId: actor.id, action: "PAYROLL_LOCK", entity: "PayrollRun", entityId: run.id, after: { month, payslips: run.payslips.length, net: sum(run.payslips.map((p) => Number(p.net))) } }, tx);
      return true;
    });
    if (!updated) return fail("Someone else changed this month a moment ago. Refresh to see it.");
    const users = run.payslips.map((p) => p.employee.userId).filter((u): u is number => !!u);
    await notifyUsers(users, { title: `Your payslip for ${monthLabel(month)} is ready`, body: "Open My payslips to see it and download the PDF.", link: "/payslips" }).catch((e) => console.error("notify failed", e));
    return done(`${monthLabel(month)} locked. ${users.length} ${users.length === 1 ? "person was" : "people were"} told their payslip is ready.`);
  });
}

export async function unlockPayroll(month: string, reason: string): Promise<PayrollResult> {
  return guarded("unlockPayroll", async () => {
    const why = unlockSchema.safeParse(reason);
    if (!why.success) return fail(why.error.issues[0]!.message, "reason");
    const { actor, run } = await wholeRun(month);
    if (run.status !== "LOCKED") return fail(`${monthLabel(month)} isn't locked.`);
    await prisma.$transaction(async (tx) => {
      await tx.payrollRun.update({ where: { id: run.id }, data: { status: "DRAFT", lockedAt: null, lockedById: null, lockedByName: null } });
      await writeAudit({ actorId: actor.id, action: "PAYROLL_UNLOCK", entity: "PayrollRun", entityId: run.id, before: { status: "LOCKED", lockedBy: run.lockedByName }, after: { month, status: "DRAFT" }, reason: why.data }, tx);
    });
    return done(`${monthLabel(month)} unlocked. Employees can't see these payslips until it's locked again.`);
  });
}

/**
 * Deletes a month's payroll with all its payslips. A draft: anyone who manages payroll for the
 * whole run. A locked month: Super Admins only, typing the month's name (e.g. "November 2026")
 * to confirm, since employees lose those payslips.
 */
export async function deleteDraftPayroll(month: string, options: { confirm?: string; reason?: string } = {}): Promise<PayrollResult> {
  return guarded("deleteDraftPayroll", async () => {
    const opts = z.object({ confirm: z.string().max(50).default(""), reason: z.string().trim().max(500, "Keep the reason under 500 characters").default("") }).parse(options);
    const { actor, run } = await wholeRun(month);
    const locked = run.status === "LOCKED";
    if (locked && !actor.isSuperAdmin) return fail(`${monthLabel(month)} is locked. Unlock it first.`);
    if (locked && opts.confirm.trim().toLowerCase() !== monthLabel(month).toLowerCase()) return fail(`Type ${monthLabel(month)} to confirm.`, "confirm");
    const deleted = await prisma.$transaction(async (tx) => {
      const r = await tx.payrollRun.deleteMany({ where: { id: run.id, ...(!actor.isSuperAdmin && { status: "DRAFT" as const }) } });
      if (!r.count) return false;
      await writeAudit(
        {
          actorId: actor.id,
          action: "DELETE",
          entity: "PayrollRun",
          entityId: run.id,
          before: { month, status: run.status, source: run.source, payslips: run.payslips.length, net: sum(run.payslips.map((p) => Number(p.net))), lockedBy: run.lockedByName },
          reason: opts.reason || null,
        },
        tx,
      );
      return true;
    });
    if (!deleted) return fail(LOCKED_MEANWHILE);
    return done(`${locked ? "Payroll" : "Draft"} for ${monthLabel(month)} deleted`);
  });
}

// ---- Import an old Excel salary sheet ----------------------------------------------

const importComponents = async () =>
  (await prisma.payComponent.findMany({ orderBy: [{ isActive: "desc" }, { sortOrder: "asc" }], select: { id: true, code: true, name: true, kind: true, isBasic: true } }));

export async function uploadSalarySheet(form: FormData): Promise<DataResult<StoredSheet>> {
  return guarded("uploadSalarySheet", async () => {
    await manager();
    const file = form.get("file");
    if (!(file instanceof File)) return { ok: false as const, error: "Choose an Excel file." };
    return { ok: true as const, data: await storeSheet(file, await importComponents()) };
  });
}

async function importRows(input: ImportInput, reach: number[] | null) {
  const v = importSchema.parse(input);
  const rows = await readSheet(v.token, v.sheet);
  if (v.headerRow > rows.length) throw new SheetError("The header row is below the end of the sheet.");
  const headers = rows[v.headerRow - 1] ?? [];
  const columns = headers.map((_, i) => v.columns[i] ?? { role: "ignore" as const, componentId: null });
  if (!columns.some((c) => c.role === "code" || c.role === "name")) throw new SheetError("Pick the employee code or name column.");
  if (!columns.some((c) => c.role === "gross" || c.role === "net" || c.role === "component" || c.role === "newEarning")) throw new SheetError("Pick at least the gross or net column, or the salary parts.");
  const [components, employees] = await Promise.all([
    importComponents(),
    prisma.employee.findMany({ where: { deletedAt: null, ...(reach && { id: { in: reach } }) }, select: { id: true, code: true, fullName: true, joiningDate: true, exitDate: true }, orderBy: { fullName: "asc" } }),
  ]);
  const built = buildImportRows(rows, v.headerRow, headers, columns, components, employees, v.picks);
  return { v, headers, columns, components, employees, built, dups: duplicateRows(built) };
}

export type ImportPreview = {
  month: string;
  existing: { status: "DRAFT" | "LOCKED"; source: "CALCULATED" | "IMPORTED"; count: number } | null;
  rows: (ImportRow & { employee: { name: string; code: string } | null; duplicate: boolean })[];
  totals: { gross: number; deductions: number; net: number };
  people: { id: number; code: string; name: string }[];
  newParts: string[];
};

export async function previewSalaryImport(input: ImportInput): Promise<DataResult<ImportPreview>> {
  return guarded("previewSalaryImport", async () => {
    const { reach } = await manager();
    const { v, headers, columns, employees, built, dups } = await importRows(input, reach);
    const byId = new Map(employees.map((e) => [e.id, e]));
    const run = await prisma.payrollRun.findUnique({ where: { month: v.month }, select: { status: true, source: true, _count: { select: { payslips: true } } } });
    const ok = built.filter((r) => r.employeeId !== null && !dups.has(r.rowNumber));
    return {
      ok: true as const,
      data: {
        month: v.month,
        existing: run ? { status: run.status, source: run.source, count: run._count.payslips } : null,
        rows: built.map((r) => {
          const e = r.employeeId ? byId.get(r.employeeId) : null;
          return { ...r, employee: e ? { name: e.fullName, code: e.code } : null, duplicate: dups.has(r.rowNumber) };
        }),
        totals: { gross: sum(ok.map((r) => r.gross)), deductions: sum(ok.map((r) => r.deductions)), net: sum(ok.map((r) => r.net)) },
        people: employees.map((e) => ({ id: e.id, code: e.code, name: e.fullName })),
        newParts: columns.flatMap((c, i) => (c.role === "newEarning" || c.role === "newDeduction" ? [String(headers[i] ?? `Column ${i + 1}`)] : [])),
      },
    };
  });
}

export async function saveSalaryImport(input: ImportInput, options: { replaceDraft: boolean; setSalary: boolean }): Promise<PayrollResult> {
  return guarded("saveSalaryImport", async () => {
    const { actor, reach } = await manager();
    const opts = z.object({ replaceDraft: z.boolean(), setSalary: z.boolean() }).parse(options);
    const { v, headers, columns, built, dups } = await importRows(input, reach);
    const ok = built.filter((r) => r.employeeId !== null && !dups.has(r.rowNumber));
    if (!ok.length) return fail("No rows matched an employee. Check the code and name columns.");
    if (!actor.isSuperAdmin && actor.employeeId && ok.some((r) => r.employeeId === actor.employeeId)) {
      return fail("This sheet has a row for you. You can't set your own pay: remove that row, or ask another payroll admin or a Super Admin to import it.");
    }

    const existing = await prisma.payrollRun.findUnique({ where: { month: v.month }, include: { payslips: { select: { employeeId: true } } } });
    if (existing?.status === "LOCKED") return fail(`${monthLabel(v.month)} is already locked. Unlock and delete it first if this sheet should replace it.`);
    if (existing && !opts.replaceDraft) return fail(`${monthLabel(v.month)} already has a draft payroll. Confirm to replace it.`);
    if (existing && reach !== null && existing.payslips.some((p) => !reach.includes(p.employeeId))) return fail("The draft for this month has people outside the part of the team you look after, so it can't be replaced.");

    const dates = monthDates(v.month);
    const ids = ok.map((r) => r.employeeId!);
    const [people, allComponents] = await Promise.all([detailsFor(ids), prisma.payComponent.findMany({ select: { id: true, code: true, calc: true, prorate: true } })]);
    const fixed = new Set(allComponents.filter((c) => c.calc === "FIXED").map((c) => c.id));
    const prorated = new Set(allComponents.filter((c) => c.prorate).map((c) => c.id));
    const taken = new Set(allComponents.map((c) => c.code));
    const maxSort = (await prisma.payComponent.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? 0;

    let salaries = 0;
    let salariesSkipped = 0;
    await prisma.$transaction(
      async (tx) => {
        // New parts for the columns marked "new earning / deduction".
        const newIds = new Map<number, { id: number; code: string }>();
        let order = maxSort;
        for (const [col, c] of columns.entries()) {
          if (c.role !== "newEarning" && c.role !== "newDeduction") continue;
          const name = String(headers[col] ?? `Column ${col + 1}`).trim().slice(0, 60) || `Column ${col + 1}`;
          const code = codeFromHeader(name, taken);
          order = Math.min(999, order + 10);
          const part = await tx.payComponent.create({ data: { name: name.length >= 2 ? name : `${name} pay`, code, kind: c.role === "newEarning" ? "EARNING" : "DEDUCTION", calc: "FIXED", prorate: true, sortOrder: order } });
          await writeAudit({ actorId: actor.id, action: "CREATE", entity: "PayComponent", entityId: part.id, after: { name: part.name, code, kind: part.kind, from: "salary sheet import" } }, tx);
          newIds.set(col, { id: part.id, code });
          fixed.add(part.id);
          prorated.add(part.id);
        }

        if (existing) await tx.payrollRun.delete({ where: { id: existing.id } });
        const run = await tx.payrollRun.create({
          data: { month: v.month, status: "LOCKED", source: "IMPORTED", calculatedAt: new Date(), lockedAt: new Date(), lockedById: actor.id, lockedByName: actor.name, note: `Imported from an Excel salary sheet` },
        });

        for (const r of ok) {
          const person = people.get(r.employeeId!);
          if (!person) continue;
          const lines = r.lines.map((l) => {
            const made = l.componentId === null ? newIds.get(l.col) : null;
            return { componentId: l.componentId ?? made?.id ?? null, code: l.code || made?.code || "", name: l.name, kind: l.kind, full: l.amount, amount: l.amount };
          });
          const employed = employedDaysIn(v.month, person.joining, person.exit) || dates.length;
          const payable = Math.min(dates.length, r.payableDays ?? Math.max(0, employed - r.lopDays));
          await tx.payslip.create({
            data: {
              runId: run.id,
              employeeId: r.employeeId!,
              monthDays: dates.length,
              employedDays: employed,
              payableDays: payable,
              lopDays: r.lopDays,
              overtimeHours: 0,
              gross: r.gross,
              deductions: r.deductions,
              net: r.net,
              lines: toJson(lines),
              details: toJson({ ...person.details, notes: r.warnings }),
              source: "IMPORTED",
            },
          });

          if (opts.setSalary) {
            // The sheet shows what was paid that month. A month with loss of pay or a part-month is
            // scaled back up to the full-month salary (parts paid in full stay as they are).
            if (payable <= 0) {
              salariesSkipped++;
              continue;
            }
            const scale = payable < dates.length ? dates.length / payable : 1;
            const amounts = lines
              .filter((l) => l.componentId !== null && fixed.has(l.componentId))
              .map((l) => ({ ...l, amount: prorated.has(l.componentId!) ? Math.round(l.amount * scale * 100) / 100 : l.amount }));
            if (!amounts.length) continue;
            const from = ymdToDb(dates[0]!);
            const clash = await tx.salaryStructure.findUnique({ where: { employeeId_effectiveFrom: { employeeId: r.employeeId!, effectiveFrom: from } } });
            if (clash) {
              salariesSkipped++;
              continue;
            }
            const s = await tx.salaryStructure.create({
              data: {
                employeeId: r.employeeId!,
                effectiveFrom: from,
                note: `From the ${monthLabel(v.month)} salary sheet: check the amounts`,
                createdById: actor.id,
                createdByName: actor.name,
                lines: { create: amounts.map((l) => ({ componentId: l.componentId!, amount: l.amount })) },
              },
            });
            await writeAudit({ actorId: actor.id, action: "CREATE", entity: "SalaryStructure", entityId: s.id, after: { employee: person.details.name, effectiveFrom: dates[0], from: "salary sheet import" } }, tx);
            salaries++;
          }
        }

        await writeAudit(
          {
            actorId: actor.id,
            action: "PAYROLL_IMPORT",
            entity: "PayrollRun",
            entityId: run.id,
            before: existing ? { replacedDraft: existing.payslips.length } : undefined,
            after: { month: v.month, payslips: ok.length, skippedRows: built.length - ok.length, gross: sum(ok.map((r) => r.gross)), net: sum(ok.map((r) => r.net)), newParts: newIds.size, salaries },
          },
          tx,
        );
      },
      { timeout: 120_000 },
    );
    await dropSheet(v.token);
    const skipped = built.length - ok.length;
    return done(
      `${monthLabel(v.month)}: ${ok.length} payslip${ok.length === 1 ? "" : "s"} imported${skipped ? ` · ${skipped} row${skipped === 1 ? "" : "s"} skipped` : ""}${
        opts.setSalary ? ` · ${salaries} salar${salaries === 1 ? "y" : "ies"} set from ${monthLabel(v.month)}${salariesSkipped ? ` (${salariesSkipped} already had one)` : ""}. Review them under Salaries.` : ""
      }`,
    );
  });
}
