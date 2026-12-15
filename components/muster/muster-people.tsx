"use client";

import type { AttendanceStatus } from "@prisma/client";
import { EmployeeAvatar } from "@/components/employees/employee-avatar";
import { Illustration, type ArtName } from "@/components/ui/illustration";
import { attendanceRate } from "@/lib/attendance/rate";
import type { MusterCell, MusterData, MusterRow } from "@/lib/reports/muster";
import { STATUS_META } from "@/lib/status";
import { formatDate, monthLabel } from "@/lib/time";
import { cn } from "@/lib/utils";
import { isProblem, missingOut } from "./muster-helpers";

/** Problem kinds in the order HR fixes them before payroll. */
const KINDS = ["MISSING_PUNCH_OUT", "ABSENT", "HALF_DAY", "LATE"] as const satisfies readonly AttendanceStatus[];
type Kind = (typeof KINDS)[number];

const kindOf = (c: MusterCell, today: boolean): Kind | null => {
  if (missingOut(c, today)) return "MISSING_PUNCH_OUT";
  return c.s === "ABSENT" || c.s === "HALF_DAY" || c.s === "LATE" ? c.s : null;
};

/** The same attendance % as every other screen (lib/attendance/rate.ts): never above 100%. */
const rateOf = (row: MusterRow, data: MusterData) => attendanceRate(row.cells.map((c, i) => ({ status: c.s, offDay: c.off, future: data.dates[i]!.future })));

function summarise(row: MusterRow, data: MusterData) {
  const problems: Record<Kind, string[]> = { MISSING_PUNCH_OUT: [], ABSENT: [], HALF_DAY: [], LATE: [] };
  row.cells.forEach((c, i) => {
    const d = data.dates[i]!;
    const k = kindOf(c, d.today);
    if (k) problems[k].push(d.date);
  });
  const { rate, working, offDayWorked } = rateOf(row, data);
  return { working, offDayWorked, problems, rate, missing: problems.MISSING_PUNCH_OUT.length };
}

/** "9.5" for half days, "9" otherwise. */
const days = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * The muster roll as people, not a spreadsheet: month tiles on top, then one row per person
 * with their month drawn as a strip (DESIGN.md §0 "day strip"), the days that need fixing as
 * chips (icon + word + dates, each date opens the day) and their totals. The grid stays one
 * switch away for HR who want every letter.
 */
export function MusterPeople({
  data,
  rows,
  exceptions,
  onOpen,
}: {
  data: MusterData;
  rows: MusterRow[];
  exceptions: boolean;
  onOpen: (employeeId: number, date: string) => void;
}) {
  const people = rows.map((r) => ({ row: r, ...summarise(r, data) }));
  // In the exceptions view the people with the most to fix come first.
  if (exceptions) people.sort((a, b) => problemCount(b.problems) - problemCount(a.problems) || a.row.name.localeCompare(b.row.name));

  return (
    <div>
      <MonthTiles data={data} />
      <ul className="divide-y divide-line border-t border-line" aria-label={`Attendance in ${monthLabel(data.month)}`}>
        {people.map((p) => (
          <li key={p.row.id} className="grid gap-x-6 gap-y-3 px-3 py-4 sm:px-4 lg:grid-cols-[minmax(13rem,15rem)_minmax(0,1fr)_auto] lg:items-center">
            <Person row={p.row} rate={p.rate} />
            <div className="min-w-0 space-y-2.5">
              <MonthStrip data={data} row={p.row} missing={p.missing} onOpen={onOpen} />
              <Problems name={p.row.name} problems={p.problems} onOpen={(date) => onOpen(p.row.id, date)} />
            </div>
            <Totals row={p.row} rate={p.rate} working={p.working} offDayWorked={p.offDayWorked} />
          </li>
        ))}
      </ul>
    </div>
  );
}

const problemCount = (p: Record<Kind, string[]>) => KINDS.reduce((n, k) => n + p[k].length, 0);

