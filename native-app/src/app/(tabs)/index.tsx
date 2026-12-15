import { useRouter, type Href } from "expo-router";
import { Bell } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { PunchCard } from "@/components/punch/punch-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Illustration, type ArtName } from "@/components/ui/illustration";
import { Banner, EmptyState, Loading } from "@/components/ui/misc";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { ApiError } from "@/lib/api";
import { greeting, istYmd, longDate, shortDate } from "@/lib/format";
import { nudgeView } from "@/lib/nudges";
import {
  useMe,
  useNotifications,
  useRefreshOnFocus,
  useTeamReports,
  useToday,
} from "@/lib/queries";
import { radius, useTheme } from "@/lib/theme";

/** Home: greeting, the Today card (one primary action), reminders, the daily report and quick asks. */
export default function TodayScreen() {
  const router = useRouter();
  const t = useTheme();
  const me = useMe();
  const employee = me.data ? !!me.data.user.employeeId : true;
  const today = useToday(employee);
  const notes = useNotifications();
  const unread = notes.data?.unread ?? 0;
  // Reviewers: reports waiting for them on any day (today's plus earlier days').
  const team = useTeamReports("", !!me.data?.canReviewReports);
  const toReview = team.data
    ? team.data.day.stats.awaitingReview + (team.data.otherPending?.count ?? 0)
    : 0;
  const oldestToReview = team.data
    ? (team.data.otherPending?.earliest ?? team.data.today)
    : null;

  useRefreshOnFocus(["today"], employee);

  const first = me.data?.user.name.split(" ")[0] ?? "";
  const date = istYmd();

  return (
    <Screen
      refreshing={today.isRefetching}
      onRefresh={() => (today.refetch(), me.refetch(), notes.refetch())}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text variant="title" accessibilityRole="header">
            {greeting()}
            {first ? `, ${first}` : ""}
          </Text>
          <Text variant="meta" tone="ink3">
            {longDate(date)}
          </Text>
        </View>
        <Pressable
          onPress={() => router.push("/notifications")}
          accessibilityRole="button"
          accessibilityLabel={
            unread ? `Notifications, ${unread} unread` : "Notifications"
          }
          style={{
            width: 48,
            height: 48,
            borderRadius: radius.pill,
            backgroundColor: t.glass,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: t.border,
          }}
        >
          <Bell size={22} color={t.ink} />
          {unread > 0 && (
            <View
              style={{
                position: "absolute",
                top: 11,
                right: 12,
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: t.danger,
              }}
            />
          )}
        </Pressable>
      </View>

      {toReview > 0 && oldestToReview && (
        <Card
          onPress={() => router.push(`/review?date=${oldestToReview}` as Href)}
          accessibilityLabel={`${toReview} daily ${toReview === 1 ? "report" : "reports"} waiting for your review. Open Review reports`}
          style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
        >
          <Illustration name="memo" size={44} />
          <View style={{ flex: 1 }}>
            <Text variant="strong">
              {toReview} {toReview === 1 ? "report" : "reports"} to review
            </Text>
            <Text variant="meta" tone="ink2">
              {oldestToReview === team.data?.today
                ? "From today"
                : `Oldest from ${shortDate(oldestToReview)}`}
            </Text>
          </View>
        </Card>
      )}

      {!employee ? (
        <Card>
          <EmptyState art="clipboard" title="No punching for this account">
            {
              "Your sign-in isn't linked to an employee record, so there's nothing to punch. Approvals and the website are under More."
            }
          </EmptyState>
        </Card>
      ) : today.isPending ? (
        <Card>
          <Loading height={360} />
        </Card>
      ) : today.error ? (
        <Card>
          <Banner>
            {today.error instanceof ApiError
              ? today.error.message
              : "Couldn't load today."}
          </Banner>
          <Button
            label="Try again"
            variant="outline"
            onPress={() => today.refetch()}
          />
        </Card>
      ) : (
        <>
          <PunchCard data={today.data} />

          {today.data.notices.map((n) => (
            <Card
              key={`n${n.id}`}
              onPress={() => router.push("/notifications")}
              accessibilityLabel={`${n.title}. ${n.body}`}
            >
              <View
                style={{ flexDirection: "row", gap: 12, alignItems: "center" }}
              >
                <Illustration name="bell" size={44} />
                <View style={{ flex: 1 }}>
                  <Text variant="strong">{n.title}</Text>
                  <Text variant="meta" tone="ink2" numberOfLines={3}>
                    {n.body}
                  </Text>
                </View>
              </View>
            </Card>
          ))}

          {today.data.nudges.slice(0, 2).map((n) => {
            const v = nudgeView(n, date);
            return (
              <Card key={`${n.kind}${n.date}`}>
                <View style={{ flexDirection: "row", gap: 12 }}>
                  <Illustration name={v.art} size={48} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="caption" tone="ink3">
                      {v.eyebrow}
                    </Text>
                    <Text variant="strong">{v.title}</Text>
                    <Text variant="meta" tone="ink2">
                      {v.body}
                    </Text>
                  </View>
                </View>
                {v.cta && v.route ? (
                  <Button
                    label={v.cta}
                    variant="outline"
                    size="md"
                    onPress={() => router.push(v.route as Href)}
                  />
                ) : null}
              </Card>
            );
          })}

          {today.data.report && (
            <Card
              onPress={() => router.push("/reports")}
              accessibilityLabel={
                today.data.report.sent
                  ? "Today's report sent. Open daily reports"
                  : "Write today's report"
              }
            >
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
              >
                <Illustration
                  name={today.data.report.sent ? "thumbs" : "memo"}
                  size={44}
                />
                <View style={{ flex: 1 }}>
                  <Text variant="strong">
                    {today.data.report.sent
                      ? "Today's report is sent"
                      : "Today's report"}
                  </Text>
                  <Text variant="meta" tone="ink2">
                    {today.data.report.sent
                      ? `Sent at ${today.data.report.submittedAt}${today.data.report.reviewed ? " · reviewed" : ""}`
                      : "Not sent yet. Takes a minute."}
                  </Text>
                </View>
              </View>
            </Card>
          )}

          <Text variant="section" accessibilityRole="header">
            Ask for
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
            {(
              [
                { type: "LEAVE", title: "Leave", art: "palm" },
                { type: "WFH", title: "Work from home", art: "house" },
                { type: "PERMISSION", title: "Permission", art: "hourglass" },
                {
                  type: "REGULARIZATION",
                  title: "Punch fix",
                  art: "clipboard",
                },
              ] as { type: string; title: string; art: ArtName }[]
            ).map((a) => (
              <Card
                key={a.type}
                onPress={() =>
                  router.push(`/requests/new?type=${a.type}` as Href)
                }
                accessibilityLabel={`Ask for ${a.title.toLowerCase()}`}
                style={{ flexBasis: "47%", flexGrow: 1, padding: 16, gap: 8 }}
              >
                <Illustration name={a.art} size={44} />
                <Text variant="strong">{a.title}</Text>
              </Card>
            ))}
          </View>
        </>
      )}
    </Screen>
  );
}
