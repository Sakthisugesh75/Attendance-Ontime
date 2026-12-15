/**
 * A month in which someone's salary changed is paid day by day: each part's full-month amount is the
 * average of the salaries in force on each calendar day (e.g. a raise from 15 Nov pays 14 days at the
 * old salary and 16 at the new). Days before the first salary use the first salary, so a salary
 * entered late still covers the whole month as before.
 */
export interface SalaryVersion {
  /** "YYYY-MM-DD" the salary applies from */
  from: string;
  /** componentId → full-month amount */
  amounts: Record<number, number>;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function blendAmounts(dates: string[], versions: SalaryVersion[]): { amounts: Record<number, number>; changes: { from: string; days: number }[] } {
  const sorted = [...versions].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  if (!sorted.length || !dates.length) return { amounts: {}, changes: [] };
  const inForce = (d: string) => sorted.filter((v) => v.from <= d).at(-1) ?? sorted[0]!;
  const days = new Map<SalaryVersion, number>();
  for (const d of dates) {
    const v = inForce(d);
    days.set(v, (days.get(v) ?? 0) + 1);
  }
  if (days.size === 1) return { amounts: { ...[...days.keys()][0]!.amounts }, changes: [] };
  const ids = new Set(sorted.flatMap((v) => Object.keys(v.amounts).map(Number)));
  const amounts: Record<number, number> = {};
  for (const id of ids) {
    let sum = 0;
    for (const [v, n] of days) sum += (v.amounts[id] ?? 0) * n;
    amounts[id] = round2(sum / dates.length);
  }
  return { amounts, changes: [...days].map(([v, n]) => ({ from: v.from, days: n })) };
}
