"use server";

import { Prisma, type Branch } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recomputeRange } from "@/lib/attendance/service";
import { writeAudit } from "@/lib/audit";
import { recountLeaves } from "@/lib/leave-recount";
import { addDays, dbToYmd, istDate } from "@/lib/time";
import { eachDate } from "@/lib/validations/requests";
import { parseEntry, tidyEntries } from "@/lib/office-network";
import { prisma } from "@/lib/prisma";
import { actionUser, Forbidden } from "@/lib/session";
import { branchSchema, type BranchInput } from "@/lib/validations/branches";

export type BranchResult = { ok: true; message: string } | { ok: false; error: string; field?: string };

const fail = (error: string, field?: string): BranchResult => ({ ok: false, error, field });

const snapshot = (b: Branch) => ({ name: b.name, code: b.code, address: b.address, lat: b.lat, lng: b.lng, radiusMeters: b.radiusMeters, state: b.state, officeIps: b.officeIps, ignoredIps: b.ignoredIps, isMain: b.isMain, active: b.active });

function revalidate() {
  revalidatePath("/settings");
  revalidatePath("/holidays");
  revalidatePath("/employees");
  revalidatePath("/dashboard");
}

async function guarded(name: string, run: () => Promise<BranchResult>): Promise<BranchResult> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const target = String(err.meta?.target ?? "");
      return target.includes("code") ? fail("Another branch already uses this code.", "code") : fail("Another branch already has this name.", "name");
    }
    console.error(`${name} failed`, err);
    return fail("Could not save the branch. Try again.");
  }
}

const data = (v: z.output<typeof branchSchema>) => ({ name: v.name, code: v.code || null, address: v.address, lat: v.lat, lng: v.lng, radiusMeters: v.radiusMeters, state: v.state, officeIps: v.officeIps });

/** Adds a branch. The first branch ever added becomes the main one. */
export async function createBranch(input: BranchInput): Promise<BranchResult> {
  return guarded("createBranch", async () => {
    const actor = await actionUser("settings.manage");
    const parsed = branchSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const isMain = (await prisma.branch.count()) === 0;
    const b = await prisma.$transaction(async (tx) => {
      const created = await tx.branch.create({ data: { ...data(parsed.data), isMain } });
      await writeAudit({ actorId: actor.id, action: "CREATE", entity: "Branch", entityId: created.id, after: snapshot(created) }, tx);
      return created;
    });
    revalidate();
    return { ok: true, message: `${b.name} added` };
  });
}

export async function updateBranch(id: number, input: BranchInput): Promise<BranchResult> {
  return guarded("updateBranch", async () => {
    const actor = await actionUser("settings.manage");
    z.number().int().positive().parse(id);
    const parsed = branchSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const before = await prisma.branch.findUnique({ where: { id } });
    if (!before) return fail("This branch no longer exists.");
    const after = await prisma.$transaction(async (tx) => {
      const b = await tx.branch.update({ where: { id }, data: data(parsed.data) });
      await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Branch", entityId: id, before: snapshot(before), after: snapshot(b) }, tx);
      return b;
    });
    revalidate();
    return { ok: true, message: `${after.name} saved` };
  });
}

/** Makes this the branch new employees go to by default. */
export async function setMainBranch(id: number): Promise<BranchResult> {
  return guarded("setMainBranch", async () => {
    const actor = await actionUser("settings.manage");
    z.number().int().positive().parse(id);
    const b = await prisma.branch.findUnique({ where: { id } });
    if (!b) return fail("This branch no longer exists.");
    if (!b.active) return fail("Turn the branch back on first.");
    const previous = await prisma.branch.findFirst({ where: { isMain: true } });
    await prisma.$transaction(async (tx) => {
      await tx.branch.updateMany({ where: { isMain: true }, data: { isMain: false } });
      await tx.branch.update({ where: { id }, data: { isMain: true } });
      await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Branch", entityId: id, before: { main: previous?.name ?? null }, after: { main: b.name } }, tx);
    });
    revalidate();
    return { ok: true, message: `${b.name} is now the main branch` };
  });
}

/** What still points at a branch; any of these stops it being removed or switched off. */
async function usage(id: number) {
  const [people, holidays, roles] = await Promise.all([
    prisma.employee.count({ where: { branchId: id, deletedAt: null, status: { not: "EXITED" } } }),
    prisma.holidayBranch.count({ where: { branchId: id } }),
    prisma.accessRoleBranch.count({ where: { branchId: id } }),
  ]);
  return { people, holidays, roles };
}

