import { Check, Landmark } from "lucide-react";
import { rupees, type PayslipView } from "@/lib/payroll/types";
import { cn } from "@/lib/utils";

/**
 * The month at a glance, above the payslip table: where the run stands (calculate → check →
 * lock → pay), the totals, and what goes to the government and by when.
 */

type Stage = "none" | "draft" | "locked";

const STEPS = [
  { key: "calc", label: "Calculate" },
  { key: "check", label: "Check and adjust" },
  { key: "lock", label: "Lock" },
  { key: "pay", label: "Pay and file" },
] as const;

/** Index of the step in progress: nothing yet → Calculate; draft → Check; locked → Pay. */
const currentStep = (stage: Stage) => (stage === "none" ? 0 : stage === "draft" ? 1 : 3);

export function RunSteps({ stage }: { stage: Stage }) {
  const at = currentStep(stage);
  return (
    <ol aria-label="Payroll steps" className="flex flex-wrap items-center gap-1.5">
      {STEPS.map((s, i) => {
        const done = i < at;
        const now = i === at;
        return (
          <li key={s.key} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden className={cn("h-px w-4 sm:w-6", done || now ? "bg-ink" : "bg-line-strong")} />}
            <span
              aria-current={now ? "step" : undefined}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full pr-3 pl-1.5 text-caption whitespace-nowrap",
                now ? "bg-brand text-on-brand" : "bg-glass text-ink-3",
                done && "text-ink-2",
              )}
            >
              <span
                aria-hidden
                className={cn("grid size-5 place-items-center rounded-full text-[11px] tabular-nums", now ? "bg-on-brand/15" : done ? "bg-ink text-on-brand" : "border border-line-strong")}
              >
                {done ? <Check className="size-3" strokeWidth={3} /> : i + 1}
              </span>
              {s.label}
              {done && <span className="sr-only"> (done)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const sumOf = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;
const total = (slips: PayslipView[], pick: (p: PayslipView) => number) => sumOf(slips.map(pick));

function Figure({ label, value, sub, tone, className }: { label: string; value: string; sub?: string; tone?: "butter"; className?: string }) {
  return (
    <div className={cn("min-w-0 rounded-lg px-4 py-3.5", tone === "butter" ? "bg-mint text-on-mint" : "bg-surface shadow-card", className)}>
      <p className={cn("text-caption", tone ? "" : "text-ink-3")}>{label}</p>
      <p className={cn("mt-1 text-[24px] leading-8 font-light tracking-[-0.04em] whitespace-nowrap tabular-nums", tone ? "" : "text-ink")}>{value}</p>
      {sub && <p className={cn("mt-0.5 text-caption tabular-nums", tone ? "" : "text-ink-3")}>{sub}</p>}
    </div>
  );
}

/** People, gross, deductions, net (butter: the number that matters) and cost to company. */
export function RunTotals({ slips }: { slips: PayslipView[] }) {
  const gross = total(slips, (p) => p.gross);
  const ded = total(slips, (p) => p.deductions);
  const net = total(slips, (p) => p.net);
  const employer = total(slips, (p) => p.employer);
  const lop = total(slips, (p) => p.lopDays);
  return (
    <div className={cn("grid grid-cols-2 gap-3", employer > 0 ? "sm:grid-cols-3 2xl:grid-cols-5" : "sm:grid-cols-4")}>
      <Figure label="Net pay" value={rupees(net)} sub={`To ${slips.length} ${slips.length === 1 ? "person" : "people"}`} tone="butter" className={employer > 0 ? "col-span-2 2xl:col-span-1" : undefined} />
      <Figure label="People paid" value={String(slips.length)} sub={lop ? `${lop.toLocaleString("en-IN")} loss-of-pay days in all` : "No loss-of-pay days"} />
      <Figure label="Gross pay" value={rupees(gross)} />
      <Figure label="Deductions" value={rupees(ded)} sub={gross ? `${Math.round((ded / gross) * 100)}% of gross` : undefined} />
      {employer > 0 && <Figure label="Cost to company" value={rupees(gross + employer)} sub={`Incl. ${rupees(employer)} company share`} />}
    </div>
  );
}

/** Each government head: the codes of its lines, who it is paid to and when it is due. */
const HEADS = [
  {
    name: "Provident fund",
    to: "EPFO",
    employee: ["PF", "VPF"],
    company: ["EPS", "EPF_ER", "EDLI", "PF_ADMIN"],
    due: (m: string) => `15 ${nextMonth(m)}`,
  },
  {
    name: "ESI",
    to: "ESIC",
    employee: ["ESI"],
    company: ["ESI_ER"],
    due: (m: string) => `15 ${nextMonth(m)}`,
  },
  {
    name: "Income tax (TDS)",
    to: "Income Tax Dept.",
    employee: ["TDS"],
    company: [],
    due: (m: string) => (m.endsWith("-03") ? `30 Apr ${m.slice(0, 4)}` : `07 ${nextMonth(m)}`),
  },
  {
    name: "Professional tax",
    to: "State / local body",
    employee: ["PT"],
    company: [],
    due: null,
  },
  {
    name: "Labour welfare fund",
    to: "State welfare board",
    employee: ["LWF"],
    company: ["LWF_ER"],
    due: null,
  },
] as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function nextMonth(month: string) {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m === 12 ? `Jan ${y + 1}` : `${MONTHS[m]} ${y}`;
}

const byCodes = (slips: PayslipView[], codes: readonly string[]) => total(slips, (p) => p.lines.filter((l) => codes.includes(l.code.toUpperCase())).reduce((s, l) => s + l.amount, 0));

/** What this month owes each government body, split into the employees' and the company's share. */
export function GovernmentDues({ month, slips }: { month: string; slips: PayslipView[] }) {
  const rows = HEADS.map((h) => {
    const employee = byCodes(slips, h.employee);
    const company = byCodes(slips, h.company);
    return {
      ...h,
      employee,
      company,
      sum: Math.round((employee + company) * 100) / 100,
    };
  }).filter((r) => r.sum > 0);
  if (!rows.length) return null;
  const grand = sumOf(rows.map((r) => r.sum));

  return (
    <section aria-labelledby="dues-title" className="rounded-xl bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="dues-title" className="flex items-center gap-2 text-title-3 text-ink">
            <Landmark aria-hidden className="size-4 text-ink-3" /> Government dues
          </h2>
          <p className="mt-0.5 text-caption text-ink-3">Taken from pay plus the company&apos;s share, to deposit for this month.</p>
        </div>
        <a href={`/api/payroll/${month}/statutory`} className="text-caption text-brand-ink underline-offset-4 hover:underline">
          Challan summary (Excel)
        </a>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[520px] text-body">
          <thead>
            <tr className="text-col-header text-ink-3">
              <th className="py-2 pr-3 text-left font-medium">Head</th>
              <th className="px-3 py-2 text-right font-medium">From pay</th>
              <th className="px-3 py-2 text-right font-medium">Company</th>
              <th className="px-3 py-2 text-right font-medium">To deposit</th>
              <th className="py-2 pl-3 text-left font-medium">Due by</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line border-t border-line">
            {rows.map((r) => (
              <tr key={r.name}>
                <td className="py-2.5 pr-3">
                  <span className="block font-medium text-ink">{r.name}</span>
                  <span className="block text-caption text-ink-3">{r.to}</span>
                </td>
                <td className="px-3 py-2.5 text-right text-ink-2 tabular-nums">{rupees(r.employee)}</td>
                <td className="px-3 py-2.5 text-right text-ink-2 tabular-nums">{r.company ? rupees(r.company) : <span className="text-ink-3">—</span>}</td>
                <td className="px-3 py-2.5 text-right font-medium text-ink tabular-nums">{rupees(r.sum)}</td>
                <td className="py-2.5 pl-3 text-ink-2 tabular-nums">{r.due ? r.due(month) : <span className="text-caption text-ink-3">As per state</span>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-line-strong">
              <td className="py-2.5 pr-3 font-medium text-ink">Total</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-ink-2">{rupees(sumOf(rows.map((r) => r.employee)))}</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-ink-2">{rupees(sumOf(rows.map((r) => r.company)))}</td>
              <td className="px-3 py-2.5 text-right font-medium text-ink tabular-nums">{rupees(grand)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
