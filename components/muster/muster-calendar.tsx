"use client";

import type { AttendanceStatus } from "@prisma/client";
import { Moon, PartyPopper } from "lucide-react";
import { StatusChip } from "@/components/attendance/status-chip";
import { EmployeeAvatar } from "@/components/employees/employee-avatar";
import type { MusterCell, MusterData, MusterDate, MusterRow } from "@/lib/reports/muster";
import { STATUS_META } from "@/lib/status";
import { formatClock, formatDate, formatDuration, WEEKDAYS } from "@/lib/time";
import { cn } from "@/lib/utils";
import { describe, isProblem, missingOut, outside } from "./muster-helpers";

/** Monday-first week (DESIGN.md §7). */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** Problem badges on a day tile, in the order HR fixes them. Letter codes are fine in a dense grid (§3). */
const BADGES = [
  { key: "missing", short: "M", label: "missing punch-out", cls: STATUS_META.MISSING_PUNCH_OUT.chip },
  { key: "absent", short: "A", label: "absent", cls: STATUS_META.ABSENT.chip },
  { key: "half", short: "H", label: "half day", cls: STATUS_META.HALF_DAY.chip },
  { key: "late", short: "L", label: "late", cls: STATUS_META.LATE.chip },
  { key: "leave", short: "LV", label: "on leave", cls: STATUS_META.LEAVE.chip },
] as const;
type BadgeKey = (typeof BADGES)[number]["key"];

const WORKED = new Set<AttendanceStatus>(["PRESENT", "LATE", "WFH", "ON_DUTY", "HALF_DAY", "MISSING_PUNCH_OUT"]);

function dayStats(rows: MusterRow[], i: number, d: MusterDate) {
  const n: Record<BadgeKey, number> = { missing: 0, absent: 0, half: 0, late: 0, leave: 0 };
  let employed = 0;
  let worked = 0;
  for (const r of rows) {
    const c = r.cells[i]!;
    if (outside(c)) continue;
    employed++;
    if ((c.s && WORKED.has(c.s)) || c.in !== null) worked++;
    if (missingOut(c, d.today)) n.missing++;
    else if (c.s === "ABSENT") n.absent++;
    else if (c.s === "HALF_DAY") n.half++;
    else if (c.s === "LATE") n.late++;
    if (c.s === "LEAVE" || c.s === "PERMISSION") n.leave++;
  }
  const problems = n.missing + n.absent + n.half + n.late;
  return { n, employed, worked, problems };
}

/**
 * The muster roll as a month calendar: one tile per day with how many came in (a butter fill)
 * and what needs fixing (letter badges); selecting a day lists everyone for it, and each person
 * opens the day sheet. The team's month by day, where the People view is the month by person.
 */
export function MusterCalendar({
  data,
  rows,
  exceptions,
  selected,
  onSelect,
  onOpen,
}: {
  data: MusterData;
  rows: MusterRow[];
  exceptions: boolean;
  selected: string;
  onSelect: (date: string) => void;
  onOpen: (employeeId: number, date: string) => void;
}) {
  const lead = (data.dates[0]!.weekday + 6) % 7;
  const si = Math.max(0, data.dates.findIndex((d) => d.date === selected));
  const sel = data.dates[si]!;

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_23rem]">
      <div className="p-3 sm:p-4">
        <div aria-hidden className="mb-2 grid grid-cols-7 gap-1.5 sm:gap-2">
          {WEEK.map((w) => (
            <span key={w} className={cn("px-1 text-caption", w === 0 || w === 6 ? "text-ink-3" : "text-ink-2")}>
              <span className="sm:hidden">{WEEKDAYS[w]!.slice(0, 1)}</span>
              <span className="hidden sm:inline">{WEEKDAYS[w]!.slice(0, 3)}</span>
            </span>
          ))}
        </div>
        <ul className="grid grid-cols-7 gap-1.5 sm:gap-2" aria-label="Days">
          {Array.from({ length: lead }, (_, i) => (
            <li key={`lead-${i}`} aria-hidden />
          ))}
          {data.dates.map((d, i) => (
            <li key={d.date}>
              <DayTile d={d} stats={dayStats(rows, i, d)} exceptions={exceptions} selected={i === si} onSelect={() => onSelect(d.date)} />
            </li>
          ))}
        </ul>
      </div>
      <DayPanel rows={rows} index={si} d={sel} exceptions={exceptions} onOpen={onOpen} />
    </div>
  );
}

