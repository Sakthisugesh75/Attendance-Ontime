import * as WebBrowser from "expo-web-browser";
import { LogIn } from "lucide-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Banner, Field } from "@/components/ui/misc";
import { Canvas } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { ApiError } from "@/lib/api";
import { DeviceKeyError } from "@/lib/device-key";
import { useAuth } from "@/lib/auth";
import { biometricsReady, biometricUnlockOn, setBiometricUnlock } from "@/lib/biometrics";
import { serverUrl } from "@/lib/config";

/**
 * Sign in with the website's account (phone number, email or username + password). The server
 * registers this phone; another phone needs HR's "Reset phone". Fingerprint unlock is offered after.
 */
export default function SignIn() {
  const { signIn, notice } = useAuth();
  const insets = useSafeAreaInsets();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);

  const submit = async () => {
    if (busy) return;
    if (identifier.trim().length < 3) return setError("Enter your phone number, email or username.");
    if (!password) return setError("Enter your password.");
    setBusy(true);
    setError(null);
    try {
      const offerFingerprint = (await biometricsReady()) && !(await biometricUnlockOn());
      await signIn(identifier.trim(), password);
      if (offerFingerprint) {
        Alert.alert("Unlock with your fingerprint?", "Next time, open the app with your fingerprint or screen lock instead of your password.", [
          { text: "Not now", style: "cancel" },
          { text: "Turn on", onPress: () => setBiometricUnlock(true) },
        ]);
      }
    } catch (e) {
      setError(e instanceof ApiError || e instanceof DeviceKeyError ? e.message : "Couldn't sign in. Try again.");
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Canvas />
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 16, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, gap: 24 }} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: "center", gap: 12 }}>
          <BrandMark />
          <Text variant="title" accessibilityRole="header">
            Sign in to Attendance Desk
          </Text>
          <Text variant="meta" tone="ink2" style={{ textAlign: "center" }}>
            Use the same details as the website.
          </Text>
        </View>
        <Card style={{ gap: 16 }}>
          {notice && <Banner tone="info">{notice}</Banner>}
          <Field
            label="Phone number, email or username"
            value={identifier}
            onChangeText={setIdentifier}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            textContentType="username"
            returnKeyType="next"
            onSubmitEditing={() => passwordRef.current?.focus()}
            placeholder="98765 43210"
          />
          <Field
            ref={passwordRef}
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={submit}
          />
          {error && <Banner>{error}</Banner>}
          <Button label="Sign in" icon={LogIn} onPress={submit} loading={busy} />
          <Button label="Forgot password?" variant="ghost" size="md" onPress={() => WebBrowser.openBrowserAsync(serverUrl("/forgot-password"))} />
        </Card>
        <Text variant="caption" tone="ink3" style={{ textAlign: "center" }}>
          This app works on one phone per person. If you change your phone, ask HR to reset it.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
