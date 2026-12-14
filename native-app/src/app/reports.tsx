import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { House, Pencil, Plus, Send, Trash2 } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { BackHeader } from "@/components/back-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Illustration } from "@/components/ui/illustration";
import { Chip } from "@/components/ui/chip";
import { Banner, EmptyState, Field, Loading } from "@/components/ui/misc";
import { PickerField, Segmented } from "@/components/ui/pickers";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { api, ApiError } from "@/lib/api";
import { duration, shortDate } from "@/lib/format";
import { useReports } from "@/lib/queries";
import { statusMeta } from "@/lib/status";
import { radius, useTheme } from "@/lib/theme";
import type {
  AnswerValue,
  MyReports,
  ReportRow,
  Task,
  TaskStatus,
} from "@/lib/types";

const STATUSES: { value: TaskStatus; label: string }[] = [
  { value: "DONE", label: "Done" },
  { value: "IN_PROGRESS", label: "In progress" },
  { value: "BLOCKED", label: "Blocked" },
];
const blankTask = (): Task => ({ title: "", hours: null, status: "DONE" });

/**
 * Daily report for today or a missed day (up to a week back), in the person's report form:
 * tasks with hours, the sections HR switched on, and any custom fields. A reviewed report is final.
 */
export default function ReportsScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<{ date?: string }>();
  const q = useReports();
  const data = q.data;
  const [date, setDate] = useState<string | null>(null);

  if (q.isPending)
    return (
      <Screen dock={false}>
        <BackHeader title="Daily report" />
        <Loading />
      </Screen>
    );
  if (q.error || !data)
    return (
      <Screen dock={false}>
        <BackHeader title="Daily report" />
        <Banner>
          {q.error instanceof ApiError
            ? q.error.message
            : "Couldn't load your reports."}
        </Banner>
      </Screen>
    );

  // A date from a notification may be older than the writable week: it opens read-only if a report exists.
  const linked =
    params.date &&
    (data.dates.includes(params.date) ||
      data.reports.some((r) => r.date === params.date))
      ? params.date
      : null;
  const chosen = date ?? linked ?? data.dates[0] ?? null;
  const existing = data.reports.find((r) => r.date === chosen) ?? null;
  const hint = chosen ? data.hints[chosen] : null;
  const writable = !!chosen && data.dates.includes(chosen);
  // Sent reports outside the writable week: read-only history, so reviewed ones (and comments) stay findable.
  const earlier = data.reports.filter((r) => !data.dates.includes(r.date));

  return (
    <Screen
      dock={false}
      refreshing={q.isRefetching}
      onRefresh={() => q.refetch()}
    >
      <BackHeader title="Daily report" sub={data.form.name} />
      {!chosen ? (
        <Card>
          <EmptyState art="thumbs" title="Nothing to write">
            {"There's no day you can write a report for right now."}
          </EmptyState>
        </Card>
      ) : (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8 }}
          >
            {data.dates.map((d) => {
              const on = d === chosen;
              const sent = data.reports.some((r) => r.date === d);
              return (
                <Pressable
                  key={d}
                  onPress={() => setDate(d)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${shortDate(d)}${sent ? ", sent" : ", not sent"}`}
                  style={{
                    minHeight: 48,
                    paddingHorizontal: 14,
                    borderRadius: radius.pill,
                    justifyContent: "center",
                    backgroundColor: on ? t.brand : t.glass,
                    borderWidth: 1,
                    borderColor: on ? t.brand : t.border,
                  }}
                >
                  <Text
                    variant="meta"
                    style={{ color: on ? t.brandFg : t.ink }}
                  >
                    {d === data.today ? "Today" : shortDate(d)}
                    {sent ? " · sent" : ""}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {hint?.status && (
            <View
              style={{ flexDirection: "row", gap: 8, alignItems: "center" }}
            >
              <Chip
                label={statusMeta(hint.status).label}
                icon={statusMeta(hint.status).icon}
                tone={statusMeta(hint.status).tone}
              />
              {hint.workedMinutes > 0 && (
                <Text variant="caption" tone="ink3">
                  {duration(hint.workedMinutes)} at work
                  {hint.inProgress ? " so far" : ""}
                </Text>
              )}
            </View>
          )}

          {existing?.reviewed && (
            <Banner tone="info">
              {`Reviewed by ${existing.reviewed.by} · ${existing.reviewed.at}${
                existing.reviewed.comment
                  ? `
"${existing.reviewed.comment}"`
                  : ""
              }
A reviewed report can't be changed.`}
            </Banner>
          )}

          {!writable && (
            <Banner tone="info">{`Report for ${shortDate(chosen)}. Reports older than a week can be read but not changed.`}</Banner>
          )}

          <ReportEditor
            key={chosen}
            date={chosen}
            today={data.today}
            form={data.form}
            report={existing}
            readOnly={!writable}
          />
        </>
      )}

      {earlier.length > 0 && (
        <Card style={{ gap: 4 }}>
          <Text variant="strong">Earlier reports</Text>
          {earlier.map((r) => {
            const on = r.date === chosen;
            return (
              <Pressable
                key={r.id}
                onPress={() => setDate(r.date)}
                accessibilityRole="button"
                accessibilityLabel={`Report for ${shortDate(r.date)}, ${r.reviewed ? "reviewed" : "waiting for review"}`}
                style={{
                  minHeight: 52,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  paddingVertical: 8,
                  opacity: on ? 0.6 : 1,
                }}
              >
                <Text style={{ flex: 1 }}>{shortDate(r.date)}</Text>
                <Chip
                  label={r.reviewed ? "Reviewed" : "Awaiting review"}
                  tone={r.reviewed ? "present" : "pending"}
                  dashed={!r.reviewed}
                />
              </Pressable>
            );
          })}
        </Card>
      )}
    </Screen>
  );
}

