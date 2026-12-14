import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import {
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Hourglass,
  TriangleAlert,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { BackHeader } from "@/components/back-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Banner, EmptyState, Field, Loading } from "@/components/ui/misc";
import { PickerField, Segmented } from "@/components/ui/pickers";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { api, ApiError } from "@/lib/api";
import { addDays, duration, longDate, shortDate } from "@/lib/format";
import { useRefreshOnFocus, useTeamReports } from "@/lib/queries";
import { radius, useTheme } from "@/lib/theme";
import type { TeamReportRow, TeamReports } from "@/lib/types";

const YMD = /^\d{4}-\d{2}-\d{2}$/;
type Filter = "waiting" | "all" | "missing";
const TASK_LABEL = {
  DONE: "Done",
  IN_PROGRESS: "In progress",
  BLOCKED: "Blocked",
} as const;

/**
 * Review the team's daily reports, one day at a time (same data and rules as the website's Team view).
 * Reports still waiting on OTHER days are flagged at the top, so nothing waiting is hidden behind the
 * day picker. Only people in the reviewer's reach are shown; your own report can't be reviewed
 * unless you're a Super Admin.
 */
export default function ReviewScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<{ date?: string }>();
  const [date, setDate] = useState(
    params.date && YMD.test(params.date) ? params.date : "",
  );
  const q = useTeamReports(date);
  useRefreshOnFocus(["team-reports", date]);
  const data = q.data;
  const [filter, setFilter] = useState<Filter | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  const go = (d: string) => {
    setDate(d === data?.today ? "" : d);
    setOpen(null);
    setFilter(null);
  };

  if (q.isPending)
    return (
      <Screen dock={false}>
        <BackHeader title="Review reports" />
        <Loading />
      </Screen>
    );
  if (q.error || !data)
    return (
      <Screen dock={false}>
        <BackHeader title="Review reports" />
        <Banner>
          {q.error instanceof ApiError
            ? q.error.message
            : "Couldn't load the team's reports."}
        </Banner>
      </Screen>
    );

  const day = data.day;
  const waiting = day.rows.filter((r) => !r.reviewed);
  // Waiting first when there's something to review; otherwise everything sent.
  const shown: Filter = filter ?? (waiting.length ? "waiting" : "all");
  const rows = shown === "waiting" ? waiting : day.rows;
  const isToday = day.date === data.today;

  return (
    <Screen
      dock={false}
      refreshing={q.isRefetching}
      onRefresh={() => q.refetch()}
    >
      <BackHeader
        title="Review reports"
        sub={`${longDate(day.date)} · ${day.stats.awaitingReview} waiting`}
      />

      {data.otherPending && (
        <Pressable
          onPress={() => go(data.otherPending!.earliest)}
          accessibilityRole="button"
          accessibilityLabel={`${data.otherPending.count} reports from other days are waiting for review. Review from ${shortDate(data.otherPending.earliest)}`}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            padding: 14,
            borderRadius: radius.tile,
            borderWidth: 1,
            borderStyle: "dashed",
            borderColor: t.st.pending.solid,
            backgroundColor: t.st.pending.tint,
          }}
        >
          <Hourglass size={20} color={t.st.pending.fg} />
          <View style={{ flex: 1 }}>
            <Text variant="strong" style={{ color: t.st.pending.fg }}>
              {data.otherPending.count}{" "}
              {data.otherPending.count === 1 ? "report" : "reports"} from other
              days {data.otherPending.count === 1 ? "is" : "are"} waiting
            </Text>
            <Text variant="caption" style={{ color: t.st.pending.fg }}>
              Review from {shortDate(data.otherPending.earliest)} →
            </Text>
          </View>
        </Pressable>
      )}

      <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}>
        <Pressable
          onPress={() => go(addDays(day.date, -1))}
          accessibilityRole="button"
          accessibilityLabel="Previous day"
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: t.glass,
            borderWidth: 1,
            borderColor: t.border,
          }}
        >
          <ChevronLeft size={20} color={t.ink} />
        </Pressable>
        <PickerField
          label="Day"
          mode="date"
          value={day.date}
          onChange={go}
          max={data.today}
        />
        <Pressable
          onPress={() => !isToday && go(addDays(day.date, 1))}
          disabled={isToday}
          accessibilityRole="button"
          accessibilityLabel="Next day"
          accessibilityState={{ disabled: isToday }}
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: t.glass,
            borderWidth: 1,
            borderColor: t.border,
            opacity: isToday ? 0.4 : 1,
          }}
        >
          <ChevronRight size={20} color={t.ink} />
        </Pressable>
      </View>
      {!isToday && (
        <Button
          label="Back to today"
          variant="ghost"
          size="md"
          onPress={() => go(data.today)}
        />
      )}

      <Segmented
        value={shown}
        onChange={(v) => (setFilter(v), setOpen(null))}
        options={[
          { value: "waiting", label: `Waiting ${waiting.length}` },
          { value: "all", label: `All ${day.rows.length}` },
          { value: "missing", label: `Not sent ${day.missing.length}` },
        ]}
      />

      {shown === "missing" ? (
        day.missing.length === 0 ? (
          <Card>
            <EmptyState art="thumbs" title="Everyone sent theirs">
              {"Nobody expected to report is missing for this day."}
            </EmptyState>
          </Card>
        ) : (
          <Card style={{ gap: 0, paddingVertical: 8 }}>
            {day.missing.map((m) => (
              <View
                key={m.id}
                style={{
                  minHeight: 52,
                  justifyContent: "center",
                  paddingVertical: 8,
                  borderBottomWidth: 1,
                  borderBottomColor: t.border,
                }}
              >
                <Text variant="strong">{m.name}</Text>
                <Text variant="caption" tone="ink3">
                  {[
                    m.code,
                    m.department,
                    m.note,
                    m.hasLogin ? null : "No sign-in",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
            ))}
          </Card>
        )
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            art={shown === "waiting" ? "thumbs" : "mailbox"}
            title={
              shown === "waiting"
                ? "Nothing waiting for this day"
                : "No reports sent this day"
            }
          >
            {shown === "waiting"
              ? "Every report sent for this day has been reviewed."
              : "Reports your team sends for this day show up here."}
          </EmptyState>
        </Card>
      ) : (
        rows.map((r) => (
          <ReportCard
            key={r.id}
            r={r}
            data={data}
            open={open === r.id}
            onToggle={() => setOpen((o) => (o === r.id ? null : r.id))}
          />
        ))
      )}
    </Screen>
  );
}

