import { HolidaysView } from "@/components/holidays/holidays-view";
import { holidayApplies } from "@/lib/branch-rules";
import { prisma } from "@/lib/prisma";
import { hasPermission, requireUser } from "@/lib/session";
import { dbToYmd, istDate } from "@/lib/time";
import { holidayYearSchema } from "@/lib/validations/holidays";

export const metadata = { title: "Holidays" };

export default async function HolidaysPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const today = istDate();
  const search = await searchParams;
  const parsed = holidayYearSchema.safeParse(search.year);
  const year = parsed.success ? parsed.data : Number(today.slice(0, 4));
  const canEdit = hasPermission(user, "holidays.manage");

  const [rows, years, branches, me] = await Promise.all([
    prisma.holiday.findMany({
      where: { date: { gte: new Date(`${year}-01-01T00:00:00.000Z`), lte: new Date(`${year}-12-31T00:00:00.000Z`) } },
      include: { branches: { select: { branchId: true } } },
      orderBy: { date: "asc" },
    }),
    prisma.holiday.findMany({ select: { date: true }, orderBy: { date: "asc" } }),
    prisma.branch.findMany({ where: { active: true }, orderBy: [{ isMain: "desc" }, { name: "asc" }], select: { id: true, name: true } }),
    user.employeeId ? prisma.employee.findUnique({ where: { id: user.employeeId }, select: { branchId: true } }) : null,
  ]);
  const yearsWithData = [...new Set(years.map((h) => h.date.getUTCFullYear()))];
  const all = rows.map((h) => ({ id: h.id, date: dbToYmd(h.date), name: h.name, type: h.type, isDeclared: h.isDeclared, branchIds: h.branches.map((b) => b.branchId) }));

  // HR sees every branch's holidays (optionally one branch); everyone else sees the ones that apply to them.
  const requested = Number(search.branch);
  const branchFilter = canEdit && branches.some((b) => b.id === requested) ? requested : null;
  const ownBranch = me?.branchId ?? null;
  const holidays = canEdit ? (branchFilter ? all.filter((h) => holidayApplies(h, branchFilter)) : all) : all.filter((h) => holidayApplies(h, ownBranch));

  return (
    <HolidaysView
      year={year}
      today={today}
      canEdit={canEdit}
      yearsWithData={yearsWithData}
      holidays={holidays}
      branches={branches}
      branchFilter={branchFilter}
      allHolidays={all}
    />
  );
}