function DayTile({
  d,
  stats,
  exceptions,
  selected,
  onSelect,
}: {
  d: MusterDate;
  stats: ReturnType<typeof dayStats>;
  exceptions: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const { n, employed, worked, problems } = stats;
  const quiet = exceptions && !problems;
  const share = employed ? worked / employed : 0;
  const badges = BADGES.filter((b) => n[b.key] && !(exceptions && b.key === "leave"));
  const words = d.future
    ? "upcoming"
    : d.off
      ? (d.holiday ?? "weekly off")
      : [`${worked} of ${employed} came in`, ...badges.map((b) => `${n[b.key]} ${b.label}`)].join(", ");

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${formatDate(d.date)}${d.today ? " (today)" : ""}: ${words}`}
      className={cn(
        "group relative flex h-16 w-full flex-col rounded-md p-1.5 text-left outline-none transition-[background-color,box-shadow] duration-[120ms] sm:h-28 sm:rounded-lg sm:p-2.5",
        "focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
        d.future
          ? "border border-dashed border-line text-ink-3 hover:bg-sunken"
          : d.off
            ? d.holiday
              ? "bg-st-holiday-tint text-st-holiday-fg"
              : "bg-sunken text-ink-3"
            : "bg-glass ring-1 ring-line ring-inset hover:bg-raised",
        selected && "ring-2 ring-brand ring-inset",
      )}
    >
      <span className="flex items-start justify-between gap-1">
        <span
          className={cn(
            "grid size-6 place-items-center rounded-full text-caption font-semibold tabular-nums sm:size-7 sm:text-label",
            d.today ? "bg-butter text-on-butter" : quiet ? "text-ink-3" : "text-ink",
          )}
        >
          {String(d.day).padStart(2, "0")}
        </span>
        {!d.future && !d.off && employed > 0 && (
          <span className={cn("hidden text-caption tabular-nums sm:block", quiet ? "text-ink-3" : "text-ink-2")}>
            {worked}/{employed}
          </span>
        )}
      </span>

      {d.off && !d.future ? (
        <span className="mt-auto flex min-w-0 items-center gap-1 text-caption">
          {d.holiday ? <PartyPopper aria-hidden className="size-3.5 shrink-0" /> : <Moon aria-hidden className="size-3.5 shrink-0" />}
          <span className="hidden truncate sm:inline">{d.holiday ?? "Weekly off"}</span>
        </span>
      ) : !d.future && employed > 0 ? (
        <>
          {/* Badges: letters on phones, letter + count from sm. */}
          <span className="mt-auto flex flex-wrap gap-0.5 sm:mb-2 sm:gap-1">
            {badges.slice(0, 3).map((b) => (
              <span key={b.key} className={cn("inline-flex h-4 items-center rounded-full px-1 text-[10px] leading-none font-semibold tabular-nums sm:h-5 sm:px-1.5 sm:text-caption", b.cls)}>
                {b.short}
                <span className="hidden sm:inline">&nbsp;{n[b.key]}</span>
              </span>
            ))}
          </span>
          {/* How many came in, as the butter worked-time fill. */}
          <span aria-hidden className={cn("hidden h-1.5 overflow-hidden rounded-full bg-sunken sm:block", quiet && "opacity-50")}>
            <span className="block h-full rounded-full bg-butter" style={{ width: `${Math.round(share * 100)}%` }} />
          </span>
        </>
      ) : null}
    </button>
  );
}

function DayPanel({
  rows,
  index,
  d,
  exceptions,
  onOpen,
}: {
  rows: MusterRow[];
  index: number;
  d: MusterDate;
  exceptions: boolean;
  onOpen: (employeeId: number, date: string) => void;
}) {
  const { n, employed, worked } = dayStats(rows, index, d);
  const people = rows
    .map((r) => ({ r, c: r.cells[index]! }))
    .filter(({ c }) => !outside(c))
    .map((p) => ({ ...p, problem: isProblem(p.c, d.today) }))
    .filter((p) => !exceptions || p.problem)
    .sort((a, b) => Number(b.problem) - Number(a.problem) || a.r.name.localeCompare(b.r.name));
  const title = `${WEEKDAYS[d.weekday]}, ${formatDate(d.date)}`;

  return (
    <section aria-label={`Day: ${formatDate(d.date)}`} className="border-t border-line lg:border-t-0 lg:border-l">
      <header className="border-b border-line px-3 py-3 sm:px-4">
        <h3 className="text-title-3 text-ink tabular-nums">{title}</h3>
        <p className="mt-0.5 text-caption text-ink-3 tabular-nums">
          {d.future
            ? "Upcoming day"
            : d.off
              ? (d.holiday ?? "Weekly off")
              : [`${worked} of ${employed} came in`, n.absent && `${n.absent} absent`, n.late && `${n.late} late`, n.missing && `${n.missing} missing punch-out`, n.leave && `${n.leave} on leave`]
                  .filter(Boolean)
                  .join(" · ")}
        </p>
      </header>

      {d.future ? (
        <p className="px-3 py-6 text-body text-ink-2 sm:px-4">This day hasn&apos;t happened yet. Pick a past day to see who came in.</p>
      ) : people.length === 0 ? (
        <p className="px-3 py-6 text-body text-ink-2 sm:px-4">{exceptions ? "Nothing to fix on this day." : "No one was employed on this day."}</p>
      ) : (
        <ul className="divide-y divide-line lg:max-h-[38rem] lg:overflow-y-auto" aria-label={`People on ${formatDate(d.date)}`}>
          {people.map(({ r, c }) => (
            <li key={r.id}>
              <PersonDay name={r.name} code={r.code} c={c} d={d} onOpen={() => onOpen(r.id, d.date)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PersonDay({ name, code, c, d, onOpen }: { name: string; code: string; c: MusterCell; d: MusterDate; onOpen: () => void }) {
  const missing = missingOut(c, d.today);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={describe(name, d.date, c, d.holiday)}
      className="flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none transition-colors duration-[120ms] hover:bg-sunken focus-visible:bg-sunken focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset sm:px-4"
    >
      <EmployeeAvatar name={name} photo={null} className="size-9 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-body font-medium text-ink">{name}</span>
          {c.edited && <span title="Edited by HR" className="size-1.5 shrink-0 rounded-full bg-ink-3" />}
        </span>
        <span className="block truncate text-caption text-ink-3 tabular-nums">
          {c.in !== null ? `${formatClock(c.in)} – ${c.out !== null ? formatClock(c.out) : "no punch-out"}` : code}
          {c.worked ? ` · ${formatDuration(c.worked)}` : ""}
          {c.late ? ` · late by ${formatDuration(c.late)}` : ""}
        </span>
      </span>
      <StatusChip
        status={missing ? "MISSING_PUNCH_OUT" : c.s}
        label={c.s || missing ? undefined : c.off ? (d.holiday ?? "Weekly off") : "No status yet"}
        className="shrink-0"
      />
    </button>
  );
}