function ReportCard({
  r,
  data,
  open,
  onToggle,
}: {
  r: TeamReportRow;
  data: TeamReports;
  open: boolean;
  onToggle: () => void;
}) {
  const t = useTheme();
  const queryClient = useQueryClient();
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const own = r.employee.id === data.currentEmployeeId && !data.isSuperAdmin;
  const answered = r.answers.filter((a) => a.value !== null && a.value !== "");

  const review = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api<{ ok: true; message: string }>("/reports/team", {
        body: { id: r.id, comment: comment.trim() },
      });
      // This day's list, the other-days banner, and anywhere a count is shown.
      await queryClient.invalidateQueries({ queryKey: ["team-reports"] });
      queryClient.invalidateQueries({ queryKey: ["today"] });
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : "Couldn't save the review. Try again.",
      );
      // e.g. "already reviewed": reload so the card shows who did.
      queryClient.invalidateQueries({ queryKey: ["team-reports"] });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ gap: 12 }}>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${r.employee.name}, ${r.reviewed ? "reviewed" : "awaiting review"}. ${open ? "Hide" : "Show"} report`}
        style={{ gap: 6 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text variant="strong">{r.employee.name}</Text>
            <Text variant="caption" tone="ink3">
              {[
                r.employee.code,
                r.employee.department,
                `sent ${r.submittedAt}${r.edited ? " · edited" : ""}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
          {open ? (
            <ChevronUp size={20} color={t.ink3} />
          ) : (
            <ChevronDown size={20} color={t.ink3} />
          )}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Chip
            label={r.reviewed ? "Reviewed" : "Awaiting review"}
            icon={r.reviewed ? CheckCheck : Hourglass}
            tone={r.reviewed ? "present" : "pending"}
            dashed={!r.reviewed}
          />
          {r.blocked && (
            <Chip label="Blocked" icon={TriangleAlert} tone="absent" />
          )}
          <Chip
            label={`${r.tasks.length} ${r.tasks.length === 1 ? "task" : "tasks"} · ${r.hours} h${r.workedMinutes ? ` · ${duration(r.workedMinutes)} at work` : ""}`}
          />
        </View>
      </Pressable>

      {open && (
        <View style={{ gap: 12 }}>
          {r.tasks.map((task, i) => (
            <View
              key={i}
              style={{
                flexDirection: "row",
                gap: 12,
                padding: 12,
                borderRadius: radius.tile,
                backgroundColor: t.sunken,
              }}
            >
              <Text style={{ flex: 1 }}>{task.title || "Untitled task"}</Text>
              <Text
                variant="caption"
                tone={task.status === "BLOCKED" ? "danger" : "ink3"}
              >
                {[
                  task.hours != null ? `${task.hours} h` : null,
                  TASK_LABEL[task.status] ?? task.status,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </View>
          ))}
          {!!r.summary && <Section label="Summary" value={r.summary} />}
          {!!r.tomorrowPlan && (
            <Section label="Plan for tomorrow" value={r.tomorrowPlan} />
          )}
          {!!r.blockers && <Section label="Blockers" value={r.blockers} />}
          {answered.map((a) => (
            <Section
              key={a.id}
              label={a.label}
              value={
                a.value === true
                  ? "Yes"
                  : a.value === false
                    ? "No"
                    : String(a.value)
              }
            />
          ))}

          {r.reviewed ? (
            <Banner tone="info">{`Reviewed by ${r.reviewed.by} · ${r.reviewed.at}${r.reviewed.comment ? `\n"${r.reviewed.comment}"` : ""}`}</Banner>
          ) : own ? (
            <Banner tone="info">
              {"This is your own report. Someone else reviews it."}
            </Banner>
          ) : (
            <>
              <Field
                label="Comment (optional)"
                value={comment}
                onChangeText={setComment}
                multiline
                maxLength={500}
                placeholder="Say thanks, or ask about something"
              />
              {error && <Banner>{error}</Banner>}
              <Button
                label="Mark reviewed"
                icon={CheckCheck}
                variant="mint"
                onPress={review}
                loading={busy}
              />
            </>
          )}
        </View>
      )}
    </Card>
  );
}

function Section({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 4 }}>
      <Text variant="caption" tone="ink3">
        {label}
      </Text>
      <Text tone="ink2">{value}</Text>
    </View>
  );
}