/** The month in four numbers, each with its picture (one meaning per picture). */
function MonthTiles({ data }: { data: MusterData }) {
  let working = 0;
  let attended = 0;
  let offDayWorked = 0;
  let absent = 0;
  let late = 0;
  let missing = 0;
  let leave = 0;
  for (const r of data.rows) {
    const s = summarise(r, data);
    const a = rateOf(r, data);
    working += a.working;
    attended += a.attended;
    offDayWorked += a.offDayWorked;
    absent += r.totals.absent;
    late += r.totals.late;
    leave += r.totals.leave;
    missing += s.missing;
  }
  const rate = working ? Math.round((attended / working) * 100) : null;
  const tiles: { label: string; value: string; hint: string; art: ArtName }[] = [
    {
      label: "Attendance",
      value: rate === null ? "–" : `${rate}%`,
      hint: `${days(attended)} of ${working} working days${offDayWorked ? ` · +${offDayWorked} on off days` : ""}`,
      art: "check",
    },
    { label: "Late marks", value: String(late), hint: late === 1 ? "day someone came late" : "days someone came late", art: "snail" },
    { label: "Missing punch-outs", value: String(missing), hint: missing ? "fix these before payroll" : "nothing to fix", art: "clipboard" },
    { label: "Absent days", value: String(absent), hint: `${leave} ${leave === 1 ? "day" : "days"} on leave`, art: "zzz" },
  ];
  return (
    <div className="grid grid-cols-2 gap-2.5 p-3 sm:gap-3 sm:p-4 xl:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.label} className="flex items-start justify-between gap-2 rounded-lg bg-glass p-3.5 ring-1 ring-line ring-inset sm:p-4">
          <div className="min-w-0">
            <p className="text-label text-ink-2">{t.label}</p>
            <p className="mt-1 text-[28px] leading-9 font-light tracking-[-0.04em] text-ink tabular-nums sm:text-[32px] sm:leading-10">{t.value}</p>
            <p className="mt-0.5 text-caption text-ink-3 tabular-nums">{t.hint}</p>
          </div>
          <Illustration name={t.art} size={44} className="-mt-1 -mr-1 shrink-0 sm:size-[52px]" />
        </div>
      ))}
    </div>
  );
}

function Person({ row, rate }: { row: MusterRow; rate: number | null }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <EmployeeAvatar name={row.name} photo={null} className="size-10 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-body font-medium text-ink">{row.name}</p>
        <p className="truncate text-caption text-ink-3 tabular-nums [font-feature-settings:'zero']">
          {row.code}
          {row.department ? ` · ${row.department}` : ""}
        </p>
      </div>
      {/* On phones the rate sits beside the name; on desktop it has its own column. */}
      <p className="shrink-0 text-right lg:hidden">
        <span className="block text-title-2 font-light tracking-[-0.04em] text-ink tabular-nums">{rate === null ? "–" : `${rate}%`}</span>
        <span className="block text-caption text-ink-3">attendance</span>
      </p>
    </div>
  );
}

/**
 * The month as a strip of days. Problem days stand tall, worked and leave days are short bars,
 * off days are dots, so the shape reads even without colour; the chips below carry the words.
 * Clicking a day opens it (a mouse shortcut: keyboard and screen readers use the chips or the grid).
 */
function MonthStrip({ data, row, missing, onOpen }: { data: MusterData; row: MusterRow; missing: number; onOpen: (employeeId: number, date: string) => void }) {
  const label = `${row.name}, ${monthLabel(data.month)}: ${row.totals.present} present, ${row.totals.absent} absent, ${row.totals.late} late, ${row.totals.leave} leave${missing ? `, ${missing} missing punch-out` : ""}`;
  return (
    <div>
      <div role="img" aria-label={label} className="flex h-9 items-center gap-[3px]">
        {row.cells.map((c, i) => {
          const d = data.dates[i]!;
          const outside = c.s === "NOT_JOINED" || c.s === "EXITED";
          const problem = isProblem(c, d.today);
          const meta = c.s ? STATUS_META[c.s] : null;
          const off = c.s === "HOLIDAY" || c.s === "WEEKLY_OFF" || (!c.s && c.off);
          const bar = outside
            ? null
            : problem
              ? cn("h-8", missingOut(c, d.today) ? "bg-danger" : meta?.dot)
              : off
                ? cn("h-1.5", d.holiday || c.s === "HOLIDAY" ? "bg-st-holiday" : "bg-st-weeklyoff")
                : meta
                  ? cn("h-4", meta.dot)
                  : "h-1.5 bg-line";
          const clickable = !outside && !d.future;
          return (
            <div
              key={d.date}
              title={`${formatDate(d.date)} · ${meta?.label ?? (off ? (d.holiday ?? "Weekly off") : d.future ? "Upcoming" : "No status yet")}`}
              onClick={clickable ? () => onOpen(row.id, d.date) : undefined}
              className={cn("relative flex h-full min-w-0 flex-1 items-center justify-center rounded-full", clickable && "cursor-pointer hover:bg-sunken")}
            >
              {bar && <span className={cn("w-full max-w-2 rounded-full transition-[height] duration-[180ms]", bar)} />}
              {d.today && <span aria-hidden className="absolute -bottom-1.5 size-1 rounded-full bg-brand" />}
            </div>
          );
        })}
      </div>
      <div aria-hidden className="mt-1.5 flex justify-between text-caption text-ink-3 tabular-nums">
        <span>{formatDate(data.dates[0]!.date).slice(0, 6)}</span>
        <span>{formatDate(data.dates.at(-1)!.date).slice(0, 6)}</span>
      </div>
    </div>
  );
}

