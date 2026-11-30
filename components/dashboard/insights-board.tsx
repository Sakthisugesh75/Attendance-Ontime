import { ArrowDownRight, ArrowUpRight, CalendarCheck, ClockAlert, Flame, Hourglass, LogIn, Minus, type LucideIcon } from "lucide-react";
import type { Arrival, Compare, Insights, MixKey, WeekDay } from "@/lib/attendance/insights";
import { STATUS_META } from "@/lib/status";
import { formatClock, formatDate, formatDuration, monthDates, monthLabel, WEEKDAYS } from "@/lib/time";
import { cn } from "@/lib/utils";

const shortMonth = (month: string) => monthLabel(month).slice(0, 3);
const hours = (m: number) => `${(Math.round((m / 60) * 10) / 10).toString()}h`;

/* ---------------------------------------------------------------- Last 7 days */

/**
 * The last seven days' hours, one bar per day against that day's full-day target (the track). The fill
 * is the butter → amber worked-time fill (DESIGN.md §0); off and leave days show their status
 * icon instead of a bar, with the word for screen readers and on hover.
 */
export function WeekCard({ insights }: { insights: Insights }) {
  const { week, weekWorked, weekTarget } = insights;
  const left = Math.max(0, weekTarget - weekWorked);
  const range = week.length ? `${formatDate(week[0]!.date).slice(0, 6)} – ${formatDate(week.at(-1)!.date).slice(0, 6)}` : "";
  return (
    <section aria-labelledby="week-title" className="flex flex-col rounded-xl bg-surface p-5 shadow-card sm:p-6">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="week-title" className="text-m-section text-ink">
          Last 7 days
        </h3>
        <span className="text-caption text-ink-3 tabular-nums">{range}</span>
      </div>
      <p className="mt-3 flex items-baseline gap-2">
        <span className="text-[40px] leading-11 font-light tracking-[-0.04em] text-ink tabular-nums">{formatDuration(weekWorked)}</span>
        {weekTarget > 0 && <span className="text-body text-ink-2 tabular-nums">of {formatDuration(weekTarget)}</span>}
      </p>
      <p className="mt-1 text-caption text-ink-3 tabular-nums">{weekTarget === 0 ? "No working days in the last 7 days" : left ? `${formatDuration(left)} short of the full days` : "Every full day done"}</p>

      <ol className="mt-5 grid flex-1 grid-cols-7 items-end gap-1.5 sm:gap-2.5" aria-label="Hours by day">
        {week.map((d) => (
          <WeekBar key={d.date} d={d} />
        ))}
      </ol>
    </section>
  );
}

function WeekBar({ d }: { d: WeekDay }) {
  const meta = d.status ? STATUS_META[d.status] : null;
  const noBar = d.target === 0 || (!d.worked && d.status && ["LEAVE", "ABSENT", "HOLIDAY", "WEEKLY_OFF"].includes(d.status));
  const share = d.target ? Math.min(1, d.worked / d.target) : 0;
  const words = `${WEEKDAYS[d.weekday]} ${formatDate(d.date)}: ${
    d.isFuture ? "upcoming" : d.worked ? `${formatDuration(d.worked)} worked${d.late ? `, late by ${formatDuration(d.late)}` : ""}` : (meta?.label ?? (d.target ? "not punched in" : "off"))
  }`;
  const Icon = meta?.icon;
  return (
    <li className="flex min-w-0 flex-col items-center gap-2" title={words}>
      <span className="sr-only">{words}</span>
      <span aria-hidden className="relative flex h-32 w-full max-w-10 items-end justify-center sm:h-36">
        {noBar ? (
          !d.isFuture &&
          Icon && (
            <span className={cn("grid size-8 place-items-center rounded-full", meta!.chip)}>
              <Icon className="size-4" />
            </span>
          )
        ) : (
          <span className={cn("relative h-full w-full overflow-hidden rounded-full", d.isFuture ? "border border-dashed border-line" : "bg-sunken")}>
            <span
              className="absolute inset-x-0 bottom-0 rounded-full bg-[linear-gradient(to_top,var(--ad-mint),var(--ad-late))] transition-[height] duration-500 ease-out"
              style={{ height: `${Math.max(d.worked ? 8 : 0, share * 100)}%` }}
            />
          </span>
        )}
        {d.isToday && <span className="absolute -bottom-1 size-1.5 rounded-full bg-brand" />}
      </span>
      <span aria-hidden className="text-center leading-tight">
        <span className={cn("block text-caption", d.isToday ? "font-semibold text-ink" : "text-ink-3")}>{WEEKDAYS[d.weekday]!.slice(0, 3)}</span>
        <span className={cn("block text-caption tabular-nums", d.late ? "text-st-late-fg" : "text-ink-2")}>{d.worked ? hours(d.worked) : "–"}</span>
      </span>
    </li>
  );
}

