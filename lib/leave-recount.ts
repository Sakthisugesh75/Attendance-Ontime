import "server-only";
import { writeAudit } from "@/lib/audit";
import { loadAllocation, refreshCarryForward } from "@/lib/leave-allocation";
import { prisma } from "@/lib/prisma";
import { lockedPayrollMonth, offDays } from "@/lib/requests";
import { dbToYmd, ymdToDb } from "@/lib/time";
import { countLeaveDays, leaveDaysByYear, offKindOf } from "@/lib/validations/requests";

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Holidays or weekly offs changed on some dates: approved leaves over those dates are counted again
 * (a new holiday inside a leave is no longer a leave day) and the difference goes back to, or comes
 * out of, the balance. Leaves in a locked payroll month stay as they are. Returns how many changed.
 */
export async function recountLeaves(dates: string[], actorId: number, why: string, employeeId?: number): Promise<number> {
  if (!dates.length) return 0;
  const sorted = [...new Set(dates)].sort();
  const requests = await prisma.attendanceRequest.findMany({
    where: {
      type: "LEAVE",
      ...(employeeId && { employeeId }),
      status: { in: ["APPROVED", "CANCEL_REQUESTED"] },
      leaveTypeId: { not: null },
      fromDate: { lte: ymdToDb(sorted.at(-1)!) },
      toDate: { gte: ymdToDb(sorted[0]!) },
    },
  });
  let changed = 0;
  for (const r of requests) {
    const from = dbToYmd(r.fromDate);
    const to = dbToYmd(r.toDate);
    if (!sorted.some((d) => d >= from && d <= to)) continue;
    if (await lockedPayrollMonth(prisma, r.employeeId, from, to)) continue;
    const off = await offDays(r.employeeId, from, to);
    const kind = (d: string) => offKindOf(off[d]);
    const rule = { weeklyOffs: r.sandwichWeeklyOffs, holidays: r.sandwichHolidays };
    const oldDays = Number(r.days ?? 0);
    const newDays = countLeaveDays(from, to, kind, r.halfDay, rule);
    if (Math.abs(newDays - oldDays) < 1e-9) continue;
    const oldParts = leaveDaysByYear(from, to, kind, r.halfDay, rule, oldDays);
    const newParts = leaveDaysByYear(from, to, kind, r.halfDay, rule);
    const leaveTypeId = r.leaveTypeId!;
    const done = await prisma.$transaction(async (tx) => {
      const res = await tx.attendanceRequest.updateMany({ where: { id: r.id, status: r.status }, data: { days: newDays } });
      if (res.count !== 1) return false;
      const years = [...new Set([...oldParts, ...newParts].map((p) => p.year))].sort();
      for (const year of years) {
        const diff = round1((newParts.find((p) => p.year === year)?.days ?? 0) - (oldParts.find((p) => p.year === year)?.days ?? 0));
        if (!diff) continue;
        const where = { employeeId_leaveTypeId_year: { employeeId: r.employeeId, leaveTypeId, year } };
        const row = await tx.leaveBalance.findUnique({ where, select: { used: true } });
        if (row) await tx.leaveBalance.update({ where, data: { used: Math.max(0, round1(Number(row.used) + diff)) } });
        else if (diff > 0) {
          const plan = (await loadAllocation(tx, [r.employeeId], year)).plan(r.employeeId, leaveTypeId);
          await tx.leaveBalance.create({ data: { employeeId: r.employeeId, leaveTypeId, year, ...plan, used: diff } });
        }
        await refreshCarryForward(tx, r.employeeId, leaveTypeId, year);
      }
      await writeAudit({ actorId, action: "RECOUNT", entity: "AttendanceRequest", entityId: r.id, before: { days: oldDays }, after: { days: newDays }, reason: why }, tx);
      return true;
    });
    if (done) changed++;
  }
  return changed;
}
