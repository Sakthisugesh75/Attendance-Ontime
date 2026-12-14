"use client";

import { LiveRefresh } from "@/components/layout/live-refresh";
import { Download, History, Hourglass, NotebookPen } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { MyReportsData, PendingElsewhere, TeamDay } from "@/lib/daily-reports";
import { addDays, formatDate, monthDates } from "@/lib/time";
import { MyReports } from "./my-reports";
import { TeamReports } from "./team-reports";

export interface DailyReportsViewProps {
  view: "mine" | "team";
  /** Reviewer who also has an employee record: both tabs */
  showTabs: boolean;
  today: string;
  mine: { data: MyReportsData; initialDate: string } | null;
  team: { day: TeamDay; currentEmployeeId: number | null; isSuperAdmin: boolean } | null;
  /** Reports waiting for review on other days, to surface stragglers the per-day inbox hides. */
  otherPending?: PendingElsewhere;
  /** Can open Reports: shows a "History" link to Reports → Daily report history */
  canSeeHistory?: boolean;
}

export function DailyReportsView({ view, showTabs, today, mine, team, otherPending, canSeeHistory }: DailyReportsViewProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [, startNav] = useTransition();

  const switchView = (v: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("date");
    if (v === "team") next.set("view", "team");
    else next.set("view", "mine");
    startNav(() => router.replace(`${pathname}?${next}`, { scroll: false }));
  };

  const description =
    view === "team" && team
      ? team.day.stats.awaitingReview
        ? `${team.day.stats.awaitingReview} waiting for review · ${team.day.stats.missing} not sent for ${formatDate(team.day.date)}`
        : `End-of-day updates from your team · ${formatDate(team.day.date)}`
      : "A minute at the end of the day: what you did, what's next and what's in your way.";

  const exportUrl = (from: string, to: string) => `/api/export/daily-reports?from=${from}&to=${to}`;
  const month = monthDates(today.slice(0, 7));

  return (
    <div className="space-y-6">
      <LiveRefresh />
      <PageHeader
        eyebrow={view === "team" ? "Team reports" : "Daily report"}
        title="Daily reports"
        description={description}
        actions={
          view === "team" &&
          team && (
            <>
            {showTabs && (
              <Button variant="mint" onClick={() => switchView("mine")}>
                <NotebookPen /> Write my report
              </Button>
            )}
            {canSeeHistory && (
              <Button variant="outline" asChild>
                <Link href={`/reports?report=daily-reports&from=${addDays(today, -29)}&to=${today}`}>
                  <History /> History
                </Link>
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <Download /> Export
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>Excel · one row per task</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <a href={exportUrl(team.day.date, team.day.date)} download>
                    {formatDate(team.day.date)}
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={exportUrl(addDays(today, -6), today)} download>
                    Last 7 days
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={exportUrl(month[0]!, today)} download>
                    This month so far
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            </>
          )
        }
      />

      {showTabs && (
        <Tabs value={view} onValueChange={switchView}>
          <TabsList>
            <TabsTrigger value="mine" className="px-3">
              My reports
            </TabsTrigger>
            <TabsTrigger value="team" className="px-3">
              Team
            </TabsTrigger>
          </TabsList>
        </Tabs>
      )}

      {view === "team" && otherPending && (
        <Link
          href={`/daily-reports?view=team&date=${otherPending.earliest}`}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed border-st-pending bg-st-pending-tint px-4 py-3 text-st-pending-fg outline-none transition-[background-color] hover:bg-st-pending-tint/70 focus-visible:ring-2 focus-visible:ring-brand"
        >
          <Hourglass aria-hidden className="size-5 shrink-0" />
          <span className="flex-1 text-body">
            <span className="font-medium tabular-nums">
              {otherPending.count} {otherPending.count === 1 ? "report" : "reports"}
            </span>{" "}
            from other days {otherPending.count === 1 ? "is" : "are"} still waiting for review.
          </span>
          <span className="shrink-0 text-label font-medium tabular-nums">Review from {formatDate(otherPending.earliest)} →</span>
        </Link>
      )}

      {view === "mine" && mine && <MyReports data={mine.data} initialDate={mine.initialDate} />}
      {view === "team" && team && <TeamReports day={team.day} today={today} currentEmployeeId={team.currentEmployeeId} isSuperAdmin={team.isSuperAdmin} />}
    </div>
  );
}
