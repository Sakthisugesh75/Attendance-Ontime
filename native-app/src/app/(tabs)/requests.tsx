import { useRouter } from "expo-router";
import { Plus } from "lucide-react-native";
import { ScrollView, View } from "react-native";
import { RequestCard } from "@/components/request-row";
import { Button } from "@/components/ui/button";
import { Card, Tile } from "@/components/ui/card";
import { Illustration } from "@/components/ui/illustration";
import { Banner, EmptyState, Heading, Loading } from "@/components/ui/misc";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { ApiError } from "@/lib/api";
import { approvalsLine } from "@/lib/format";
import {
  useApprovals,
  useMe,
  useMyRequests,
  useRefreshOnFocus,
} from "@/lib/queries";

/** My requests: leave balances, everything asked for (newest first), and "New request". */
export default function RequestsScreen() {
  const router = useRouter();
  const me = useMe();
  const q = useMyRequests();
  const canApprove = !!me.data?.canApprove;
  const approvals = useApprovals("OPEN", canApprove);
  useRefreshOnFocus(["requests"]);

  return (
    <Screen
      refreshing={q.isRefetching}
      onRefresh={() => (q.refetch(), canApprove && approvals.refetch())}
    >
      <Heading
        title="Requests"
        right={
          <Button
            label="New"
            icon={Plus}
            size="md"
            onPress={() => router.push("/requests/new")}
            accessibilityLabel="New request"
          />
        }
      />

      {canApprove && (
        <Card
          onPress={() => router.push("/approvals")}
          accessibilityLabel={`Approvals, ${approvals.data ? approvalsLine(approvals.data.openCount, approvals.data.decidableCount) : "loading"}`}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Illustration
              name={
                (approvals.data?.decidableCount ?? approvals.data?.openCount)
                  ? "mailbox"
                  : "thumbs"
              }
              size={44}
            />
            <View style={{ flex: 1 }}>
              <Text variant="strong">Approvals</Text>
              <Text variant="meta" tone="ink2">
                {approvals.data
                  ? approvalsLine(
                      approvals.data.openCount,
                      approvals.data.decidableCount,
                    )
                  : "Loading…"}
              </Text>
            </View>
          </View>
        </Card>
      )}

      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <Banner>
          {q.error instanceof ApiError
            ? q.error.message
            : "Couldn't load your requests."}
        </Banner>
      ) : (
        <>
          {q.data.balances.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text variant="section" accessibilityRole="header">
                Leave balance {q.data.year}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 10 }}
              >
                {q.data.balances.map((b) => (
                  <Tile key={b.leaveTypeId} style={{ minWidth: 132 }}>
                    <Text variant="caption" tone="ink3" numberOfLines={1}>
                      {b.name}
                    </Text>
                    <Text variant="display">
                      {b.isPaid ? String(b.available) : String(b.used)}
                    </Text>
                    <Text variant="caption" tone="ink3">
                      {b.isPaid
                        ? `left of ${b.allotted + b.carriedForward}${b.pending ? ` · ${b.pending} pending` : ""}`
                        : "days taken"}
                    </Text>
                  </Tile>
                ))}
              </ScrollView>
            </View>
          )}
          <Text variant="section" accessibilityRole="header">
            My requests
          </Text>
          {q.data.rows.length === 0 ? (
            <Card>
              <EmptyState
                art="mailbox"
                title="No requests yet"
                action={{
                  label: "Ask for leave",
                  onPress: () => router.push("/requests/new?type=LEAVE"),
                }}
              >
                Leave, work from home, permission, on duty and punch fixes you
                ask for show up here.
              </EmptyState>
            </Card>
          ) : (
            q.data.rows.map((r) => (
              <RequestCard
                key={r.id}
                r={r}
                onPress={() => router.push(`/requests/${r.id}`)}
              />
            ))
          )}
        </>
      )}
    </Screen>
  );
}
