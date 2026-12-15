"use client";

import { CheckCheck, ChevronDown } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { BlockedChip, ReportBody, ReviewChip } from "@/components/daily-reports/report-body";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { HistoryRow } from "@/lib/daily-reports";
import { formatDate, WEEKDAYS, weekdayOf } from "@/lib/time";
import { cn, initials } from "@/lib/utils";
import { fmtHours } from "@/lib/validations/daily-reports";

/**
 * Reports → Daily report history: one row per sent report (date, person, first task, hours,
 * review and blocked chips). Tap a row to read the whole report and the reviewer's comment, in
 * the same layout employees see in their own history. A report still waiting for review links to
 * reviewing it (that day in Daily reports → Team) for people who may review.
 */
export function ReportHistoryList({ rows, canReview = false }: { rows: HistoryRow[]; canReview?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <ul className="divide-y divide-line" data-testid="report-history-admin">
      {rows.map((r) => {
        const expanded = open === r.id;
        return (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => setOpen(expanded ? null : r.id)}
              aria-expanded={expanded}
              className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-[120ms] outline-none hover:bg-sunken focus-visible:bg-sunken focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset sm:px-6"
            >
              <span className="grid w-11 shrink-0 place-items-center rounded-md border border-line bg-surface py-1 text-center">
                <span className="text-caption text-ink-3">{WEEKDAYS[weekdayOf(r.date)]!.slice(0, 3)}</span>
                <span className="text-title-3 text-ink tabular-nums">{r.date.slice(8)}</span>
              </span>
              <Avatar className="size-8 shrink-0 max-sm:hidden">
                <AvatarFallback className="bg-sunken text-[11px] font-semibold text-ink-2">{initials(r.employee.name)}</AvatarFallback>
              </Avatar>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium text-ink">
                  {r.employee.name}
                  <span className="ml-2 text-caption font-normal text-ink-3 tabular-nums">
                    {r.employee.code}
                    {r.employee.department && ` · ${r.employee.department}`}
                  </span>
                </span>
                <span className="mt-0.5 block truncate text-caption text-ink-2">{r.tasks[0]?.title ?? (r.summary || "Report")}</span>
                <span className="mt-0.5 block text-caption text-ink-3 tabular-nums">
                  {formatDate(r.date)} · {r.tasks.length} task{r.tasks.length === 1 ? "" : "s"} · {fmtHours(r.hours)}
                </span>
              </span>
              <span className="hidden shrink-0 items-center gap-1.5 md:flex">
                {r.blocked && <BlockedChip />}
                <ReviewChip reviewed={!!r.reviewed} />
              </span>
              <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-ink-3 transition-transform duration-[180ms]", expanded && "rotate-180")} />
            </button>
            {expanded && (
              <div className="animate-in fade-in slide-in-from-top-1 space-y-4 border-t border-line bg-canvas px-4 py-4 duration-[180ms] sm:px-6">
                <div className="flex flex-wrap items-center gap-1.5 md:hidden">
                  {r.blocked && <BlockedChip />}
                  <ReviewChip reviewed={!!r.reviewed} />
                </div>
                {/* ReportBody shows when it was sent (and edited); no second "Sent" line here. */}
                <ReportBody report={r} />
                {canReview && !r.reviewed && (
                  <Button asChild variant="mint">
                    <Link href={`/daily-reports?view=team&date=${r.date}`}>
                      <CheckCheck aria-hidden /> Review this report
                    </Link>
                  </Button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