/** The form for one day, started from that day's report (or blank). Remounted per day. */
function ReportEditor({
  date,
  today,
  form,
  report,
  readOnly = false,
}: {
  date: string;
  today: string;
  form: MyReports["form"];
  report: ReportRow | null;
  readOnly?: boolean;
}) {
  const t = useTheme();
  const queryClient = useQueryClient();
  // Reviewed, or outside the writable week (older history opened from a notification).
  const locked = !!report?.reviewed || readOnly;
  const startTasks = report?.tasks.length ? report.tasks : [blankTask()];
  const [tasks, setTasks] = useState<Task[]>(startTasks);
  const [hoursText, setHoursText] = useState<string[]>(
    startTasks.map((x) => (x.hours == null ? "" : String(x.hours))),
  );
  const [summary, setSummary] = useState(report?.summary ?? "");
  const [plan, setPlan] = useState(report?.tomorrowPlan ?? "");
  const [blockers, setBlockers] = useState(report?.blockers ?? "");
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>(() =>
    Object.fromEntries((report?.answers ?? []).map((a) => [a.id, a.value])),
  );
  // Number fields: the text as typed (so "1." or "1,5" stays editable); converted to a number on send.
  const [numberText, setNumberText] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      form.fields
        .filter((f) => f.type === "number")
        .map((f) => {
          const v = (report?.answers ?? []).find((a) => a.id === f.id)?.value;
          return [f.id, v == null ? "" : String(v)];
        }),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A sent report opens as a read-only "sent" view; Edit report switches to the form.
  const [editing, setEditing] = useState(!report);
  const [justSent, setJustSent] = useState(false);
  const s = form.sections;
  const total = tasks.reduce((sum, x) => sum + (x.hours ?? 0), 0);
  const setTask = (i: number, patch: Partial<Task>) =>
    setTasks((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const submit = async () => {
    setError(null);
    for (let i = 0; i < hoursText.length; i++) {
      const h = hoursText[i]!.trim();
      if (
        h &&
        (Number.isNaN(Number(h)) ||
          Number(h) < 0 ||
          Number(h) > 24 ||
          (Number(h) * 4) % 1 !== 0)
      )
        return setError(
          "Use hours like 1.5 or 2.25 (quarter hours, up to 24).",
        );
    }
    for (const f of form.fields) {
      const raw = f.type === "number" ? (numberText[f.id] ?? "").trim() : "";
      if (raw && Number.isNaN(Number(raw)))
        return setError(`${f.label}: enter a number, like 2 or 1.5.`);
    }
    const value = (id: string, type: string) =>
      type === "number"
        ? (numberText[id] ?? "").trim() === ""
          ? null
          : Number(numberText[id])
        : (answers[id] ?? null);
    const body = {
      date: date,
      tasks: s.tasks
        ? tasks.map((x, i) => ({
            ...x,
            title: x.title.trim(),
            hours: hoursText[i]!.trim() ? Number(hoursText[i]) : null,
          }))
        : [],
      summary,
      tomorrowPlan: plan,
      blockers,
      answers: form.fields.map((f) => ({
        id: f.id,
        value: value(f.id, f.type),
      })),
    };
    setBusy(true);
    try {
      await api<{ ok: true; message: string }>("/reports", { body });
      await queryClient.invalidateQueries({ queryKey: ["reports"] });
      queryClient.invalidateQueries({ queryKey: ["today"] });
      setJustSent(true);
      setEditing(false);
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : "Couldn't send the report. Try again.",
      );
      // e.g. reviewed in the meantime: reload, so the day shows as reviewed (and locked) instead of failing again
      queryClient.invalidateQueries({ queryKey: ["reports"] });
    } finally {
      setBusy(false);
    }
  };

  if (report && !editing)
    return (
      <SentReport
        report={report}
        today={today}
        form={form}
        justSent={justSent}
        onEdit={locked ? null : () => setEditing(true)}
      />
    );

  return (
    <Card style={{ gap: 16 }}>
      {s.tasks && (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text variant="strong" style={{ flex: 1 }}>
              Tasks
            </Text>
            {total > 0 && (
              <Text variant="caption" tone="ink3">
                {total} h in total
              </Text>
            )}
          </View>
          {tasks.map((task, i) => (
            <View
              key={i}
              style={{
                gap: 8,
                padding: 12,
                borderRadius: radius.tile,
                backgroundColor: t.sunken,
              }}
            >
              <Field
                label={`Task ${i + 1}`}
                value={task.title}
                onChangeText={(v) => setTask(i, { title: v })}
                editable={!locked}
                maxLength={1000}
                placeholder="What did you work on?"
              />
              <View
                style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}
              >
                <View style={{ width: 110 }}>
                  <Field
                    label="Hours"
                    value={hoursText[i] ?? ""}
                    onChangeText={(v) =>
                      setHoursText((all) =>
                        all.map((x, j) => (j === i ? v.replace(",", ".") : x)),
                      )
                    }
                    keyboardType="decimal-pad"
                    editable={!locked}
                    placeholder="1.5"
                  />
                </View>
                {!locked && tasks.length > 1 && (
                  <Pressable
                    onPress={() => (
                      setTasks((all) => all.filter((_, j) => j !== i)),
                      setHoursText((all) => all.filter((_, j) => j !== i))
                    )}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove task ${i + 1}`}
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 24,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: t.glass,
                    }}
                  >
                    <Trash2 size={18} color={t.ink2} />
                  </Pressable>
                )}
              </View>
              <Segmented
                value={task.status}
                onChange={(v) => !locked && setTask(i, { status: v })}
                options={STATUSES}
              />
            </View>
          ))}
          {!locked && tasks.length < 30 && (
            <Button
              label="Add task"
              icon={Plus}
              variant="outline"
              size="md"
              onPress={() => (
                setTasks((all) => [...all, blankTask()]),
                setHoursText((all) => [...all, ""])
              )}
            />
          )}
        </View>
      )}
      {s.summary.on && (
        <Field
          label={s.summary.label}
          value={summary}
          onChangeText={setSummary}
          multiline
          maxLength={2000}
          editable={!locked}
        />
      )}
      {s.tomorrowPlan.on && (
        <Field
          label={s.tomorrowPlan.label}
          value={plan}
          onChangeText={setPlan}
          multiline
          maxLength={1000}
          editable={!locked}
        />
      )}
      {s.blockers.on && (
        <Field
          label={s.blockers.label}
          value={blockers}
          onChangeText={setBlockers}
          multiline
          maxLength={1000}
          editable={!locked}
          placeholder="Anything stopping you? Leave empty if not."
        />
      )}
      {form.fields.map((f) => {
        const v = answers[f.id];
        const set = (val: AnswerValue) =>
          setAnswers((a) => ({ ...a, [f.id]: val }));
        const label = `${f.label}${f.required ? "" : " (optional)"}`;
        if (f.type === "yesno")
          return (
            <Segmented
              key={f.id}
              label={label}
              value={v === true ? "yes" : v === false ? "no" : ""}
              onChange={(x) => !locked && set(x === "yes")}
              options={[
                { value: "yes", label: "Yes" },
                { value: "no", label: "No" },
              ]}
            />
          );
        if (f.type === "select")
          return (
            <Segmented
              key={f.id}
              label={label}
              value={typeof v === "string" ? v : ""}
              onChange={(x) => !locked && set(x)}
              options={f.options.map((o) => ({ value: o, label: o }))}
            />
          );
        if (f.type === "date")
          return (
            <PickerField
              key={f.id}
              label={label}
              mode="date"
              value={typeof v === "string" ? v : ""}
              onChange={(x) => !locked && set(x)}
            />
          );
        return (
          <Field
            key={f.id}
            label={label}
            hint={f.hint || undefined}
            value={
              f.type === "number"
                ? (numberText[f.id] ?? "")
                : v == null
                  ? ""
                  : String(v)
            }
            onChangeText={(x) =>
              f.type === "number"
                ? setNumberText((n) => ({ ...n, [f.id]: x.replace(",", ".") }))
                : set(x)
            }
            keyboardType={f.type === "number" ? "decimal-pad" : "default"}
            multiline={f.type === "textarea"}
            editable={!locked}
          />
        );
      })}
      {error && <Banner>{error}</Banner>}
      {!locked && (
        <Button
          label={report ? "Update report" : "Send report"}
          icon={Send}
          onPress={submit}
          loading={busy}
        />
      )}
    </Card>
  );
}

/** The confirmation after sending, and how a sent day opens: what was sent, read-only. */
function SentReport({
  report,
  today,
  form,
  justSent,
  onEdit,
}: {
  report: ReportRow;
  today: string;
  form: MyReports["form"];
  justSent: boolean;
  onEdit: (() => void) | null;
}) {
  const t = useTheme();
  const router = useRouter();
  const isToday = report.date === today;
  const s = form.sections;
  const statusLabel = (v: TaskStatus) =>
    STATUSES.find((x) => x.value === v)?.label ?? v;
  const goHome = () =>
    router.canGoBack() ? router.back() : router.replace("/");
  const answered = report.answers.filter(
    (a) => a.value !== null && a.value !== "",
  );
  const title = justSent
    ? isToday
      ? "Report sent"
      : `Report for ${shortDate(report.date)} sent`
    : isToday
      ? "Today's report is in"
      : `Report for ${shortDate(report.date)}`;
  const sentOn =
    report.submittedDate !== report.date
      ? ` on ${shortDate(report.submittedDate)}`
      : "";

  return (
    <Card style={{ gap: 16 }}>
      <View
        style={{ alignItems: "center", gap: 8, paddingTop: 8 }}
        accessibilityLiveRegion="polite"
      >
        <Illustration name={report.reviewed ? "check" : "thumbs"} size={72} />
        <Text variant="section" style={{ textAlign: "center" }}>
          {title}
        </Text>
        <Text variant="meta" tone="ink2" style={{ textAlign: "center" }}>
          {`Sent at ${report.submittedAt}${sentOn}${report.edited ? " · edited" : ""}`}
          {justSent && isToday ? "\nThanks! See you tomorrow." : ""}
        </Text>
      </View>

      {s.tasks && report.tasks.length > 0 && (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text variant="strong" style={{ flex: 1 }}>
              Tasks
            </Text>
            {report.hours > 0 && (
              <Text variant="caption" tone="ink3">
                {report.hours} h in total
              </Text>
            )}
          </View>
          {report.tasks.map((task, i) => (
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
              <Text variant="caption" tone="ink3">
                {[
                  task.hours != null ? `${task.hours} h` : null,
                  statusLabel(task.status),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </View>
          ))}
        </View>
      )}
      {s.summary.on && !!report.summary && (
        <SentText label={s.summary.label} value={report.summary} />
      )}
      {s.tomorrowPlan.on && !!report.tomorrowPlan && (
        <SentText label={s.tomorrowPlan.label} value={report.tomorrowPlan} />
      )}
      {s.blockers.on && !!report.blockers && (
        <SentText label={s.blockers.label} value={report.blockers} />
      )}
      {answered.map((a) => (
        <SentText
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

      <View style={{ gap: 8 }}>
        <Button label="Back to Today" icon={House} onPress={goHome} />
        {onEdit && (
          <Button
            label="Edit report"
            icon={Pencil}
            variant="outline"
            onPress={onEdit}
          />
        )}
      </View>
    </Card>
  );
}

function SentText({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 4 }}>
      <Text variant="caption" tone="ink3">
        {label}
      </Text>
      <Text tone="ink2">{value}</Text>
    </View>
  );
}
