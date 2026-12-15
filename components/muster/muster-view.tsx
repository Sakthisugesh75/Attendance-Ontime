"use client";

import { CalendarDays, Download, ListChecks, Rows3, Search, ThumbsUp, Users, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { MonthSwitcher } from "@/components/layout/month-switcher";
import { EmptyState, PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MusterData } from "@/lib/reports/muster";
import { monthDates, monthLabel } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BulkMarkDialog } from "./bulk-mark-dialog";
import { DaySheet } from "./day-sheet";
import { MusterCalendar } from "./muster-calendar";
import { isProblem } from "./muster-helpers";
import { MusterPeople } from "./muster-people";

/** `canEdit` / `canExport` only hide buttons; the actions and the export route check permissions and reach. */
export function MusterView({
  data,
  departments,
  department,
  branches = [],
  branch = null,
  initialQuery,
  canEdit,
  canExport,
  leaveTypes = [],
}: {
  data: MusterData;
  departments: { id: number; name: string }[];
  department: number | null;
  /** Branches to filter by (shown with more than one) */
  branches?: { id: number; name: string }[];
  branch?: number | null;
  initialQuery: string;
  canEdit: boolean;
  canExport: boolean;
  /** For bulk marking leave: the type it comes out of */
  leaveTypes?: { id: number; name: string; isPaid: boolean }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(initialQuery);
  const [open, setOpen] = useState<{ employeeId: number; date: string } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  // Exceptions view: problem days keep their colour, the rest fade, and only people with problems show.
  const [exceptions, setExceptions] = useState(searchParams.get("view") === "exceptions");
  // People (default): a row per person with their month as a strip. Calendar: the month by day.
  const [layout, setLayout] = useState<"people" | "calendar">(searchParams.get("layout") === "calendar" ? "calendar" : "people");
  // The calendar's selected day: from the link, else today, else the month's last day so far.
  const [day, setDay] = useState(() => {
    const asked = searchParams.get("day");
    if (asked && data.dates.some((d) => d.date === asked)) return asked;
    return data.dates.find((d) => d.today)?.date ?? data.dates.filter((d) => !d.future).at(-1)?.date ?? data.dates[0]!.date;
  });

  const currentMonth = data.today.slice(0, 7);
  const dates = monthDates(data.month);

  const go = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === "") next.delete(k);
      else next.set(k, v);
    }
    start(() => router.push(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false }));
  };

  // Search filters on the client; the URL keeps it for sharing / reloads.
  useEffect(() => {
    const id = setTimeout(() => {
      const next = new URLSearchParams(window.location.search);
      if (q) next.set("q", q);
      else next.delete("q");
      if (exceptions) next.set("view", "exceptions");
      else next.delete("view");
      if (layout === "calendar") {
        next.set("layout", "calendar");
        next.set("day", day);
      } else {
        next.delete("layout");
        next.delete("day");
      }
      window.history.replaceState(null, "", `${pathname}${next.size ? `?${next}` : ""}`);
    }, 250);
    return () => clearTimeout(id);
  }, [q, exceptions, layout, day, pathname]);

  // Problem days per person (absent, late, half day, missing punch-out), counted once per month.
  const problems = useMemo(
    () => new Map(data.rows.map((r) => [r.id, r.cells.filter((c, i) => isProblem(c, data.dates[i]!.today)).length])),
    [data.rows, data.dates],
  );
  const problemDays = [...problems.values()].reduce((a, b) => a + b, 0);

  const searched = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? data.rows.filter((r) => r.name.toLowerCase().includes(t) || r.code.toLowerCase().includes(t)) : data.rows;
  }, [data.rows, q]);
  const rows = exceptions ? searched.filter((r) => (problems.get(r.id) ?? 0) > 0) : searched;

  const exportHref = `/api/export/muster-xlsx?from=${dates[0]}&to=${dates.at(-1)}${branch ? `&branch=${branch}` : ""}${department ? `&dept=${department}` : ""}`;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="People · monthly register"
        title="Muster roll"
        description="Everyone's month at a glance. Select a day to see punches and history, or to correct it."
        actions={
          <>
            {canExport && (
              <Button variant="outline" className="h-11 sm:h-10" asChild>
                <a href={exportHref} download>
                  <Download /> Excel (old layout)
                </a>
              </Button>
            )}
            {canEdit && (
              <Button className="h-11 sm:h-10" onClick={() => setBulkOpen(true)}>
                <ListChecks /> Bulk mark
              </Button>
            )}
          </>
        }
      />

      <section className="overflow-hidden rounded-xl bg-surface shadow-card">
        {/* Toolbar (DESIGN.md §4.3): month stepper, department, search, count */}
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5 sm:px-4">
          <MonthSwitcher month={data.month} current={currentMonth} />
          {branches.length > 1 && (
            <Select value={branch ? String(branch) : "all"} onValueChange={(v) => go({ branch: v === "all" ? undefined : v })}>
              <SelectTrigger className="w-full min-w-0 sm:w-44" aria-label="Branch">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All branches</SelectItem>
                {branches.map((b) => (
                  <SelectItem key={b.id} value={String(b.id)}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select value={department ? String(department) : "all"} onValueChange={(v) => go({ dept: v === "all" ? undefined : v })}>
            <SelectTrigger className="w-full min-w-0 sm:w-48" aria-label="Department">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All departments</SelectItem>
              {departments.map((d) => (
                <SelectItem key={d.id} value={String(d.id)}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="relative w-full sm:w-60">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or code" className="pl-9" aria-label="Search employees" />
          </div>
          {(q || department || branch) && (
            <Button
              variant="ghost"
              className="h-11 sm:h-8"
              onClick={() => {
                setQ("");
                go({ dept: undefined, branch: undefined, q: undefined });
              }}
            >
              <X /> Clear
            </Button>
          )}
          <p className="ml-auto hidden text-caption text-ink-3 lg:block">
            <span className="tabular-nums">{rows.length}</span> {rows.length === 1 ? "person" : "people"}{exceptions ? " with exceptions" : ""} in <span className="tabular-nums">{monthLabel(data.month)}</span>
          </p>
        </div>

        {/* View switch + legend (always visible above the grid) */}
        <div className="flex flex-col gap-3 border-b border-line px-3 py-2.5 sm:px-4 lg:flex-row lg:items-center lg:gap-4">
          <div role="radiogroup" aria-label="Show" className="grid shrink-0 grid-cols-2 gap-1 rounded-full bg-sunken p-1 sm:w-80">
            {[
              { value: false, label: "Everything" },
              { value: true, label: `Exceptions · ${problemDays}` },
            ].map((o) => (
              <button
                key={String(o.value)}
                type="button"
                role="radio"
                aria-checked={exceptions === o.value}
                onClick={() => setExceptions(o.value)}
                title={o.value ? "Absent, late, half day and missing punch-out days only" : undefined}
                className={cn(
                  "h-10 rounded-full px-3 text-label whitespace-nowrap tabular-nums transition-colors duration-[120ms] outline-none focus-visible:ring-2 focus-visible:ring-brand sm:h-8",
                  exceptions === o.value ? "bg-surface text-ink shadow-sm" : "text-ink-2 hover:text-ink",
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            {layout === "calendar" ? (
              <p className="text-caption text-ink-3">
                The yellow bar shows how many came in. Badges: <span className="text-ink-2">M</span> missing punch-out, <span className="text-ink-2">A</span> absent,{" "}
                <span className="text-ink-2">H</span> half day, <span className="text-ink-2">L</span> late, <span className="text-ink-2">LV</span> on leave. Select a day to see everyone.
              </p>
            ) : (
              <p className="text-caption text-ink-3">
                Each bar is a day: <span className="text-ink-2">tall</span> needs fixing, <span className="text-ink-2">short</span> was worked or on leave, a{" "}
                <span className="text-ink-2">dot</span> is an off day. Select a date to open it.
              </p>
            )}
          </div>
          <div role="radiogroup" aria-label="Layout" className="flex shrink-0 gap-1 rounded-full bg-sunken p-1">
            {(
              [
                { value: "people", label: "People", icon: Rows3 },
                { value: "calendar", label: "Calendar", icon: CalendarDays },
              ] as const
            ).map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={layout === o.value}
                onClick={() => setLayout(o.value)}
                className={cn(
                  "inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-3.5 text-label whitespace-nowrap transition-colors duration-[120ms] outline-none focus-visible:ring-2 focus-visible:ring-brand sm:h-8",
                  layout === o.value ? "bg-surface text-ink shadow-sm" : "text-ink-2 hover:text-ink",
                )}
              >
                <o.icon aria-hidden className="size-4" /> {o.label}
              </button>
            ))}
          </div>
        </div>

        {rows.length === 0 && exceptions && searched.length > 0 ? (
          <EmptyState icon={ThumbsUp} art="thumbs" title="Nothing to fix this month">
            No absences, late marks, half days or missing punch-outs{q ? " for this search" : ""}. Switch to Everything to see every day.
          </EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState icon={Users} title={data.rows.length ? "No one matches this search" : "No one was employed this month"}>
            {data.rows.length ? "Try another name or clear the filters." : "Pick another month or department."}
          </EmptyState>
        ) : (
          <div className={cn("transition-opacity duration-[180ms]", pending && "opacity-60")} aria-busy={pending || undefined}>
            {layout === "calendar" ? (
              <MusterCalendar data={data} rows={searched} exceptions={exceptions} selected={day} onSelect={setDay} onOpen={(employeeId, date) => setOpen({ employeeId, date })} />
            ) : (
              <MusterPeople data={data} rows={rows} exceptions={exceptions} onOpen={(employeeId, date) => setOpen({ employeeId, date })} />
            )}
          </div>
        )}
        <p className="border-t border-line px-3 py-2.5 text-caption text-ink-3 sm:px-4">
          {layout === "calendar"
            ? "The month by day: select a day, then a person, to see their punches and history."
            : "The month by person: select a date to see its punches and history, or switch to Calendar to see the month by day."}
        </p>
      </section>

      <DaySheet target={open} onClose={() => setOpen(null)} />
      {canEdit && <BulkMarkDialog open={bulkOpen} onOpenChange={setBulkOpen} employees={data.rows.map((r) => ({ id: r.id, name: r.name, code: r.code }))} today={data.today} month={data.month} leaveTypes={leaveTypes} />}
    </div>
  );
}
