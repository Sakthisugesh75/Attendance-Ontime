"use server";

import { Prisma, type Holiday } from "@prisma/client";
import { holidayClash, type BranchHoliday } from "@/lib/branch-rules";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recomputeRange } from "@/lib/attendance/service";
import { writeAudit } from "@/lib/audit";
import { recountLeaves } from "@/lib/leave-recount";
import { prisma } from "@/lib/prisma";
import { lockedMonthAmong } from "@/lib/requests";
import { actionUser, Forbidden, type SessionUser } from "@/lib/session";
import { dbToYmd, formatDate, monthLabel, ymdToDb } from "@/lib/time";
import { holidayDates, holidaySchema, newHolidaySchema, type HolidayInput, type NewHolidayInput } from "@/lib/validations/holidays";

export type HolidayResult = { ok: true; message: string } | { ok: false; error: string; field?: string };

const fail = (error: string, field?: string): HolidayResult => ({ ok: false, error, field });

const snapshot = (h: Holiday, branchIds: number[]) => ({ date: dbToYmd(h.date), name: h.name, type: h.type, isDeclared: h.isDeclared, branches: branchIds.length ? branchIds : "all" });

/** Holidays on these dates, with the branches each covers. */
async function holidaysOn(dates: string[]): Promise<BranchHoliday[]> {
  const rows = await prisma.holiday.findMany({ where: { date: { in: dates.map(ymdToDb) } }, include: { branches: { select: { branchId: true } } } });
  return rows.map((h) => ({ id: h.id, date: dbToYmd(h.date), name: h.name, branchIds: h.branches.map((b) => b.branchId) }));
}

/** Only branches that exist (a stale form could send a deleted one). */
async function validBranchIds(ids: number[]): Promise<number[]> {
  if (!ids.length) return [];
  const rows = await prisma.branch.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true } });
  return rows.map((r) => r.id).sort((a, b) => a - b);
}

/**
 * Branch-limited people can only add, change or remove holidays of their own branches. A holiday
 * for every branch (no branches picked) reaches beyond them, so it is not theirs to set.
 */
function checkBranches(actor: SessionUser, branchIds: number[]) {
  if (actor.isSuperAdmin || !actor.branchIds) return;
  if (!branchIds.length || branchIds.some((id) => !actor.branchIds!.includes(id))) {
    throw new Forbidden("You can only set holidays for your own branches. Pick them under Branches, or ask someone who looks after every branch.");
  }
}

/** Re-stores the day for everyone employed on it (holiday vs absent / weekly off). Future days are skipped. */
async function recomputeDate(ymd: string) {
  const employees = await prisma.employee.findMany({
    where: { deletedAt: null, joiningDate: { lte: ymdToDb(ymd) }, OR: [{ exitDate: null }, { exitDate: { gte: ymdToDb(ymd) } }] },
    select: { id: true },
  });
  for (const e of employees) await recomputeRange(e.id, ymd, ymd);
}

/** A locked payroll month is final: no holiday can be added, moved or removed inside it (a Super Admin still may). */
async function lockBlock(dates: string[], actor: SessionUser): Promise<string | null> {
  if (actor.isSuperAdmin) return null;
  const month = await lockedMonthAmong(dates);
  return month ? `Payroll for ${monthLabel(month)} is locked, so its holidays can't change. Unlock the month in Payroll first.` : null;
}

/** Leaves over changed holiday dates are counted again; a short note for the message when any changed. */
async function recount(dates: string[], actorId: number): Promise<string> {
  const n = await recountLeaves(dates, actorId, "Holidays changed");
  return n ? ` · ${n} approved leave${n === 1 ? "" : "s"} counted again` : "";
}

function revalidate() {
  revalidatePath("/holidays");
  revalidatePath("/dashboard");
  revalidatePath("/attendance");
}

async function guarded(name: string, run: () => Promise<HolidayResult>): Promise<HolidayResult> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return fail("There is already a holiday on this date.", "date");
    console.error(`${name} failed`, err);
    return fail("Could not save the holiday. Try again.");
  }
}

/** "14–16 Jan 2026", "30 Jan – 2 Feb 2026", "30 Dec 2026 – 2 Jan 2027" */
function rangeLabel(from: string, to: string) {
  const [a, b] = [formatDate(from), formatDate(to)];
  if (from.slice(0, 7) === to.slice(0, 7)) return `${a.slice(0, 2)}–${b}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${a.slice(0, 6)} – ${b}`;
  return `${a} – ${b}`;
}

/**
 * Adds a holiday on one day, or on every day of a range (e.g. a 3-day Pongal break). Days that
 * already have a holiday are skipped and named in the message; if every day is taken, nothing is added.
 */