/**
 * Switches a branch off (hidden from pickers, kept for history) or back on. Off needs it to be
 * empty of current staff and not the main branch.
 */
export async function setBranchActive(id: number, active: boolean): Promise<BranchResult> {
  return guarded("setBranchActive", async () => {
    const actor = await actionUser("settings.manage");
    z.number().int().positive().parse(id);
    const b = await prisma.branch.findUnique({ where: { id } });
    if (!b) return fail("This branch no longer exists.");
    if (!active) {
      if (b.isMain) return fail("Make another branch the main one first.");
      const u = await usage(id);
      if (u.people) return fail(`${u.people} ${u.people === 1 ? "person still belongs" : "people still belong"} to ${b.name}. Move them to another branch first.`);
    }
    await prisma.$transaction(async (tx) => {
      await tx.branch.update({ where: { id }, data: { active } });
      await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Branch", entityId: id, before: { active: b.active }, after: { active } }, tx);
    });
    revalidate();
    return { ok: true, message: active ? `${b.name} is back on` : `${b.name} switched off` };
  });
}

/** Days are worked out again this far back after a branch's people move (older days stay as stored). */
const RECOMPUTE_DAYS = 400;

/**
 * Deletes a branch. Its people (current, former and removed) move to the main branch, holidays
 * only for it are deleted, and shared holidays stop covering it; those people's days are worked
 * out again. Past punches made there keep their times; only the branch label is cleared. A role
 * limited to this branch alone still blocks the delete: without it the role would reach every branch.
 */
