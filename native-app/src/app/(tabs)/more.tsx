import * as Application from "expo-application";
import { Image } from "expo-image";
import { useRouter, type Href } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import {
  Bell,
  CheckCheck,
  ChevronRight,
  ExternalLink,
  Fingerprint,
  Inbox,
  KeyRound,
  LogOut,
  NotebookPen,
  Shield,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import { Alert, Pressable, Switch, View } from "react-native";
import { Card } from "@/components/ui/card";
import { Heading } from "@/components/ui/misc";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { authHeaders } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  biometricsReady,
  biometricUnlockOn,
  confirmIdentity,
  setBiometricUnlock,
} from "@/lib/biometrics";
import { ownServerUrl, serverUrl } from "@/lib/config";
import {
  useApprovals,
  useMe,
  useNotifications,
  useTeamReports,
} from "@/lib/queries";
import { radius, useTheme } from "@/lib/theme";

function Row({
  icon: Icon,
  label,
  sub,
  onPress,
  right,
  badge,
}: {
  icon: LucideIcon;
  label: string;
  sub?: string;
  onPress?: () => void;
  right?: React.ReactNode;
  badge?: number;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={`${label}${badge ? `, ${badge} unread` : ""}`}
      style={({ pressed }) => ({
        minHeight: 56,
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        paddingVertical: 8,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: t.glass,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon size={20} color={t.ink2} />
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="strong">{label}</Text>
        {sub ? (
          <Text variant="caption" tone="ink3">
            {sub}
          </Text>
        ) : null}
      </View>
      {badge ? (
        <View
          style={{
            minWidth: 24,
            height: 24,
            paddingHorizontal: 7,
            borderRadius: radius.pill,
            backgroundColor: t.brand,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text variant="caption" tone="brandFg">
            {badge}
          </Text>
        </View>
      ) : null}
      {right ?? (onPress ? <ChevronRight size={20} color={t.ink3} /> : null)}
    </Pressable>
  );
}

/** Profile, shortcuts, website-only pages, security settings and sign-out. */
export default function MoreScreen() {
  const t = useTheme();
  const router = useRouter();
  const { signOut } = useAuth();
  const me = useMe();
  const notes = useNotifications();
  // Counts for the reviewer / approver rows (only fetched for people who have those screens).
  const team = useTeamReports("", !!me.data?.canReviewReports);
  const approvals = useApprovals("OPEN", !!me.data?.canApprove);
  const reviewWaiting = team.data
    ? team.data.day.stats.awaitingReview + (team.data.otherPending?.count ?? 0)
    : 0;
  const [bioReady, setBioReady] = useState(false);
  const [bioOn, setBioOn] = useState(false);

  useEffect(() => {
    biometricsReady().then(setBioReady);
    biometricUnlockOn().then(setBioOn);
  }, []);

  const toggleBio = async (on: boolean) => {
    if (on) {
      const r = await confirmIdentity("Turn on fingerprint unlock");
      if (!r.ok) return;
    }
    await setBiometricUnlock(on);
    setBioOn(on);
  };

  const m = me.data;
  const web = (m?.modules ?? []).filter(
    (x) => !x.native && x.href !== "/holidays" && x.href !== "/announcements",
  );
  const open = (href: string) => {
    const url = ownServerUrl(href);
    if (url) WebBrowser.openBrowserAsync(url);
  };

  return (
    <Screen refreshing={me.isRefetching} onRefresh={() => me.refetch()}>
      <Heading title="More" />
      {m && (
        <Card style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          {m.user.photoUrl ? (
            <Image
              source={{
                uri: serverUrl(m.user.photoUrl),
                headers: authHeaders(serverUrl(m.user.photoUrl)),
              }}
              style={{ width: 56, height: 56, borderRadius: 28 }}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <View
              style={{
                width: 56,
                height: 56,
                borderRadius: 28,
                backgroundColor: t.butter,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text variant="section" tone="onButter">
                {m.user.name
                  .split(" ")
                  .map((p) => p[0])
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()}
              </Text>
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text variant="section">{m.user.name}</Text>
            <Text variant="meta" tone="ink2">
              {[m.user.designation, m.user.department]
                .filter(Boolean)
                .join(" · ") || m.user.role}
            </Text>
            <Text variant="caption" tone="ink3">
              {[m.user.code, m.user.branch, m.company.name]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
        </Card>
      )}

      <Card style={{ gap: 0, paddingVertical: 8 }}>
        <Row
          icon={Bell}
          label="Notifications"
          badge={notes.data?.unread || undefined}
          onPress={() => router.push("/notifications")}
        />
        {m?.writesReports && (
          <Row
            icon={NotebookPen}
            label="Daily reports"
            onPress={() => router.push("/reports")}
          />
        )}
        {m?.canReviewReports && (
          <Row
            icon={CheckCheck}
            label="Review reports"
            sub={
              reviewWaiting
                ? `${reviewWaiting} waiting for review`
                : "The team's daily reports"
            }
            onPress={() => router.push("/review" as Href)}
          />
        )}
        {m?.canApprove && (
          <Row
            icon={Inbox}
            label="Approvals"
            sub={
              approvals.data?.decidableCount
                ? `${approvals.data.decidableCount} waiting for you`
                : undefined
            }
            onPress={() => router.push("/approvals" as Href)}
          />
        )}
      </Card>

      {web.length > 0 && m?.phoneWeb === false && (
        <Card style={{ gap: 6 }}>
          <Text variant="caption" tone="ink3">
            On a computer
          </Text>
          <Text variant="meta" tone="ink2">
            {web.map((x) => x.label).join(", ")}
          </Text>
          <Text variant="caption" tone="ink3">
            Your company has turned off the website in phone browsers for your
            role. Open these on a computer.
          </Text>
        </Card>
      )}

      {web.length > 0 && m?.phoneWeb !== false && (
        <Card style={{ gap: 0, paddingVertical: 8 }}>
          <Text variant="caption" tone="ink3" style={{ paddingTop: 8 }}>
            On the website (opens your browser; sign in there the first time)
          </Text>
          {web.map((x) => (
            <Row
              key={x.href}
              icon={ExternalLink}
              label={x.label}
              sub={x.section}
              onPress={() => open(x.href)}
              right={<ExternalLink size={18} color={t.ink3} />}
            />
          ))}
        </Card>
      )}

      <Card style={{ gap: 0, paddingVertical: 8 }}>
        {bioReady && (
          <Row
            icon={Fingerprint}
            label="Unlock with fingerprint"
            sub="Ask for it when the app opens"
            right={
              <Switch
                value={bioOn}
                onValueChange={toggleBio}
                accessibilityLabel="Unlock with fingerprint"
                trackColor={{ true: t.brand, false: t.sunken }}
                thumbColor={bioOn ? t.butter : t.raised}
              />
            }
          />
        )}
        <Row
          icon={KeyRound}
          label="Change password"
          onPress={() => router.push("/password")}
        />
        {m?.twoStep?.eligible && (
          <Row
            icon={ShieldCheck}
            label="Two-step sign-in"
            sub={
              m.twoStep.on ? "On" : "Off · recommended for your admin account"
            }
            onPress={() => router.push("/security" as Href)}
          />
        )}
        <Row
          icon={Shield}
          label="Privacy policy"
          onPress={() => open("/privacy")}
        />
        <Row
          icon={LogOut}
          label="Sign out"
          sub="This phone stays your registered phone"
          onPress={() =>
            Alert.alert(
              "Sign out?",
              "You can sign in again on this phone any time.",
              [
                { text: "Cancel", style: "cancel" },
                { text: "Sign out", style: "destructive", onPress: signOut },
              ],
            )
          }
        />
      </Card>
      <Text variant="caption" tone="ink3" style={{ textAlign: "center" }}>
        Attendance Desk {Application.nativeApplicationVersion ?? ""} (
        {Application.nativeBuildVersion ?? ""})
      </Text>
    </Screen>
  );
}
