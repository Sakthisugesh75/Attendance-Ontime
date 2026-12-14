import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { Ban, Check, X } from "lucide-react-native";
import { useState } from "react";
import { Alert, View } from "react-native";
import { BackHeader } from "@/components/back-header";
import { requestTitle, requestWhen } from "@/components/request-row";
import { Button } from "@/components/ui/button";
import { Card, Tile } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Banner, Field, Loading } from "@/components/ui/misc";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { api, ApiError } from "@/lib/api";
import { shortDate } from "@/lib/format";
import { useMe, useRequest } from "@/lib/queries";
import { requestStatusMeta, statusMeta } from "@/lib/status";

/**
 * One request: what, when, why, who decided (who and when, always), the days it covers.
 * The person can withdraw a pending request or ask to cancel an approved one (with a reason);
 * an approver who reaches them can approve or reject here (a reason is needed to reject).
 */
export default function RequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const me = useMe();
  const queryClient = useQueryClient();
  const q = useRequest(Number(id));
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ["request", Number(id)] });
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["approvals"] });
    queryClient.invalidateQueries({ queryKey: ["today"] });
    // A decision or cancellation can change the month view and sends notifications.
    queryClient.invalidateQueries({ queryKey: ["attendance"] });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  };

  const run = async (key: string, fn: () => Promise<{ message: string }>) => {
    setBusy(key);
    setError(null);
    try {
      const r = await fn();
      await refreshAll();
      setComment("");
      Alert.alert(r.message);
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : "That didn't work. Try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  if (q.isPending)
    return (
      <Screen dock={false}>
        <BackHeader title="Request" />
        <Loading />
      </Screen>
    );
  if (q.error || !q.data)
    return (
      <Screen dock={false}>
        <BackHeader title="Request" />
        <Banner>
          {q.error instanceof ApiError
            ? q.error.message
            : "Couldn't load this request."}
        </Banner>
      </Screen>
    );

  const { request: r, days, balance, overlaps, cancellationReason } = q.data;
  const s = requestStatusMeta(r.status);
  const mine = r.employee.userId === me.data?.user.id;
  const canDecide =
    !!me.data?.canApprove &&
    !mine &&
    (r.status === "PENDING" || r.status === "CANCEL_REQUESTED") &&
    !(
      r.nextStep === "ADMIN" &&
      me.data.scope !== "ALL" &&
      !me.data.permissions.includes("*")
    );
  const decide = (decision: "APPROVE" | "REJECT") => {
    if (decision === "REJECT" && comment.trim().length < 3)
      return setError("Add a reason for the person (at least 3 characters).");
    run(decision, () =>
      api("/approvals", {
        body: { ids: r.id ? [r.id] : [], decision, comment: comment.trim() },
      }),
    );
  };
  const askCancel = () => {
    if (r.status === "PENDING") {
      Alert.alert(
        "Withdraw this request?",
        "It will be cancelled and your approver won't need to decide.",
        [
          { text: "Keep it", style: "cancel" },
          {
            text: "Withdraw",
            style: "destructive",
            onPress: () =>
              run("cancel", () =>
                api(`/requests/${r.id}/cancel`, { body: {} }),
              ),
          },
        ],
      );
    } else if (comment.trim().length < 3) {
      setError("Say why you want to cancel it (at least 3 characters).");
    } else {
      run("cancel", () =>
        api(`/requests/${r.id}/cancel`, { body: { reason: comment.trim() } }),
      );
    }
  };

  return (
    <Screen dock={false}>
      <BackHeader
        title={requestTitle(r)}
        sub={mine ? undefined : `${r.employee.name} · ${r.employee.code}`}
      />
      <Card>
        <Chip label={s.label} icon={s.icon} tone={s.tone} dashed={s.dashed} />
        <Text variant="section">{requestWhen(r)}</Text>
        {balance && (
          <Text variant="meta" tone="ink2">
            {balance.name}: {balance.available} → {balance.after} days left in{" "}
            {balance.year}
          </Text>
        )}
        <Tile>
          <Text variant="caption" tone="ink3">
            Reason
          </Text>
          <Text variant="body" tone="ink2">
            {r.reason}
          </Text>
        </Tile>
        {r.firstApproverName && (
          <Text variant="meta" tone="ink2">
            First step approved by {r.firstApproverName}
            {r.firstComment ? `: "${r.firstComment}"` : ""}
          </Text>
        )}
        {r.approverName && r.decidedAt && (
          <Text variant="meta" tone="ink2">
            {s.label} by {r.approverName} · {r.decidedAt}
            {r.decisionComment ? `\n"${r.decisionComment}"` : ""}
          </Text>
        )}
        {r.status === "PENDING" && !r.approverName && (
          <Text variant="meta" tone="ink3">
            {r.nextStep === "LEAD"
              ? "Waiting for the team lead"
              : r.nextStep === "ADMIN"
                ? "Waiting for HR"
                : "Waiting for an approver"}
          </Text>
        )}
        {cancellationReason && (
          <Text variant="meta" tone="ink2">
            {`Cancellation asked: "${cancellationReason}"`}
          </Text>
        )}
        {r.enteredByName && (
          <Text variant="caption" tone="ink3">
            Entered by {r.enteredByName}
          </Text>
        )}
        {overlaps.length > 0 && (
          <Banner tone="info">
            Overlaps with: {overlaps.map((o) => o.label).join(", ")}
          </Banner>
        )}
      </Card>

      {days.length > 0 && (
        <Card style={{ gap: 8 }}>
          <Text variant="strong">Days</Text>
          {days.map((d) => {
            const m = d.status ? statusMeta(d.status) : null;
            return (
              <View
                key={d.date}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  minHeight: 36,
                }}
              >
                <Text variant="meta" style={{ width: 96 }}>
                  {shortDate(d.date)}
                </Text>
                <View style={{ flex: 1 }}>
                  {m ? (
                    <Chip label={m.label} icon={m.icon} tone={m.tone} />
                  ) : (
                    <Text variant="caption" tone="ink3">
                      {d.holiday ?? (d.weeklyOff ? "Weekly off" : "—")}
                    </Text>
                  )}
                </View>
                {d.in || d.out ? (
                  <Text variant="caption" tone="ink3">
                    {d.in ?? "—"} – {d.out ?? "—"}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </Card>
      )}

      {mine &&
        !canDecide &&
        r.type === "REGULARIZATION" &&
        r.status === "APPROVED" && (
          <Banner tone="info">
            {
              "This punch fix has already corrected the day, so it can't be cancelled. Ask HR if the day needs changing again."
            }
          </Banner>
        )}

      {/* An approved punch fix can't be cancelled (the server always refuses), so it gets no Ask to cancel. */}
      {(canDecide ||
        (mine &&
          (r.status === "PENDING" ||
            (r.status === "APPROVED" && r.type !== "REGULARIZATION")))) && (
        <Card style={{ gap: 14 }}>
          {(canDecide || r.status === "APPROVED") && (
            <Field
              label={
                canDecide ? "Comment (needed to reject)" : "Why cancel it?"
              }
              value={comment}
              onChangeText={setComment}
              multiline
              maxLength={500}
              placeholder={
                canDecide
                  ? "Optional when approving"
                  : "A line for your approver"
              }
            />
          )}
          {error && <Banner>{error}</Banner>}
          {canDecide ? (
            <View style={{ gap: 10 }}>
              <Button
                label={
                  r.status === "CANCEL_REQUESTED"
                    ? "Approve cancellation"
                    : "Approve"
                }
                icon={Check}
                variant="mint"
                loading={busy === "APPROVE"}
                disabled={!!busy}
                onPress={() => decide("APPROVE")}
              />
              <Button
                label="Reject"
                icon={X}
                variant="outline"
                loading={busy === "REJECT"}
                disabled={!!busy}
                onPress={() => decide("REJECT")}
              />
            </View>
          ) : (
            <Button
              label={
                r.status === "PENDING" ? "Withdraw request" : "Ask to cancel"
              }
              icon={Ban}
              variant="outline"
              loading={busy === "cancel"}
              onPress={askCancel}
            />
          )}
        </Card>
      )}
    </Screen>
  );
}