/* ---------------------------------------------------------------- Compared with last month */

/** `up`: the number went up (arrow direction); `good`: whether that's good news (colour). */
type Trend = { text: string; good: boolean | null; up?: boolean };

function trend(c: Compare, prev: string, kind: "rate" | "in" | "hours" | "late"): Trend | null {
  if (c.now === null || c.before === null) return null;
  const diff = c.now - c.before;
  const m = shortMonth(prev);
  if (diff === 0) return { text: `Same as ${m}`, good: null };
  return { ...describeTrend(kind, diff, m, c.before), up: diff > 0 };
}

function describeTrend(kind: "rate" | "in" | "hours" | "late", diff: number, m: string, before: number): Trend {
  switch (kind) {
    case "rate":
      return { text: `${Math.abs(diff)} pts ${diff > 0 ? "up" : "down"} on ${m}`, good: diff > 0 };
    case "in":
      return { text: `${formatDuration(Math.abs(diff))} ${diff < 0 ? "earlier" : "later"} than ${m}`, good: diff < 0 };
    case "hours":
      return { text: `${diff > 0 ? "+" : "−"}${formatDuration(Math.abs(diff))} a day vs ${m}`, good: diff > 0 };
    case "late":
      return { text: `${Math.abs(diff)} ${diff < 0 ? "fewer" : "more"} than ${m} (${before})`, good: diff < 0 };
  }
}

/** Four numbers that matter, each compared with last month (arrow + words, never colour alone). */
export function InsightTiles({ insights }: { insights: Insights }) {
  const { prevMonth, rate, avgIn, avgWorked, late, streak, bestStreak } = insights;
  const tiles: { icon: LucideIcon; label: string; value: string; trend: Trend | null; hint?: string }[] = [
    { icon: CalendarCheck, label: "Attendance", value: rate.now === null ? "–" : `${rate.now}%`, trend: trend(rate, prevMonth, "rate"), hint: "of working days so far" },
    { icon: LogIn, label: "Avg in-time", value: avgIn.now === null ? "–" : formatClock(avgIn.now), trend: trend(avgIn, prevMonth, "in") },
    { icon: Hourglass, label: "Avg hours / day", value: avgWorked.now === null ? "–" : formatDuration(avgWorked.now), trend: trend(avgWorked, prevMonth, "hours") },
    { icon: ClockAlert, label: "Late arrivals", value: String(late.now ?? 0), trend: trend(late, prevMonth, "late"), hint: "this month" },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {tiles.map((t) => (
        <Tile key={t.label} {...t} />
      ))}
      <div className="col-span-2 flex min-w-0 flex-col rounded-xl bg-surface p-4 shadow-card sm:p-5 lg:col-span-1">
        <div className="flex items-start justify-between gap-2">
          <p className="pt-1.5 text-label font-normal text-ink-2">On-time streak</p>
          <span aria-hidden className="grid size-9 place-items-center rounded-full bg-butter text-on-butter">
            <Flame className="size-4" />
          </span>
        </div>
        <p className="mt-2 text-[32px] leading-10 font-light tracking-[-0.04em] text-ink tabular-nums sm:text-display">
          {streak}
          <span className="ml-1.5 text-m-meta tracking-normal text-ink-2">{streak === 1 ? "working day" : "working days"}</span>
        </p>
        <p className="mt-1 text-caption text-ink-3 tabular-nums">
          {streak && streak >= bestStreak ? "Your best since " : `Best: ${bestStreak} days since `}
          {formatDate(`${prevMonth}-01`).slice(0, 6)}
        </p>
      </div>
    </div>
  );
}

