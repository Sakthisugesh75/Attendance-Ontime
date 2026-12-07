"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { personFrom } from "@/lib/payroll/statutory-context";
import { prisma } from "@/lib/prisma";
import { actionUser, Forbidden, scopeEmployeeIds } from "@/lib/session";
import { statutoryPersonSchema, type StatutoryPersonInput } from "@/lib/validations/payroll-statutory";

/** One person's government-rule settings (PF, ESI, professional tax, LWF, income tax). */

export type PersonResult = { ok: true; message: string } | { ok: false; error: string; field?: string };

const fail = (error: string, field?: string): PersonResult => ({ ok: false, error, field });
const done = (message: string): PersonResult => {
  revalidatePath("/payroll");
  return { ok: true, message };
};

async function guarded(name: string, fn: () => Promise<PersonResult>): Promise<PersonResult> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Forbidden) return { ok: false, error: err.message };
    if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Check the details and try again." };
    console.error(`${name} failed`, err);
    return { ok: false, error: "Something went wrong. Try again." };
  }
}

/** payroll.manage, and the employee within the actor's reach (as in lib/actions/payroll.ts). */
async function manager(employeeId: number) {
  const actor = await actionUser("payroll.manage");
  const reach = await scopeEmployeeIds(actor);
  if (reach !== null && !reach.includes(employeeId)) throw new Forbidden("This person isn't in the part of the team you look after.");
  if (!actor.isSuperAdmin && employeeId === actor.employeeId) throw new Forbidden("You can't change your own pay. Ask another payroll admin or a Super Admin.");
  return { actor };
}

export async function savePersonStatutory(employeeId: number, input: StatutoryPersonInput): Promise<PersonResult> {
  return guarded("savePersonStatutory", async () => {
    z.number().int().positive().parse(employeeId);
    const { actor } = await manager(employeeId);
    const parsed = statutoryPersonSchema.safeParse(input);
    if (!parsed.success) {
      const i = parsed.error.issues[0]!;
      return fail(i.message, i.path.join("."));
    }
    const v = parsed.data;
    const e = await prisma.employee.findFirst({ where: { id: employeeId, deletedAt: null }, select: { fullName: true, payInfo: true } });
    if (!e) return fail("This person no longer exists.");
    const data = {
      pfEnabled: v.pfEnabled,
      pfFullWage: v.pfEnabled && v.pfFullWage,
      vpfPercent: v.pfEnabled && v.vpfPercent ? new Prisma.Decimal(v.vpfPercent) : null,
      esiEnabled: v.esiEnabled,
      ptEnabled: v.ptEnabled,
      lwfEnabled: v.lwfEnabled,
      taxRegime: v.taxRegime,
      tdsMonthly: v.tdsMonthly === null ? null : new Prisma.Decimal(v.tdsMonthly),
      declarations: v.declarations as unknown as Prisma.InputJsonValue,
    };
    const before = e.payInfo ? personFrom(e.payInfo) : undefined;
    await prisma.$transaction(async (tx) => {
      await tx.employeePayInfo.upsert({ where: { employeeId }, create: { employeeId, ...data }, update: data });
      await writeAudit(
        {
          actorId: actor.id,
          action: e.payInfo ? "UPDATE" : "CREATE",
          entity: "EmployeePayInfo",
          entityId: employeeId,
          before,
          after: { employee: e.fullName, ...v, pfFullWage: data.pfFullWage, vpfPercent: data.vpfPercent === null ? null : v.vpfPercent },
        },
        tx,
      );
    });
    return done(`Government rules saved for ${e.fullName}. Calculate a draft month again to use them.`);
  });
}
