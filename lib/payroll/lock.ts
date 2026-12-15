/**
 * When a month's payroll may be locked (Settings → Payroll → "Lock a month").
 * Default (lockFromDay null): only after the month is over, so every day's attendance is known.
 * A custom day (1–31) lets a company that pays before month end lock from that day of the month;
 * a day past the month's end means its last day. Days still to come are then paid as if attended.
 */
const pad = (n: number) => String(n).padStart(2, "0");

export function lockOpensOn(month: string, lockFromDay: number | null): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  if (lockFromDay === null) return m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${pad(Math.min(Math.max(1, lockFromDay), last))}`;
}

/** The date locking opens, while it hasn't yet (today is an IST "YYYY-MM-DD"); null = it can be locked. */
export function lockNotBefore(month: string, today: string, lockFromDay: number | null): string | null {
  const opens = lockOpensOn(month, lockFromDay);
  return today < opens ? opens : null;
}
