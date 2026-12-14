import { useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useRouter } from "expo-router";
import { CheckCheck, History } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";
import { BackHeader } from "@/components/back-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Banner, EmptyState, Loading } from "@/components/ui/misc";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { api, ApiError } from "@/lib/api";
import { dateLabel, istYmd, timeOf } from "@/lib/format";
import { ownServerUrl } from "@/lib/config";
import { appRoute } from "@/lib/links";
import { useNotifications } from "@/lib/queries";
import { useTheme } from "@/lib/theme";
import type { NotificationRow } from "@/lib/types";

export default function NotificationsScreen() {
  const t = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const q = useNotifications();
  // Older pages (30 at a time), loaded on demand below the newest 30.
  const [older, setOlder] = useState<NotificationRow[]>([]);
  const [olderMore, setOlderMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const markRead = async (body: { id: number } | { all: true }) => {
    setError(null);
    try {
      await api("/notifications", { body });
      const now = new Date().toISOString();
      setOlder((rows) =>
        rows.map((n) =>
          "all" in body || n.id === body.id
            ? { ...n, readAt: n.readAt ?? now }
            : n,
        ),
      );
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : "Couldn't mark them as read. Check your connection and try again.",
      );
    } finally {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      queryClient.invalidateQueries({ queryKey: ["today"] });
    }
  };

  const first = q.data?.rows ?? [];
  const firstIds = new Set(first.map((n) => n.id));
  const rows = [...first, ...older.filter((n) => !firstIds.has(n.id))];
  const hasMore = older.length ? !!olderMore : !!q.data?.more;
  const loadOlder = async () => {
    const last = rows[rows.length - 1];
    if (!last || loadingOlder) return;
    setLoadingOlder(true);
    setError(null);
    try {
      const r = await api<{ rows: NotificationRow[]; more: boolean }>(
        `/notifications?before=${last.id}`,
      );
      setOlder((o) => [...o, ...r.rows]);
      setOlderMore(r.more);
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : "Couldn't load older notifications. Try again.",
      );
    } finally {
      setLoadingOlder(false);
    }
  };

  return (
    <Screen
      dock={false}
      refreshing={q.isRefetching}
      onRefresh={() => q.refetch()}
    >
      <BackHeader
        title="Notifications"
        right={
          q.data?.unread ? (
            <Button
              label="Read all"
              icon={CheckCheck}
              variant="ghost"
              size="md"
              onPress={() => markRead({ all: true })}
            />
          ) : undefined
        }
      />
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <Banner>
          {q.error instanceof ApiError
            ? q.error.message
            : "Couldn't load notifications."}
        </Banner>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState art="bell" title="All quiet">
            Approvals, reminders and announcements show up here.
          </EmptyState>
        </Card>
      ) : (
        rows.map((n) => {
          const day = istYmd(new Date(n.createdAt));
          return (
            <Card
              key={n.id}
              style={{ padding: 16, gap: 4 }}
              accessibilityLabel={`${n.readAt ? "" : "Unread. "}${n.title}. ${n.body}`}
              onPress={() => {
                if (!n.readAt) markRead({ id: n.id });
                if (!n.link) return;
                const route = appRoute(n.link);
                if (route) router.push(route);
                else {
                  const url = ownServerUrl(n.link);
                  if (url) WebBrowser.openBrowserAsync(url);
                }
              }}
            >
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                {!n.readAt && (
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: t.danger,
                    }}
                  />
                )}
                <Text variant="strong" style={{ flex: 1 }}>
                  {n.title}
                </Text>
              </View>
              <Text variant="meta" tone="ink2">
                {n.body}
              </Text>
              <Text variant="caption" tone="ink3">
                {day === istYmd() ? "Today" : dateLabel(day)},{" "}
                {timeOf(n.createdAt)}
              </Text>
            </Card>
          );
        })
      )}
      {error && <Banner>{error}</Banner>}
      {hasMore && (
        <Button
          label="Load older"
          icon={History}
          variant="outline"
          loading={loadingOlder}
          onPress={loadOlder}
        />
      )}
    </Screen>
  );
}