/** What needs fixing, as status chips: icon + word, then each date as a button that opens the day. */
function Problems({ name, problems, onOpen }: { name: string; problems: Record<Kind, string[]>; onOpen: (date: string) => void }) {
  const kinds = KINDS.filter((k) => problems[k].length);
  if (!kinds.length) return <p className="text-caption text-ink-3">Nothing to fix this month.</p>;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={`Days to check for ${name}`}>
      {kinds.map((k) => {
        const meta = STATUS_META[k];
        const Icon = meta.icon;
        const dates = problems[k];
        const shown = dates.slice(0, 6);
        return (
          <li key={k} className={cn("inline-flex min-h-9 items-center gap-1 rounded-full py-0.5 pr-1 pl-2 text-caption font-semibold sm:min-h-7", meta.chip)}>
            <Icon aria-hidden className="size-3.5 shrink-0" />
            <span className="mr-0.5">
              {meta.label} <span className="tabular-nums">{dates.length > 1 ? `×${dates.length}` : ""}</span>
            </span>
            {shown.map((date) => (
              <button
                key={date}
                type="button"
                onClick={() => onOpen(date)}
                aria-label={`${name}, ${meta.label.toLowerCase()} on ${formatDate(date)}: open the day`}
                className="grid h-8 min-w-8 place-items-center rounded-full bg-raised/70 px-1.5 font-medium tabular-nums outline-none hover:bg-raised focus-visible:ring-2 focus-visible:ring-brand sm:h-6 sm:min-w-6"
              >
                {date.slice(8, 10)}
              </button>
            ))}
            {dates.length > shown.length && <span className="px-1 font-medium tabular-nums">+{dates.length - shown.length}</span>}
          </li>
        );
      })}
    </ul>
  );
}

const hours = (m: number) => (Math.round((m / 60) * 10) / 10).toString();

function Totals({ row, rate, working, offDayWorked }: { row: MusterRow; rate: number | null; working: number; offDayWorked: number }) {
  const t = row.totals;
  const items = [
    { label: "Present", value: t.present, fg: "text-st-present-fg" },
    { label: "Absent", value: t.absent, fg: "text-st-absent-fg" },
    { label: "Late", value: t.late, fg: "text-st-late-fg" },
    { label: "Leave", value: t.leave, fg: "text-st-leave-fg" },
  ];
  return (
    <div className="flex items-center gap-5 lg:justify-end">
      <p className="hidden w-20 text-right lg:block">
        <span className="block text-[28px] leading-9 font-light tracking-[-0.04em] text-ink tabular-nums">{rate === null ? "–" : `${rate}%`}</span>
        <span className="block text-caption text-ink-3 tabular-nums">of {working} days</span>
        {/* Work on a holiday / weekly off: extra, shown here instead of pushing the % past 100. */}
        {offDayWorked > 0 && <span className="block text-caption text-ink-3 tabular-nums">+{offDayWorked} on off days</span>}
      </p>
      <dl className="grid flex-1 grid-cols-5 gap-x-3 gap-y-0.5 lg:flex-none">
        {items.map((i) => (
          <div key={i.label} className="min-w-11 text-left lg:text-right">
            <dt className="text-caption text-ink-3">{i.label}</dt>
            <dd className={cn("text-title-3 tabular-nums", i.value ? i.fg : "text-ink-3")}>{i.value}</dd>
          </div>
        ))}
        <div className="min-w-11 text-left lg:text-right">
          <dt className="text-caption text-ink-3">Hours</dt>
          <dd className="text-title-3 text-ink-2 tabular-nums">{hours(t.workedMinutes)}</dd>
        </div>
      </dl>
    </div>
  );
}