function Tile({ icon: Icon, label, value, trend: t, hint }: { icon: LucideIcon; label: string; value: string; trend: Trend | null; hint?: string }) {
  const time = /^(.+) (AM|PM)$/.exec(value);
  const Arrow = !t || t.good === null ? Minus : t.up ? ArrowUpRight : ArrowDownRight;
  return (
    <div className="flex min-w-0 flex-col rounded-xl bg-surface p-4 shadow-card sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 pt-1.5 text-label font-normal text-ink-2">{label}</p>
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full border border-line bg-glass text-ink-2">
          <Icon className="size-4" />
        </span>
      </div>
      <p className="mt-2 text-[32px] leading-10 font-light tracking-[-0.04em] text-ink tabular-nums sm:text-display">
        {time ? (
          <>
            {time[1]}
            <span className="ml-1 text-m-meta tracking-normal text-ink-2">{time[2]}</span>
          </>
        ) : (
          value
        )}
      </p>
      {t ? (
        <p className={cn("mt-1 flex items-center gap-1 text-caption tabular-nums", t.good === null ? "text-ink-3" : t.good ? "text-success" : "text-danger")}>
          <Arrow aria-hidden className="size-3.5 shrink-0" />
          {t.text}
        </p>
      ) : (
        <p className="mt-1 text-caption text-ink-3">{hint ?? "Nothing to compare yet"}</p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Arrivals */

/** Range of the chart in minutes around the shift start (earlier is higher). */
const EARLY = -45;
const LATE = 60;
const yOf = (offset: number) => ((Math.min(LATE, Math.max(EARLY, offset)) - EARLY) / (LATE - EARLY)) * 100;

/**
 * When you arrive: every punch-in this month as a dot against the shift start line. Green dots
 * were on time, amber ones late; the summary line says the same in words.
 */
export function ArrivalCard({ insights }: { insights: Insights }) {
  const { arrivals, shiftStart, month } = insights;
  const days = monthDates(month).length;
  const onTime = arrivals.filter((a) => !a.late).length;
  const sorted = [...arrivals].map((a) => a.inMinutes).sort((a, b) => a - b);
  const usual = sorted.length ? sorted[Math.floor(sorted.length / 2)]! : null;
  const ticks = [1, 8, 15, 22, 29].filter((d) => d <= days);

  return (
    <section aria-labelledby="arrivals-title" className="rounded-xl bg-surface p-5 shadow-card sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="arrivals-title" className="text-m-section text-ink">
          When you arrive
        </h3>
        <span className="text-caption text-ink-3">{monthLabel(month)}</span>
      </div>
      <p className="mt-1 text-body text-ink-2 tabular-nums">
        {arrivals.length ? (
          <>
            Usually in at <span className="font-medium text-ink">{formatClock(usual!)}</span> · on time {onTime} of {arrivals.length} {arrivals.length === 1 ? "day" : "days"}
          </>
        ) : (
          "No punch-ins yet this month."
        )}
      </p>

      {arrivals.length > 0 && shiftStart !== null && (
        <div className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
          <div aria-hidden className="relative h-40 w-16 text-right text-caption whitespace-nowrap text-ink-3 tabular-nums">
            <span className="absolute right-0 -translate-y-1/2" style={{ top: `${yOf(-30)}%` }}>
              {formatClock(shiftStart - 30).replace(/ (AM|PM)$/, "")}
            </span>
            <span className="absolute right-0 -translate-y-1/2 font-medium text-ink-2" style={{ top: `${yOf(0)}%` }}>
              {formatClock(shiftStart)}
            </span>
            <span className="absolute right-0 -translate-y-1/2" style={{ top: `${yOf(30)}%` }}>
              {formatClock(shiftStart + 30).replace(/ (AM|PM)$/, "")}
            </span>
          </div>
          <div className="relative h-40">
            {/* Late zone below the shift-start line, hatched like late minutes on the day strip */}
            <span aria-hidden className="absolute inset-x-0 bottom-0 rounded-md bg-[repeating-linear-gradient(-45deg,var(--ad-late-tint)_0_4px,transparent_4px_8px)]" style={{ top: `${yOf(0)}%` }} />
            <span aria-hidden className="absolute inset-x-0 border-t border-dashed border-line-strong" style={{ top: `${yOf(0)}%` }} />
            <ul aria-label="Punch-in times" className="absolute inset-0">
              {arrivals.map((a) => (
                <Dot key={a.date} a={a} days={days} />
              ))}
            </ul>
          </div>
          <span />
          <div aria-hidden className="relative mt-2 h-4 text-caption text-ink-3 tabular-nums">
            {ticks.map((d) => (
              <span key={d} className="absolute -translate-x-1/2" style={{ left: `${((d - 1) / (days - 1)) * 100}%` }}>
                {String(d).padStart(2, "0")}
              </span>
            ))}
          </div>
        </div>
      )}
      {arrivals.length > 0 && (
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-2">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-full bg-st-present" /> On time
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-full bg-st-late ring-2 ring-st-late-tint" /> Late
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="w-4 border-t border-dashed border-line-strong" /> Shift start
          </span>
        </p>
      )}
    </section>
  );
}

function Dot({ a, days }: { a: Arrival; days: number }) {
  const words = `${formatDate(a.date)}: in at ${formatClock(a.inMinutes)}${a.late ? ", late" : ", on time"}`;
  return (
    <li
      title={words}
      className={cn("absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2", a.late ? "bg-st-late ring-st-late-tint" : "bg-st-present ring-surface")}
      style={{ left: `${((a.day - 1) / Math.max(1, days - 1)) * 100}%`, top: `${yOf(a.offset)}%` }}
    >
      <span className="sr-only">{words}</span>
    </li>
  );
}

/* ---------------------------------------------------------------- Month mix */

const MIX: { key: MixKey; label: string; status: keyof typeof STATUS_META; bar: string }[] = [
  { key: "present", label: "Present", status: "PRESENT", bar: "bg-st-present" },
  { key: "late", label: "Late", status: "LATE", bar: "bg-st-late" },
  { key: "half", label: "Half day", status: "HALF_DAY", bar: "bg-st-halfday" },
  { key: "leave", label: "Leave", status: "LEAVE", bar: "bg-st-leave" },
  { key: "absent", label: "Absent", status: "ABSENT", bar: "bg-st-absent" },
  { key: "off", label: "Off days", status: "WEEKLY_OFF", bar: "bg-st-weeklyoff" },
];

/** How the month's days went so far: one stacked bar, then each part with its icon, word and count. */
export function MixCard({ insights }: { insights: Insights }) {
  const total = MIX.reduce((n, m) => n + insights.mix[m.key], 0);
  const parts = MIX.filter((m) => insights.mix[m.key]);
  return (
    <section aria-labelledby="mix-title" className="rounded-xl bg-surface p-5 shadow-card sm:p-6">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="mix-title" className="text-m-section text-ink">
          Your month so far
        </h3>
        <span className="text-caption text-ink-3 tabular-nums">
          {total} {total === 1 ? "day" : "days"}
        </span>
      </div>
      {total ? (
        <>
          <div aria-hidden className="mt-4 flex h-3 gap-0.5 overflow-hidden rounded-full">
            {parts.map((m) => (
              <span key={m.key} className={cn("h-full first:rounded-l-full last:rounded-r-full", m.bar)} style={{ flexGrow: insights.mix[m.key] }} />
            ))}
          </div>
          <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
            {parts.map((m) => {
              const Icon = STATUS_META[m.status].icon;
              return (
                <li key={m.key} className="flex items-center gap-2 text-body text-ink-2">
                  <span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-full", STATUS_META[m.status].chip)}>
                    <Icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{m.label}</span>
                  <span className="font-medium text-ink tabular-nums">{insights.mix[m.key]}</span>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="mt-2 text-body text-ink-2">Nothing recorded yet this month.</p>
      )}
    </section>
  );
}