export async function createHoliday(input: NewHolidayInput): Promise<HolidayResult> {
  return guarded("createHoliday", async () => {
    const actor = await actionUser("holidays.manage");
    const parsed = newHolidaySchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    const dates = holidayDates(v.date, v.toDate);
    const branchIds = await validBranchIds(v.branchIds);
    checkBranches(actor, branchIds);
    const taken = await holidaysOn(dates);
    // A day is taken when a holiday there already covers one of these branches.
    const takenOn = new Map<string, string>();
    for (const d of dates) {
      const clash = holidayClash(taken, { date: d, name: v.name, branchIds });
      if (clash) takenOn.set(d, clash.name);
    }
    const free = dates.filter((d) => !takenOn.has(d));
    const lockedMsg = await lockBlock(free, actor);
    if (lockedMsg) return fail(lockedMsg, "date");
    if (!free.length) {
      if (dates.length === 1) return fail(`${formatDate(v.date)} is already ${takenOn.get(v.date)}.`, "date");
      return fail("Every day in this range already has a holiday.", "toDate");
    }

    await prisma.$transaction(async (tx) => {
      for (const d of free) {
        const h = await tx.holiday.create({
          data: { date: ymdToDb(d), name: v.name, type: v.type, isDeclared: v.isDeclared, branches: { create: branchIds.map((branchId) => ({ branchId })) } },
        });
        await writeAudit({ actorId: actor.id, action: "CREATE", entity: "Holiday", entityId: h.id, after: { ...snapshot(h, branchIds), ...(dates.length > 1 && { range: `${v.date} to ${v.toDate}` }) } }, tx);
      }
    });
    for (const d of free) await recomputeDate(d);
    const note = await recount(free, actor.id);
    revalidate();

    if (dates.length === 1) return { ok: true, message: `${v.name} added on ${formatDate(v.date)}${note}` };
    const skipped = dates.filter((d) => takenOn.has(d)).map((d) => `${formatDate(d).slice(0, 6)} (${takenOn.get(d)})`);
    return {
      ok: true,
      message: `${v.name} added on ${rangeLabel(v.date, dates.at(-1)!)} · ${free.length} day${free.length === 1 ? "" : "s"}${skipped.length ? `. Skipped ${skipped.join(", ")}: already a holiday` : ""}${note}`,
    };
  });
}

export async function updateHoliday(id: number, input: HolidayInput): Promise<HolidayResult> {
  return guarded("updateHoliday", async () => {
    const actor = await actionUser("holidays.manage");
    z.number().int().positive().parse(id);
    const parsed = holidaySchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    const before = await prisma.holiday.findUnique({ where: { id }, include: { branches: { select: { branchId: true } } } });
    if (!before) return fail("This holiday no longer exists.");
    checkBranches(actor, before.branches.map((b) => b.branchId));
    const branchIds = await validBranchIds(v.branchIds);
    checkBranches(actor, branchIds);
    const lockedMsg = await lockBlock([dbToYmd(before.date), v.date], actor);
    if (lockedMsg) return fail(lockedMsg, "date");
    const clash = holidayClash(await holidaysOn([v.date]), { id, date: v.date, name: v.name, branchIds });
    if (clash) return fail(`${formatDate(v.date)} is already ${clash.name}${clash.branchIds.length ? " for some of these branches" : ""}.`, "date");

    const after = await prisma.$transaction(async (tx) => {
      await tx.holidayBranch.deleteMany({ where: { holidayId: id } });
      const h = await tx.holiday.update({
        where: { id },
        data: { date: ymdToDb(v.date), name: v.name, type: v.type, isDeclared: v.isDeclared, branches: { create: branchIds.map((branchId) => ({ branchId })) } },
      });
      await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Holiday", entityId: id, before: snapshot(before, before.branches.map((b) => b.branchId)), after: snapshot(h, branchIds) }, tx);
      return h;
    });
    const oldDate = dbToYmd(before.date);
    if (oldDate !== v.date) await recomputeDate(oldDate);
    await recomputeDate(v.date);
    const note = await recount([oldDate, v.date], actor.id);
    revalidate();
    return { ok: true, message: `${after.name} saved${note}` };
  });
}

export async function deleteHoliday(id: number): Promise<HolidayResult> {
  return guarded("deleteHoliday", async () => {
    const actor = await actionUser("holidays.manage");
    z.number().int().positive().parse(id);
    const before = await prisma.holiday.findUnique({ where: { id }, include: { branches: { select: { branchId: true } } } });
    if (!before) return fail("This holiday no longer exists.");
    checkBranches(actor, before.branches.map((b) => b.branchId));
    const lockedMsg = await lockBlock([dbToYmd(before.date)], actor);
    if (lockedMsg) return fail(lockedMsg);
    await prisma.$transaction(async (tx) => {
      // Remove its branch links first: not every MySQL install enforces the cascade.
      await tx.holidayBranch.deleteMany({ where: { holidayId: id } });
      await tx.holiday.delete({ where: { id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "Holiday", entityId: id, before: snapshot(before, before.branches.map((b) => b.branchId)) }, tx);
    });
    await recomputeDate(dbToYmd(before.date));
    const note = await recount([dbToYmd(before.date)], actor.id);
    revalidate();
    return { ok: true, message: `${before.name} removed${note}` };
  });
}
