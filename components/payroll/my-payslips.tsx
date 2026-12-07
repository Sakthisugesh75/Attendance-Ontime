"use client";

import { ChevronRight, Download, ReceiptIndianRupee } from "lucide-react";
import { useState } from "react";
import { EmptyState, PageHeader } from "@/components/layout/page-header";
import * as T from "@/components/reports/table-styles";
import { Button } from "@/components/ui/button";
import type { Registrations } from "@/lib/payroll/payslip-parts";
import { days, rupees, type PayslipView } from "@/lib/payroll/types";
import { monthLabel } from "@/lib/time";
import { PayslipSheet } from "./payslip-sheet";

/** The employee's own payslips (locked months only), newest first. */
export function MyPayslips({ slips, registrations = null }: { slips: PayslipView[]; registrations?: Registrations | null }) {
  const [openId, setOpenId] = useState<number | null>(null);
  const open = slips.find((s) => s.id === openId) ?? null;
  const latest = slips[0];
  const year = latest ? yearSoFar(slips, latest.month) : null;

  return (
    <div className="space-y-6">
      <PageHeader title="My payslips" description="Your payslip for each month, once HR has finalised it." />

      {latest && (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section className="rounded-xl bg-surface p-5 shadow-card sm:p-6">
            <p className="text-caption text-ink-3">Latest · {monthLabel(latest.month)}</p>
            <p className="mt-1 text-[40px] leading-[44px] font-light tracking-[-0.04em] text-ink tabular-nums">{rupees(latest.net)}</p>
            <p className="mt-1 text-body text-ink-2 tabular-nums">
              Net pay for {days(latest.payableDays)} of {days(latest.monthDays)} days · gross {rupees(latest.gross)}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setOpenId(latest.id)}>
                View payslip
              </Button>
              <Button asChild>
                <a href={`/api/payslips/${latest.id}/pdf`}>
                  <Download /> Download PDF
                </a>
              </Button>
            </div>
          </section>
          {year && (
            <section aria-labelledby="fy-title" className="rounded-xl bg-surface p-5 shadow-card sm:p-6">
              <h2 id="fy-title" className="text-caption text-ink-3">
                This financial year · {year.label} · <span className="tabular-nums">{year.months}</span> {year.months === 1 ? "month" : "months"}
              </h2>
              <dl className="mt-3 grid grid-cols-2 gap-2">
                {[
                  ["Take-home", year.net],
                  ["Gross pay", year.gross],
                  ["PF saved", year.pf],
                  ["Income tax deducted", year.tds],
                ].map(([k, v]) => (
                  <div key={k as string} className="rounded-lg bg-glass px-3 py-2.5">
                    <dt className="text-caption text-ink-3">{k}</dt>
                    <dd className="mt-0.5 truncate text-title-3 font-light tracking-[-0.02em] text-ink tabular-nums">{rupees(v as number)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
      )}

      <section className={T.tablePanel}>
        {!slips.length ? (
          <EmptyState icon={ReceiptIndianRupee} title="No payslips yet">
            When HR finalises a month&apos;s payroll, your payslip shows up here and you get a notification.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {slips.map((s) => (
              <li key={s.id} className="flex items-center gap-2 pr-2">
                <button
                  type="button"
                  onClick={() => setOpenId(s.id)}
                  className="flex min-h-14 min-w-0 flex-1 items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-[120ms] hover:bg-sunken sm:px-5"
                >
                  <span className="min-w-0">
                    <span className="block text-body font-medium text-ink">{monthLabel(s.month)}</span>
                    <span className="block text-caption text-ink-3 tabular-nums">
                      {days(s.payableDays)} payable days
                      {s.lopDays ? ` · ${days(s.lopDays)} loss of pay` : ""}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 text-body font-medium text-ink tabular-nums">
                    {rupees(s.net)}
                    <ChevronRight aria-hidden className="size-4 text-ink-3" />
                  </span>
                </button>
                <Button variant="ghost" size="icon" asChild>
                  <a href={`/api/payslips/${s.id}/pdf`} aria-label={`Download the payslip for ${monthLabel(s.month)}`}>
                    <Download />
                  </a>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <PayslipSheet payslip={open} editable={false} showName={false} showWorking={false} registrations={registrations} onClose={() => setOpenId(null)} />
    </div>
  );
}

/** Totals of this financial year (April to March) up to the latest payslip. */
function yearSoFar(slips: PayslipView[], latest: string) {
  const y = Number(latest.slice(0, 4));
  const start = Number(latest.slice(5, 7)) >= 4 ? y : y - 1;
  const from = `${start}-04`;
  const mine = slips.filter((s) => s.month >= from && s.month <= latest);
  const add = (pick: (s: PayslipView) => number) => Math.round(mine.reduce((t, s) => t + pick(s), 0) * 100) / 100;
  const codes = (s: PayslipView, list: string[]) => s.lines.filter((l) => list.includes(l.code.toUpperCase())).reduce((t, l) => t + l.amount, 0);
  return {
    label: `${start}-${String(start + 1).slice(2)}`,
    months: mine.length,
    net: add((s) => s.net),
    gross: add((s) => s.gross),
    pf: add((s) => codes(s, ["PF", "VPF"])),
    tds: add((s) => codes(s, ["TDS"])),
  };
}
