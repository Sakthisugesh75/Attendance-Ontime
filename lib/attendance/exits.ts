import "server-only";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { dbToYmd, ymdToDb } from "@/lib/time";

/**
 * Finishes exits whose last working day is before `today`: the employee becomes EXITED and their
 * sign-in is turned off (and signed out everywhere). Super Admin accounts are never turned off.
 * Run from the nightly close-day job. Returns the people it closed.
 */
export async function finishExits(today: string): Promise<{ id: number; name: string; lastDay: string }[]> {
  const due = await prisma.employee.findMany({
    where: { deletedAt: null, status: { not: "EXITED" }, exitDate: { lt: ymdToDb(today) } },
    select: { id: true, fullName: true, status: true, exitDate: true, user: { select: { id: true, role: true, isActive: true } } },
  });
  const done: { id: number; name: string; lastDay: string }[] = [];
  for (const e of due) {
    await prisma.$transaction(async (tx) => {
      await tx.employee.update({ where: { id: e.id }, data: { status: "EXITED" } });
      const signOut = e.user && e.user.isActive && e.user.role !== "SUPER_ADMIN";
      if (signOut) await tx.user.update({ where: { id: e.user!.id }, data: { isActive: false, sessionVersion: { increment: 1 } } });
      await writeAudit(
        {
          actorId: null,
          action: "EXIT_COMPLETED",
          entity: "Employee",
          entityId: e.id,
          before: { status: e.status, signIn: e.user?.isActive ?? null },
          after: { status: "EXITED", signIn: signOut ? false : (e.user?.isActive ?? null) },
          reason: `Last working day ${dbToYmd(e.exitDate!)} has passed`,
          ip: null,
        },
        tx,
      );
    });
    done.push({ id: e.id, name: e.fullName, lastDay: dbToYmd(e.exitDate!) });
  }
  return done;
}
