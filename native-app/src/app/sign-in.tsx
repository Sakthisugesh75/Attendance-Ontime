import * as WebBrowser from "expo-web-browser";
import { LogIn, ShieldCheck } from "lucide-react-native";
import { useRef, useState, type ComponentRef } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
  View,
} from "react-native";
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
import {
  biometricsReady,
  biometricUnlockOn,
  setBiometricUnlock,
} from "@/lib/biometrics";
import { serverUrl } from "@/lib/config";

/**
 * Sign in with the website's account (phone number, email or username + password). The server
 * registers this phone; another phone needs HR's "Reset phone". Fingerprint unlock is offered after.
 * An account with two-step sign-in on gets a second step: the code from the authenticator app
 * (or one of the recovery codes), sent with the same details.
 */
export default function SignIn() {
  const { signIn, notice } = useAuth();
  const insets = useSafeAreaInsets();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [step, setStep] = useState<"password" | "code">("password");
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");

  const backToPassword = () => {
    setStep("password");
    setRecovery(false);
    setCode("");
    setPassword("");
    setError(null);
  };

  const submit = async () => {
    if (busy) return;
    if (identifier.trim().length < 3)
      return setError("Enter your phone number, email or username.");
    if (!password) return setError("Enter your password.");
    const typed = code.trim();
    if (step === "code" && !typed)
      return setError(
        recovery
          ? "Enter one of your recovery codes."
          : "Enter the 6-digit code from your authenticator app.",
      );
    setBusy(true);
    setError(null);
    try {
      const offerFingerprint =
        (await biometricsReady()) && !(await biometricUnlockOn());
      await signIn(
        identifier.trim(),
        password,
        step === "code" ? typed : undefined,
      );
      if (offerFingerprint) {
        Alert.alert(
          "Unlock with your fingerprint?",
          "Next time, open the app with your fingerprint or screen lock instead of your password.",
          [
            { text: "Not now", style: "cancel" },
            { text: "Turn on", onPress: () => setBiometricUnlock(true) },
          ],
        );
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "two_step") {
        setStep("code");
        setError(null);
        setBusy(false);
        return;
      }
      if (e instanceof ApiError && e.code === "bad_code") setCode("");
      setError(
        e instanceof ApiError || e instanceof DeviceKeyError
          ? e.message
          : "Couldn't sign in. Try again.",
      );
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Canvas />
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          padding: 16,
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
          gap: 24,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ alignItems: "center", gap: 12 }}>
          <BrandMark />
          <Text variant="title" accessibilityRole="header">
            {step === "code"
              ? "Two-step sign-in"
              : "Sign in to Attendance Desk"}
          </Text>
          <Text variant="meta" tone="ink2" style={{ textAlign: "center" }}>
            {step === "code"
              ? recovery
                ? "Type one of the recovery codes you saved. Each one works once."
                : "Open your authenticator app and type the 6-digit code for Attendance Desk."
              : "Use the same details as the website."}
          </Text>
        </View>
        <Card style={{ gap: 16 }}>
          {notice && <Banner tone="info">{notice}</Banner>}
          {step === "password" ? (
            <>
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
            </>
          ) : (
            <Field
              key={recovery ? "recovery" : "app"}
              label={recovery ? "Recovery code" : "6-digit code"}
              value={code}
              onChangeText={setCode}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={recovery ? "default" : "number-pad"}
              maxLength={recovery ? 20 : 6}
              autoComplete={recovery ? "off" : "one-time-code"}
              textContentType={recovery ? "none" : "oneTimeCode"}
              returnKeyType="go"
              onSubmitEditing={submit}
              placeholder={recovery ? "abcd-2345" : "123456"}
            />
          )}
          {error && <Banner>{error}</Banner>}
          {step === "password" ? (
            <>
              <Button
                label="Sign in"
                icon={LogIn}
                onPress={submit}
                loading={busy}
              />
              <Button
                label="Forgot password?"
                variant="ghost"
                size="md"
                onPress={() =>
                  WebBrowser.openBrowserAsync(serverUrl("/forgot-password"))
                }
              />
            </>
          ) : (
            <>
              <Button
                label="Verify and sign in"
                icon={ShieldCheck}
                onPress={submit}
                loading={busy}
              />
              <Button
                label={
                  recovery
                    ? "Use the code from my authenticator app"
                    : "Lost your phone? Use a recovery code"
                }
                variant="ghost"
                size="md"
                onPress={() => {
                  setRecovery((r) => !r);
                  setCode("");
                  setError(null);
                }}
              />
              <Button
                label="Back to sign in"
                variant="ghost"
                size="md"
                onPress={backToPassword}
              />
            </>
          )}
        </Card>
        <Text variant="caption" tone="ink3" style={{ textAlign: "center" }}>
          This app works on one phone per person. If you change your phone, ask
          HR to reset it.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
