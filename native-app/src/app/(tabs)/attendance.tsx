import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { Card, Tile } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Banner, Heading, Loading } from "@/components/ui/misc";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { ApiError } from "@/lib/api";
import {
  addMonths,
  duration,
  istYmd,
  longDate,
  monthLabel,
  weekday,
} from "@/lib/format";
import { useMonth } from "@/lib/queries";
import { statusMeta } from "@/lib/status";
import { radius, useTheme } from "@/lib/theme";
import type { CalendarDay } from "@/lib/types";

const WEEK = ["M", "T", "W", "T", "F", "S", "S"];

/**
 * My attendance (DESIGN.md §4.3, employee self-view): a 7-column month with a status dot under
 * each date (44px cells), today ringed; tapping a day shows its status word, times and hours.
 */
export default function AttendanceScreen() {
  const t = useTheme();
  const current = istYmd().slice(0, 7);
  const [month, setMonth] = useState(current);
  const [picked, setPicked] = useState<string | null>(null);
  const q = useMonth(month);
  const days = useMemo(() => q.data?.days ?? [], [q.data]);

  // The server works the counters out (the same as the website); this fallback is for an older server.
  const totals = q.data?.totals;
  const counts = useMemo(() => {
    if (totals) return totals;
    const c = { present: 0, late: 0, leave: 0, absent: 0, worked: 0 };
    for (const d of days) {
      if (d.isFuture || !d.status) continue;
      if (
        [
          "PRESENT",
          "LATE",
          "HALF_DAY",
          "WFH",
          "ON_DUTY",
          "PERMISSION",
          "MISSING_PUNCH_OUT",
        ].includes(d.status)
      )
        c.present++;
      if (d.lateMinutes > 0) c.late++;
      if (d.status === "LEAVE") c.leave++;
      if (d.status === "ABSENT") c.absent++;
      if (d.outTime) c.worked += d.workedMinutes;
    }
    return c;
  }, [days, totals]);

  const lead = days.length ? (weekday(days[0]!.date) + 6) % 7 : 0;
  const cells: (CalendarDay | null)[] = [...Array(lead).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  const selected =
    days.find(
      (d) => d.date === (picked ?? (month === current ? istYmd() : null)),
    ) ?? null;

  const step = (n: number) => {
    setPicked(null);
    setMonth(addMonths(month, n));
  };
  const stepper = (dir: -1 | 1) => {
    const disabled = dir === 1 && month >= current;
    const Icon = dir === -1 ? ChevronLeft : ChevronRight;
    return (
      <Pressable
        onPress={disabled ? undefined : () => step(dir)}
        accessibilityRole="button"
        accessibilityLabel={dir === -1 ? "Previous month" : "Next month"}
        accessibilityState={{ disabled }}
        style={{
          width: 44,
          height: 44,
          borderRadius: radius.pill,
          backgroundColor: disabled ? t.sunken : t.glass,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: t.border,
        }}
      >
        <Icon size={20} color={disabled ? t.inkDisabled : t.ink} />
      </Pressable>
    );
  };

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <Heading title="My attendance" />
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {stepper(-1)}
          <Text
            variant="section"
            style={{ flex: 1, textAlign: "center" }}
            accessibilityLiveRegion="polite"
          >
            {monthLabel(month)}
          </Text>
          {stepper(1)}
        </View>
        {q.isPending ? (
          <Loading height={300} />
        ) : q.error ? (
          <Banner>
            {q.error instanceof ApiError
              ? q.error.message
              : "Couldn't load this month."}
          </Banner>
        ) : (
          <View>
            <View style={{ flexDirection: "row" }}>
              {WEEK.map((w, i) => (
                <Text
                  key={i}
                  variant="caption"
                  tone="ink3"
                  style={{ flex: 1, textAlign: "center" }}
                  importantForAccessibility="no"
                >
                  {w}
                </Text>
              ))}
            </View>
            {Array.from({ length: cells.length / 7 }, (_, r) => (
              <View key={r} style={{ flexDirection: "row" }}>
                {cells.slice(r * 7, r * 7 + 7).map((d, i) => {
                  if (!d)
                    return <View key={i} style={{ flex: 1, height: 52 }} />;
                  const meta = d.status ? statusMeta(d.status) : null;
                  const tone = meta?.tone ? t.st[meta.tone] : null;
                  const isSel = selected?.date === d.date;
                  return (
                    <Pressable
                      key={d.date}
                      onPress={() => setPicked(d.date)}
                      accessibilityRole="button"
                      accessibilityLabel={`${longDate(d.date)}, ${meta ? meta.label : d.isFuture ? "upcoming" : "no record"}`}
                      accessibilityState={{ selected: isSel }}
                      style={{
                        flex: 1,
                        height: 52,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <View
                        style={{
                          width: 40,
                          height: 44,
                          borderRadius: 14,
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 3,
                          backgroundColor: isSel
                            ? t.brandSubtle
                            : "transparent",
                          borderWidth: d.isToday ? 2 : 0,
                          borderColor: t.brand,
                        }}
                      >
                        <Text variant="meta" tone={d.isFuture ? "ink3" : "ink"}>
                          {Number(d.date.slice(8, 10))}
                        </Text>
                        <View
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: tone?.solid ?? "transparent",
                          }}
                        />
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        )}
      </Card>

      {selected && <DayCard day={selected} />}

      {!q.isPending && !q.error && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {[
            { k: "Days present", v: String(counts.present) },
            { k: "Late", v: String(counts.late) },
            { k: "On leave", v: String(counts.leave) },
            { k: "Hours worked", v: duration(counts.worked) },
          ].map((s) => (
            <Tile key={s.k} style={{ flexBasis: "47%", flexGrow: 1 }}>
              <Text variant="caption" tone="ink3">
                {s.k}
              </Text>
              <Text variant="display">{s.v}</Text>
            </Tile>
          ))}
        </View>
      )}
    </Screen>
  );
}

function DayCard({ day }: { day: CalendarDay }) {
  const meta = day.status ? statusMeta(day.status) : null;
  return (
    <Card accessibilityLabel={undefined}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text variant="strong" style={{ flex: 1 }}>
          {longDate(day.date)}
        </Text>
        {meta ? (
          <Chip label={meta.label} icon={meta.icon} tone={meta.tone} />
        ) : (
          <Chip label={day.isFuture ? "Upcoming" : "No record"} />
        )}
      </View>
      {day.holiday ? (
        <Text variant="meta" tone="ink2">
          {day.holiday}
        </Text>
      ) : null}
      {day.inTime || day.outTime ? (
        <View style={{ flexDirection: "row", gap: 8 }}>
          {[
            { k: "In", v: day.inTime ?? "—" },
            { k: "Out", v: day.outTime ?? "—" },
            {
              k: "Worked",
              v: day.workedMinutes ? duration(day.workedMinutes) : "—",
            },
          ].map((f) => (
            <Tile key={f.k} style={{ flex: 1, paddingVertical: 10 }}>
              <Text variant="caption" tone="ink3">
                {f.k}
              </Text>
              <Text variant="strong">{f.v}</Text>
            </Tile>
          ))}
        </View>
      ) : null}
      {day.lateMinutes > 0 && (
        <Text variant="caption" tone="ink2">
          {duration(day.lateMinutes)} after the late mark
        </Text>
      )}
    </Card>
  );
}
