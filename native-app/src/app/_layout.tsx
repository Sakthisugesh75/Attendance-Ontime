import {
  Outfit_300Light,
  Outfit_400Regular,
  Outfit_500Medium,
  Outfit_600SemiBold,
  Outfit_700Bold,
  useFonts,
} from "@expo-google-fonts/outfit";
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import {
  AppState,
  BackHandler,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Crashed, UpdateRequired } from "@/components/app-problem";
import { LockScreen } from "@/components/lock-screen";
import { ServerMissing } from "@/components/server-missing";
import { ApiError, onUpdateRequired } from "@/lib/api";
import { AuthProvider, useAuth } from "@/lib/auth";
import { SERVER_OK } from "@/lib/config";
import { installCrashReporting, reportError } from "@/lib/crash";
import { useLiveUpdates } from "@/lib/live";
import { usePush } from "@/lib/push";
import { useTheme } from "@/lib/theme";

SplashScreen.preventAutoHideAsync();
installCrashReporting();

/** A screen that crashed: report it and offer to try again (instead of a blank app). */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => reportError(error, "screen"), [error]);
  return <Crashed retry={retry} />;
}

// Refetch when the app comes back to the front.
focusManager.setEventListener((handle) => {
  const sub = AppState.addEventListener("change", (s) =>
    handle(s === "active"),
  );
  return () => sub.remove();
});
onlineManager.setOnline(true);

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Don't hammer the server for answers that won't change on retry.
        retry: (count, err) =>
          count < 2 &&
          !(
            err instanceof ApiError &&
            [
              "unauthorized",
              "forbidden",
              "not_found",
              "invalid",
              "must_change_password",
              "update_required",
            ].includes(err.code)
          ),
        staleTime: 15_000,
      },
    },
  });
}

export default function RootLayout() {
  const [client] = useState(makeClient);
  const [fontsLoaded] = useFonts({
    Outfit_300Light,
    Outfit_400Regular,
    Outfit_500Medium,
    Outfit_600SemiBold,
    Outfit_700Bold,
  });
  if (!fontsLoaded) return null;
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={client}>
        <AuthProvider>
          {SERVER_OK ? <Routes /> : <ServerMissing />}
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

function Routes() {
  const { status, lockKeepsScreens, mustChangePassword } = useAuth();
  const t = useTheme();
  const scheme = useColorScheme();
  const [update, setUpdate] = useState<string | null>(null);
  useEffect(() => void onUpdateRequired(setUpdate), []);
  useEffect(() => {
    if (status !== "loading") SplashScreen.hide();
  }, [status]);
  const live = status === "signedIn" && !mustChangePassword && !update;
  // While open: screens update as things change. Closed: push notifications.
  useLiveUpdates(live);
  usePush(live);
  // Locked after 5 minutes in the background: the lock covers the screens instead of replacing them,
  // so the screen you were on and any half-filled form are still there after unlocking. Locked at a
  // cold start: only the lock screen, so nothing loads before unlocking.
  const covered = status === "locked" && lockKeepsScreens;
  // Android's back button must not move the hidden screens behind the lock.
  useEffect(() => {
    if (!covered) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => sub.remove();
  }, [covered]);
  if (update) return <UpdateRequired message={update} />;
  if (status === "loading") return null;
  if (status === "locked" && !covered) return <LockScreen />;
  const signedIn = status === "signedIn" || covered;
  return (
    <>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <View
        style={{ flex: 1 }}
        importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
        accessibilityElementsHidden={covered}
      >
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: t.canvas },
            animation: "slide_from_right",
          }}
        >
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="sign-in" />
          </Stack.Protected>
          <Stack.Protected guard={signedIn && mustChangePassword}>
            <Stack.Screen name="change-password" />
          </Stack.Protected>
          <Stack.Protected guard={signedIn && !mustChangePassword}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen
              name="requests/new"
              options={{
                presentation: "modal",
                animation: "slide_from_bottom",
              }}
            />
            <Stack.Screen name="requests/[id]" />
            <Stack.Screen name="approvals" />
            <Stack.Screen name="reports" />
            <Stack.Screen name="review" />
            <Stack.Screen name="notifications" />
            <Stack.Screen name="password" />
            <Stack.Screen name="security" />
          </Stack.Protected>
        </Stack>
      </View>
      {covered && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: t.canvas }]}>
          <LockScreen />
        </View>
      )}
    </>
  );
}
