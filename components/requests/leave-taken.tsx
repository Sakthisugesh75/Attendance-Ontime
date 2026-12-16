import type { LeaveSummary } from "@/lib/leave-summary";
import { cn } from "@/lib/utils";

/** "4", "4.5" */
export const fmtLeave = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** "Leave taken 4 of 12 · 8 left" (leave this year, taken from the muster roll). */
export function leaveTakenText(s: LeaveSummary): string {
  const rest = s.left < 0 ? `${fmtLeave(-s.left)} over` : `${fmtLeave(s.left)} left`;
  return `Leave taken ${fmtLeave(s.taken)} of ${fmtLeave(s.allocated)} · ${rest}`;
}

/** Two lines for a table cell: "4 of 12" / "8 left" (or "2 over" in danger). */
export function LeaveTakenCell({ s, className }: { s: LeaveSummary | undefined; className?: string }) {
  if (!s) return <span className={cn("block text-right text-ink-3", className)}>—</span>;
  return (
    <span className={cn("block text-right leading-tight whitespace-nowrap tabular-nums", className)} title="Leave days on the muster roll this year, against the leave allocated">
      <span className="block text-ink">
        {fmtLeave(s.taken)} <span className="text-ink-3">of</span> {fmtLeave(s.allocated)}
      </span>
      <span className={cn("block text-caption", s.left < 0 ? "text-danger" : "text-ink-3")}>{s.left < 0 ? `${fmtLeave(-s.left)} over` : `${fmtLeave(s.left)} left`}</span>
    </span>
  );
}
