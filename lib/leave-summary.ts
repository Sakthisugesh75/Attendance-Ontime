import "server-only";
import { loadAllocation } from "@/lib/leave-allocation";
import { leaveTypeForRemark } from "@/lib/leave-remark";
import { prisma } from "@/lib/prisma";
import { leaveUnits } from "@/lib/reports/aggregate";
import { loadEmployeeDays } from "@/lib/reports/data";
import { dbToYmd, istDate } from "@/lib/time";

/** One person's leave for a year: taken is read from the muster roll, allocated from the balances. */
export type LeaveSummary = {
  /** Allotment + carried forward over every active leave type the person may use */
  allocated: number;
  /**
   * Leave days on the muster roll from 1 January up to today (to 31 December for a past year):
   * requests, leave marked in the muster, imported "leave" remarks and HR status changes alike,
   * paid or unpaid. Half a day counts 0.5.
   */
  taken: number;
  /** allocated − taken (below zero when more was taken than allocated) */
  left: number;
};

export type MusterLeave = {
  /** Leave days on the muster roll up to today (see LeaveSummary.taken) */
  taken: number;
  /**
   * Leave days no approved leave request covers (imported leave, a day HR changed to Leave), by the
   * leave type their remark names (see lib/leave-remark.ts). These are not in LeaveBalance.used.
   */
  unrequested: Map<number, number>;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export const currentYear = () => Number(istDate().slice(0, 4));

/** The muster roll's leave for some employees over one calendar year. */
export async function musterLeave(employeeIds: number[], year: number, now = new Date()): Promise<Map<number, MusterLeave>> {
  const ids = [...new Set(employeeIds)];
  const out = new Map<number, MusterLeave>();
  if (!ids.length) return out;
  const [days, types] = await Promise.all([
    loadEmployeeDays({ from: `${year}-01-01`, to: `${year}-12-31`, employees: ids }, now),
    prisma.leaveType.findMany({ where: { isActive: true }, orderBy: { id: "asc" }, select: { id: true, code: true, name: true, isPaid: true } }),
  ]);
  for (const e of days) {
    const m: MusterLeave = { taken: 0, unrequested: new Map() };
    for (const d of e.days) {
      const units = leaveUnits(d);
      if (!units) continue;
      if (!d.future) m.taken += units;
      // A leave request names its own type and is already in the balance.
      if (d.leave) continue;
      const typeId = leaveTypeForRemark(d.remarks, types);
      if (typeId !== null) m.unrequested.set(typeId, round1((m.unrequested.get(typeId) ?? 0) + units));
    }
    m.taken = round1(m.taken);
    out.set(e.employee.id, m);
  }
  return out;
}

/** Leave taken / allocated / left for some employees in `year` (default: this year). */
export async function leaveSummaries(employeeIds: number[], year = currentYear(), now = new Date()): Promise<Record<number, LeaveSummary>> {
  const ids = [...new Set(employeeIds)];
  if (!ids.length) return {};
  const [muster, alloc, types, employees] = await Promise.all([
    musterLeave(ids, year, now),
    loadAllocation(prisma, ids, year),
    prisma.leaveType.findMany({ where: { isActive: true }, select: { id: true, designations: { select: { designationId: true } } } }),
    prisma.employee.findMany({ where: { id: { in: ids }, joiningDate: { lte: new Date(`${year}-12-31T00:00:00Z`) } }, select: { id: true, designationId: true } }),
  ]);

  const out: Record<number, LeaveSummary> = {};
  for (const e of employees) {
    // Leave types limited to some designations count only for people in them.
    const usable = types.filter((t) => !t.designations.length || (e.designationId !== null && t.designations.some((d) => d.designationId === e.designationId)));
    const allocated = round1(
      usable.reduce((sum, t) => {
        const f = alloc.figures(e.id, t.id);
        return sum + f.allotted + f.carriedForward;
      }, 0),
    );
    const taken = muster.get(e.id)?.taken ?? 0;
    out[e.id] = { allocated, taken, left: round1(allocated - taken) };
  }
  return out;
}

/** Years the taken / allocated figures can be shown for: the first attendance or joining year to this year. */
export async function leaveYears(): Promise<number[]> {
  const [firstDay, firstJoin] = await Promise.all([
    prisma.attendanceRecord.findFirst({ orderBy: { date: "asc" }, select: { date: true } }),
    prisma.employee.findFirst({ where: { deletedAt: null }, orderBy: { joiningDate: "asc" }, select: { joiningDate: true } }),
  ]);
  const now = currentYear();
  const first = Math.min(now, ...[firstDay?.date, firstJoin?.joiningDate].filter((d): d is Date => !!d).map((d) => Number(dbToYmd(d).slice(0, 4))));
  // Never more than ten years back.
  const out: number[] = [];
  for (let y = now; y >= Math.max(first, now - 10); y--) out.push(y);
  return out;
}

/** A ?year= value that is one of the offered years, else this year. */
export function pickYear(raw: string | undefined, years: number[]): number {
  const y = Number(raw);
  return years.includes(y) ? y : currentYear();
}