export async function deleteBranch(id: number): Promise<BranchResult> {
  return guarded("deleteBranch", async () => {
    const actor = await actionUser("settings.manage");
    z.number().int().positive().parse(id);
    const b = await prisma.branch.findUnique({ where: { id } });
    if (!b) return fail("This branch no longer exists.");
    if (b.isMain) return fail("The main branch can't be deleted. Make another branch the main one first.");
    const main = await prisma.branch.findFirst({ where: { isMain: true }, select: { id: true, name: true } });
    const roles = await prisma.accessRoleBranch.findMany({ where: { branchId: id }, select: { role: { select: { name: true, _count: { select: { branches: true } } } } } });
    const onlyHere = roles.filter((r) => r.role._count.branches === 1).map((r) => r.role.name);
    if (onlyHere.length) return fail(`${b.name} can't be deleted: ${onlyHere.join(", ")} ${onlyHere.length === 1 ? "is" : "are"} limited to it alone. Change ${onlyHere.length === 1 ? "that role" : "those roles"} in Access first.`);

    const [staff, placed, links] = await Promise.all([
      prisma.employee.findMany({ where: { branchId: id }, select: { id: true } }),
      prisma.employeePlacement.findMany({ where: { branchId: id }, select: { employeeId: true } }),
      prisma.holidayBranch.findMany({ where: { branchId: id }, select: { holidayId: true, holiday: { select: { date: true, name: true, _count: { select: { branches: true } } } } } }),
    ]);
    const employeeIds = [...new Set([...staff.map((e) => e.id), ...placed.map((p) => p.employeeId)])];
    if (employeeIds.length && !main) return fail("Make another branch the main one first: this branch's people move there.");
    const ownHolidays = links.filter((l) => l.holiday._count.branches === 1);

    await prisma.$transaction(
      async (tx) => {
        if (main) {
          await tx.employee.updateMany({ where: { branchId: id }, data: { branchId: main.id } });
          await tx.employeePlacement.updateMany({ where: { branchId: id }, data: { branchId: main.id } });
        }
        // Clear everything pointing at it ourselves: not every MySQL install enforces the cascades.
        await tx.holidayBranch.deleteMany({ where: { branchId: id } });
        if (ownHolidays.length) await tx.holiday.deleteMany({ where: { id: { in: ownHolidays.map((l) => l.holidayId) } } });
        await tx.accessRoleBranch.deleteMany({ where: { branchId: id } });
        await tx.employeePunchBranch.deleteMany({ where: { branchId: id } });
        await tx.officeNetworkSighting.deleteMany({ where: { branchId: id } });
        await tx.attendanceRecord.updateMany({ where: { punchInBranchId: id }, data: { punchInBranchId: null } });
        await tx.attendanceRecord.updateMany({ where: { punchOutBranchId: id }, data: { punchOutBranchId: null } });
        await tx.branch.delete({ where: { id } });
        await writeAudit(
          {
            actorId: actor.id,
            action: "DELETE",
            entity: "Branch",
            entityId: id,
            before: snapshot(b),
            after: { movedTo: employeeIds.length ? main?.name : undefined, employees: employeeIds.length, holidaysDeleted: ownHolidays.map((l) => `${dbToYmd(l.holiday.date)} ${l.holiday.name}`), sharedHolidaysNarrowed: links.length - ownHolidays.length },
          },
          tx,
        );
      },
      { timeout: 60_000 },
    );

    // Their holidays changed: work out their days again (locked payroll months stay as paid, unless a Super Admin did this).
    if (employeeIds.length) {
      const today = istDate();
      const floor = addDays(today, -RECOMPUTE_DAYS);
      const people = await prisma.employee.findMany({ where: { id: { in: employeeIds }, deletedAt: null }, select: { id: true, joiningDate: true, exitDate: true } });
      const locked = actor.isSuperAdmin
        ? new Set<string>()
        : new Set(
            (await prisma.payslip.findMany({ where: { employeeId: { in: employeeIds }, run: { status: "LOCKED", month: { gte: floor.slice(0, 7) } } }, select: { employeeId: true, run: { select: { month: true } } } })).map(
              (p) => `${p.employeeId}:${p.run.month}`,
            ),
          );
      for (const e of people) {
        const joined = dbToYmd(e.joiningDate);
        const exit = e.exitDate ? dbToYmd(e.exitDate) : today;
        const end = exit < today ? exit : today;
        for (let from = joined > floor ? joined : floor; from <= end; ) {
          const monthEnd = addDays(`${addDays(`${from.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);
          const to = monthEnd < end ? monthEnd : end;
          if (!locked.has(`${e.id}:${from.slice(0, 7)}`)) await recomputeRange(e.id, from, to);
          from = addDays(to, 1);
        }
      }
      const dates = eachDate(floor, addDays(today, RECOMPUTE_DAYS));
      let n = 0;
      for (const e of people) n += await recountLeaves(dates, actor.id, "Branch deleted", e.id);
      revalidatePath("/muster");
      const parts = [`${b.name} deleted`, `${employeeIds.length} ${employeeIds.length === 1 ? "person moves" : "people move"} to ${main!.name}`];
      if (ownHolidays.length) parts.push(`${ownHolidays.length} branch-only holiday${ownHolidays.length === 1 ? "" : "s"} removed`);
      if (n) parts.push(`${n} approved leave${n === 1 ? "" : "s"} counted again`);
      revalidate();
      return { ok: true, message: parts.join(" · ") };
    }
    revalidate();
    return { ok: true, message: `${b.name} deleted${ownHolidays.length ? ` · ${ownHolidays.length} branch-only holiday${ownHolidays.length === 1 ? "" : "s"} removed` : ""}` };
  });
}

/**
 * Settings → Branches suggestion ("New office network seen"): add it to the branch's office Wi-Fi
 * list, or ignore it so it stops being suggested.
 */
export async function decideOfficeNetwork(id: number, network: string, decision: "add" | "ignore"): Promise<BranchResult> {
  return guarded("decideOfficeNetwork", async () => {
    const actor = await actionUser("settings.manage");
    z.number().int().positive().parse(id);
    z.enum(["add", "ignore"]).parse(decision);
    if (typeof network !== "string" || !parseEntry(network)) return fail("That isn't a network address.");
    const b = await prisma.branch.findUnique({ where: { id } });
    if (!b) return fail("This branch no longer exists.");
    const field = decision === "add" ? "officeIps" : "ignoredIps";
    const next = tidyEntries(`${b[field]}\n${network}`);
    if (next.length > (decision === "add" ? 500 : 1000)) return fail(decision === "add" ? "The office Wi-Fi list is full. Remove old addresses first." : "Too many ignored networks.");
    await prisma.$transaction(async (tx) => {
      await tx.branch.update({ where: { id }, data: { [field]: next } });
      if (decision === "add") await tx.officeNetworkSighting.deleteMany({ where: { branchId: id, network } });
      await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Branch", entityId: id, before: { [field]: b[field] }, after: { [field]: next, via: "suggested network" } }, tx);
    });
    revalidate();
    return { ok: true, message: decision === "add" ? `${network} added to ${b.name}` : `${network} won't be suggested again` };
  });
}
