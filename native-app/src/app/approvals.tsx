import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { BackHeader } from "@/components/back-header";
import { RequestCard } from "@/components/request-row";
import { Card } from "@/components/ui/card";
import { Banner, EmptyState, Loading } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/pickers";
import { Screen } from "@/components/ui/screen";
import { ApiError } from "@/lib/api";
import { approvalsLine } from "@/lib/format";
import { useApprovals } from "@/lib/queries";

/** Approvals inbox: open requests oldest first (first come, first served); tap one to decide. */
export default function ApprovalsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();
  const TABS = ["OPEN", "APPROVED", "REJECTED", "ALL"] as const;
  const [status, setStatus] = useState<(typeof TABS)[number]>(
    TABS.find((s) => s === params.status) ?? "OPEN",
  );
  const q = useApprovals(status);
  return (
    <Screen
      dock={false}
      refreshing={q.isRefetching}
      onRefresh={() => q.refetch()}
    >
      <BackHeader
        title="Approvals"
        sub={
          q.data && status === "OPEN"
            ? approvalsLine(q.data.openCount, q.data.decidableCount)
            : undefined
        }
      />
      <Segmented
        value={status}
        onChange={setStatus}
        options={[
          { value: "OPEN", label: "Waiting" },
          { value: "APPROVED", label: "Approved" },
          { value: "REJECTED", label: "Rejected" },
          { value: "ALL", label: "All" },
        ]}
      />
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <Banner>
          {q.error instanceof ApiError
            ? q.error.message
            : "Couldn't load approvals."}
        </Banner>
      ) : q.data.rows.length === 0 ? (
        <Card>
          <EmptyState
            art={status === "OPEN" ? "thumbs" : "mailbox"}
            title={status === "OPEN" ? "Nothing waiting" : "No requests here"}
          >
            {status === "OPEN"
              ? "When your team asks for leave or anything else, it shows up here."
              : "Requests you or others decided show up here."}
          </EmptyState>
        </Card>
      ) : (
        q.data.rows.map((r) => (
          <RequestCard
            key={r.id}
            r={r}
            showName
            onPress={() => router.push(`/requests/${r.id}`)}
          />
        ))
      )}
    </Screen>
  );
}
