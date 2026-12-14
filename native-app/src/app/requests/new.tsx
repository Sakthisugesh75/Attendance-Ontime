import { useQueryClient } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Paperclip, Send, X } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { BackHeader } from "@/components/back-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Banner, Field, Loading } from "@/components/ui/misc";
import { PickerField, Segmented } from "@/components/ui/pickers";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { api, ApiError } from "@/lib/api";
import { addDays, dateLabel, istYmd } from "@/lib/format";
import { useMyRequests } from "@/lib/queries";
import { REQUEST_TYPE_META } from "@/lib/status";
import { radius, useTheme } from "@/lib/theme";
import type { RequestType } from "@/lib/types";

const TYPES: RequestType[] = [
  "LEAVE",
  "WFH",
  "PERMISSION",
  "ON_DUTY",
  "REGULARIZATION",
];
const MAX_FILE = 5 * 1024 * 1024;

/**
 * New request: leave, work from home, permission, on duty or a punch fix. The same JSON the
 * website sends; the server checks balances, monthly limits, overlaps and who approves.
 */
export default function NewRequest() {
  const router = useRouter();
  const t = useTheme();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ type?: string; date?: string }>();
  const q = useMyRequests();
  const opts = q.data?.options;
  const today = opts?.today ?? istYmd();
  const startDate =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
      ? params.date
      : today;

  const [type, setType] = useState<RequestType>(
    TYPES.includes(params.type as RequestType)
      ? (params.type as RequestType)
      : "LEAVE",
  );
  const [leaveTypeId, setLeaveTypeId] = useState<number | null>(null);
  const [fromDate, setFrom] = useState(startDate);
  const [toDate, setTo] = useState(startDate);
  const [halfDay, setHalf] = useState<"NONE" | "FIRST" | "SECOND">("NONE");
  const [startTime, setStart] = useState("");
  const [endTime, setEnd] = useState("");
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<DocumentPicker.DocumentPickerAsset | null>(
    null,
  );
  const [error, setError] = useState<{
    field?: string;
    message: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const year = fromDate.slice(0, 4);
  const balances = useMemo(() => opts?.balances[year] ?? [], [opts, year]);
  const multi = type === "LEAVE" || type === "WFH" || type === "ON_DUTY";
  const single = fromDate === (multi ? toDate : fromDate);
  // The time fields only exist for these; hidden ones are never sent (a leftover time would block sending).
  const timesShown =
    type === "PERMISSION" ||
    type === "REGULARIZATION" ||
    (type === "ON_DUTY" && single);
  const punches =
    type === "REGULARIZATION" ? opts?.punches[fromDate] : undefined;
  const min = opts
    ? type === "REGULARIZATION"
      ? addDays(today, -31)
      : opts.joiningDate
    : undefined;
  const max =
    type === "REGULARIZATION" ? today : (opts?.exitDate ?? addDays(today, 365));
  const off = opts?.offDates[fromDate];

  const pickFile = async () => {
    const r = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "image/jpeg", "image/png"],
      copyToCacheDirectory: true,
    });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    if ((a.size ?? 0) > MAX_FILE)
      return Alert.alert(
        "File too large",
        "Attach a PDF, JPG or PNG of 5 MB or less.",
      );
    setFile(a);
  };

  const submit = async () => {
    setError(null);
    if (type === "LEAVE" && !leaveTypeId)
      return setError({ field: "leaveTypeId", message: "Pick a leave type." });
    if (reason.trim().length < 3)
      return setError({
        field: "reason",
        message: "Add a short reason (at least 3 characters).",
      });
    setBusy(true);
    const payload = {
      type,
      leaveTypeId: type === "LEAVE" ? leaveTypeId : null,
      fromDate,
      toDate: multi ? toDate : "",
      halfDay: type === "LEAVE" && single ? halfDay : "NONE",
      startTime: timesShown ? startTime : "",
      endTime: timesShown ? endTime : "",
      reason: reason.trim(),
    };
    const form = new FormData();
    const payloadText = JSON.stringify(payload);
    form.append("payload", payloadText);
    if (file && type === "LEAVE")
      form.append("attachment", {
        uri: file.uri,
        name: file.name,
        type: file.mimeType ?? "application/octet-stream",
      } as unknown as Blob);
    try {
      const r = await api<{
        ok: true;
        id: number;
        message: string;
        warning?: string;
      }>("/requests", { body: form, payload: payloadText });
      await queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["today"] });
      queryClient.invalidateQueries({ queryKey: ["approvals"] });
      Alert.alert(
        r.message,
        r.warning ?? "You'll get a notification when it's decided.",
      );
      router.replace(`/requests/${r.id}`);
    } catch (e) {
      setError({
        message:
          e instanceof ApiError
            ? e.message
            : "Couldn't send the request. Try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const errorFor = (f: string) => (error?.field === f ? error.message : null);

  return (
    <Screen dock={false}>
      <BackHeader title="New request" />
      {q.isPending ? (
        <Loading />
      ) : !opts ? (
        <Banner>
          {q.error instanceof ApiError
            ? q.error.message
            : "Requests aren't available for your account."}
        </Banner>
      ) : (
        <Card style={{ gap: 18 }}>
          <Segmented
            label="What do you need?"
            value={type}
            onChange={(v) => (setType(v), setError(null))}
            options={TYPES.map((v) => ({
              value: v,
              label: REQUEST_TYPE_META[v].label,
            }))}
          />

          {type === "LEAVE" && (
            <View style={{ gap: 6 }}>
              <Text variant="meta" tone="ink2">
                Leave type
              </Text>
              <View style={{ gap: 8 }}>
                {balances.map((b) => {
                  const on = leaveTypeId === b.leaveTypeId;
                  return (
                    <Pressable
                      key={b.leaveTypeId}
                      onPress={() => setLeaveTypeId(b.leaveTypeId)}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      style={{
                        minHeight: 52,
                        borderRadius: radius.tile,
                        paddingHorizontal: 16,
                        paddingVertical: 10,
                        flexDirection: "row",
                        alignItems: "center",
                        backgroundColor: on ? t.brandSubtle : t.glass,
                        borderWidth: on ? 2 : 1,
                        borderColor: on ? t.brand : t.border,
                      }}
                    >
                      <Text variant="strong" style={{ flex: 1 }}>
                        {b.name}
                      </Text>
                      <Text variant="meta" tone="ink2">
                        {b.isPaid ? `${b.available} left` : "Unpaid"}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {errorFor("leaveTypeId") && (
                <Text variant="caption" tone="danger">
                  {errorFor("leaveTypeId")}
                </Text>
              )}
            </View>
          )}

          <View style={{ flexDirection: "row", gap: 12 }}>
            <PickerField
              label={multi ? "From" : "Date"}
              mode="date"
              value={fromDate}
              min={min}
              max={max}
              onChange={(v) => {
                setFrom(v);
                if (toDate < v) setTo(v);
              }}
              error={errorFor("fromDate")}
            />
            {multi && (
              <PickerField
                label="To"
                mode="date"
                value={toDate}
                min={fromDate}
                max={max}
                onChange={setTo}
                error={errorFor("toDate")}
              />
            )}
          </View>
          {off ? (
            <Text variant="caption" tone="ink3">
              {dateLabel(fromDate)} is{" "}
              {off === "Weekly off" ? "a weekly off" : off}.
            </Text>
          ) : null}

          {type === "LEAVE" && single && (
            <Segmented
              label="How long"
              value={halfDay}
              onChange={setHalf}
              options={[
                { value: "NONE", label: "Full day" },
                { value: "FIRST", label: "First half" },
                { value: "SECOND", label: "Second half" },
              ]}
            />
          )}

          {timesShown && (
            <View style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", gap: 12 }}>
                <PickerField
                  label={type === "REGULARIZATION" ? "Punch in" : "From"}
                  mode="time"
                  value={startTime}
                  onChange={setStart}
                  onClear={() => setStart("")}
                  error={errorFor("startTime")}
                  placeholder={type === "ON_DUTY" ? "Optional" : undefined}
                />
                <PickerField
                  label={type === "REGULARIZATION" ? "Punch out" : "To"}
                  mode="time"
                  value={endTime}
                  onChange={setEnd}
                  onClear={() => setEnd("")}
                  error={errorFor("endTime")}
                  placeholder={type === "ON_DUTY" ? "Optional" : undefined}
                />
              </View>
              {type === "REGULARIZATION" && (
                <Text variant="caption" tone="ink3">
                  Recorded: in {punches?.in ?? "—"}, out {punches?.out ?? "—"}.
                  Fill in only what needs fixing.
                </Text>
              )}
              {type === "PERMISSION" && (
                <Text variant="caption" tone="ink3">
                  Up to {opts.caps.permissionMaxMinutes} minutes,{" "}
                  {opts.caps.permissionPerMonth} times a month.
                </Text>
              )}
            </View>
          )}

          <Field
            label="Reason"
            value={reason}
            onChangeText={setReason}
            multiline
            maxLength={1000}
            error={errorFor("reason")}
            placeholder="A line for your approver"
          />

          {type === "LEAVE" && (
            <View style={{ gap: 6 }}>
              {file ? (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    minHeight: 44,
                    paddingHorizontal: 14,
                    borderRadius: radius.pill,
                    backgroundColor: t.glass,
                    borderWidth: 1,
                    borderColor: t.border,
                  }}
                >
                  <Paperclip size={16} color={t.ink2} />
                  <Text variant="meta" style={{ flex: 1 }} numberOfLines={1}>
                    {file.name}
                  </Text>
                  <Pressable
                    onPress={() => setFile(null)}
                    accessibilityRole="button"
                    accessibilityLabel="Remove attachment"
                    hitSlop={12}
                  >
                    <X size={18} color={t.ink2} />
                  </Pressable>
                </View>
              ) : (
                <Button
                  label="Attach a document (optional)"
                  icon={Paperclip}
                  variant="outline"
                  size="md"
                  onPress={pickFile}
                />
              )}
              <Text variant="caption" tone="ink3">
                A medical certificate or similar: PDF, JPG or PNG, up to 5 MB.
              </Text>
            </View>
          )}

          {error && !error.field && <Banner>{error.message}</Banner>}
          <Button
            label="Send request"
            icon={Send}
            onPress={submit}
            loading={busy}
          />
        </Card>
      )}
    </Screen>
  );
}
