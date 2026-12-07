import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications";
import { useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useEffect } from "react";
import { Platform } from "react-native";
import { api } from "./api";
import { appRoute } from "./links";

/**
 * Push notifications (the website's lib/push.ts sends them through Firebase). The phone's token is
 * sent to the server after sign-in; a tap opens the matching screen (or the notifications list).
 * Without Firebase in the build (no google-services.json) there is no token and the app simply
 * works without push: live updates and refreshing still keep it current while open.
 */
const ASKED_KEY = "push_asked";

// While the app is open a notification still shows as a banner (the screens also update live).
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

async function channel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("default", {
    name: "Updates",
    description: "Requests, approvals, reminders and announcements",
    importance: AndroidImportance.HIGH,
  });
}

/** Asks once (Android 13+ shows the system question); later only checks. */
async function allowed(): Promise<boolean> {
  const now = await Notifications.getPermissionsAsync();
  if (now.granted) return true;
  if (!now.canAskAgain || (await SecureStore.getItemAsync(ASKED_KEY))) return false;
  await SecureStore.setItemAsync(ASKED_KEY, "1");
  return (await Notifications.requestPermissionsAsync()).granted;
}

async function register(): Promise<void> {
  await channel();
  if (!(await allowed())) {
    await api("/push", { body: { token: null } }).catch(() => {});
    return;
  }
  let token: string;
  try {
    token = (await Notifications.getDevicePushTokenAsync()).data as string;
  } catch {
    return; // this build has no Firebase set-up
  }
  await api("/push", { body: { token } });
}

function linkOf(response: Notifications.NotificationResponse | null): string | null {
  const link = response?.notification.request.content.data?.link;
  return typeof link === "string" ? link : null;
}

/** While signed in: register for push, keep the token current, open the right screen on a tap. */
export function usePush(enabled: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    void register().catch(() => {});
    const tokenSub = Notifications.addPushTokenListener(({ data }) => {
      if (typeof data === "string") void api("/push", { body: { token: data } }).catch(() => {});
    });
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const link = linkOf(response);
      router.push((link && appRoute(link)) || "/notifications");
      void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    };
    // Opened by tapping a notification while the app was closed.
    void Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
    const tapSub = Notifications.addNotificationResponseReceivedListener(open);
    return () => {
      tokenSub.remove();
      tapSub.remove();
    };
  }, [enabled, router]);
}
