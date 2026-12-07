import { useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useRouter } from "expo-router";
import { CheckCheck } from "lucide-react-native";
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

export default function NotificationsScreen() {
  const t = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const q = useNotifications();

  const markRead = async (body: { id: number } | { all: true }) => {
    try {
      await api("/notifications", { body });
    } finally {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      queryClient.invalidateQueries({ queryKey: ["today"] });
    }
  };

  return (
    <Screen dock={false} refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <BackHeader title="Notifications" right={q.data?.unread ? <Button label="Read all" icon={CheckCheck} variant="ghost" size="md" onPress={() => markRead({ all: true })} /> : undefined} />
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <Banner>{q.error instanceof ApiError ? q.error.message : "Couldn't load notifications."}</Banner>
      ) : q.data.rows.length === 0 ? (
        <Card>
          <EmptyState art="bell" title="All quiet">
            Approvals, reminders and announcements show up here.
          </EmptyState>
        </Card>
      ) : (
        q.data.rows.map((n) => {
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
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {!n.readAt && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.danger }} />}
                <Text variant="strong" style={{ flex: 1 }}>
                  {n.title}
                </Text>
              </View>
              <Text variant="meta" tone="ink2">
                {n.body}
              </Text>
              <Text variant="caption" tone="ink3">
                {day === istYmd() ? "Today" : dateLabel(day)}, {timeOf(n.createdAt)}
              </Text>
            </Card>
          );
        })
      )}
    </Screen>
  );
}
