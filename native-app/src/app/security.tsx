import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleCheck,
  KeyRound,
  Share2,
  ShieldCheck,
  ShieldOff,
  Smartphone,
} from "lucide-react-native";
import { useState } from "react";
import { Alert, Linking, Share, View } from "react-native";
import { BackHeader } from "@/components/back-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Banner, Field } from "@/components/ui/misc";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { api, ApiError } from "@/lib/api";
import { dateLabel } from "@/lib/format";
import { radius, useTheme } from "@/lib/theme";

type State = {
  eligible: boolean;
  on: boolean;
  since: string | null;
  recoveryLeft: number;
};
type View_ =
  | { kind: "idle" }
  | { kind: "setup"; key: string; uri: string }
  | { kind: "codes"; codes: string[] }
  | { kind: "newCodes" }
  | { kind: "off" };

const post = <T,>(body: Record<string, unknown>) =>
  api<T>("/auth/two-step", { body });

/**
 * Two-step sign-in for admins, the same as the website's Sign-in security page: each admin's own
 * choice. Setup opens the authenticator app on this phone (or shows the key to type), the first
 * code turns it on, and the recovery codes are shown once.
 */
export default function Security() {
  const t = useTheme();
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: ["two-step"],
    queryFn: () => api<State>("/auth/two-step"),
  });
  const [view, setView] = useState<View_>({ kind: "idle" });
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const go = (next: View_) => {
    setError(null);
    setCode("");
    setPassword("");
    setView(next);
  };
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["two-step"] }),
      queryClient.invalidateQueries({ queryKey: ["me"] }),
    ]);
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : "That didn't work. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const s = state.data;

  return (
    <Screen
      dock={false}
      refreshing={state.isRefetching}
      onRefresh={() => state.refetch()}
    >
      <BackHeader
        title="Two-step sign-in"
        sub="A code from an authenticator app, after your password."
      />

      {state.error && (
        <Banner>
          {state.error instanceof ApiError
            ? state.error.message
            : "Couldn't load this. Pull down to try again."}
        </Banner>
      )}

      {view.kind === "codes" ? (
        <Card style={{ gap: 16 }}>
          <Text variant="section">Save your recovery codes</Text>
          <Text variant="meta" tone="ink2">
            If you lose your phone, each code signs you in once. This is the
            only time they&apos;re shown. Keep them somewhere other than this
            phone.
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {view.codes.map((c) => (
              <View
                key={c}
                style={{
                  width: "48%",
                  paddingVertical: 10,
                  borderRadius: radius.pill,
                  backgroundColor: t.glass,
                  alignItems: "center",
                }}
              >
                <Text variant="strong" selectable>
                  {c}
                </Text>
              </View>
            ))}
          </View>
          <Button
            label="Share or save the codes"
            icon={Share2}
            variant="outline"
            onPress={() =>
              Share.share({
                message: `Attendance Desk recovery codes\nEach code signs you in once if you can't use your authenticator app.\n\n${view.codes.join("\n")}`,
              })
            }
          />
          <Button
            label="I've saved them"
            icon={CircleCheck}
            onPress={() => (go({ kind: "idle" }), refresh())}
          />
        </Card>
      ) : view.kind === "setup" ? (
        <Card style={{ gap: 16 }}>
          <Step n={1} title="Get an authenticator app">
            Google Authenticator, Microsoft Authenticator or any app that makes
            6-digit sign-in codes.
          </Step>
          <Step n={2} title="Add your account to it">
            Tap the button to add it to the app on this phone. On another phone,
            choose &ldquo;Enter a setup key&rdquo; and type this key
            (time-based):
          </Step>
          <View
            style={{
              paddingVertical: 10,
              paddingHorizontal: 16,
              borderRadius: radius.pill,
              backgroundColor: t.glass,
              alignItems: "center",
            }}
          >
            <Text variant="strong" selectable style={{ letterSpacing: 1 }}>
              {view.key}
            </Text>
          </View>
          <Button
            label="Open in authenticator app"
            icon={Smartphone}
            variant="outline"
            onPress={() =>
              Linking.openURL(view.uri).catch(() =>
                setError(
                  "No authenticator app on this phone. Install one first, or type the key into it.",
                ),
              )
            }
          />
          <Button
            label="Share the key"
            icon={Share2}
            variant="ghost"
            onPress={() =>
              Share.share({ message: view.key.replace(/\s/g, "") })
            }
          />
          <Step n={3} title="Type the code it shows" />
          <Field
            label="6-digit code"
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, ""))}
            keyboardType="number-pad"
            maxLength={6}
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
          />
          {error && <Banner>{error}</Banner>}
          <Button
            label="Turn on"
            icon={ShieldCheck}
            loading={busy}
            onPress={() =>
              run(async () => {
                if (code.length !== 6)
                  return setError("Type the 6-digit code from the app.");
                const r = await post<{ codes: string[] }>({
                  action: "confirm",
                  code,
                });
                go({ kind: "codes", codes: r.codes });
                // It's on now: More and this screen must say so even if Back skips "I've saved them".
                void refresh();
              })
            }
          />
          <Button
            label="Cancel"
            variant="ghost"
            onPress={() => go({ kind: "idle" })}
          />
        </Card>
      ) : s && !s.eligible ? (
        <Card style={{ gap: 8 }}>
          <Text variant="section">Your password keeps your account safe</Text>
          <Text variant="meta" tone="ink2">
            Two-step sign-in is for accounts that can see or change other
            people&apos;s records.
          </Text>
        </Card>
      ) : s && !s.on ? (
        <Card style={{ gap: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <ShieldOff size={18} color={t.ink3} />
            <Text variant="meta" tone="ink2">
              Off: your password alone signs you in.
            </Text>
          </View>
          <Text variant="meta" tone="ink2">
            After your password, also type a code from an app on your phone.
            Someone who learns your password still can&apos;t get in. It&apos;s
            your choice; once it&apos;s on, the app and the website both ask for
            the code.
          </Text>
          {error && <Banner>{error}</Banner>}
          <Button
            label="Set up two-step sign-in"
            icon={ShieldCheck}
            loading={busy}
            onPress={() =>
              run(async () => {
                const r = await post<{ key: string; uri: string }>({
                  action: "start",
                });
                go({ kind: "setup", key: r.key, uri: r.uri });
              })
            }
          />
        </Card>
      ) : s ? (
        <Card style={{ gap: 16 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                height: 28,
                paddingHorizontal: 12,
                borderRadius: radius.pill,
                backgroundColor: t.st.present.tint,
              }}
            >
              <CircleCheck size={14} color={t.st.present.fg} />
              <Text variant="caption" style={{ color: t.st.present.fg }}>
                On
              </Text>
            </View>
            {s.since && (
              <Text variant="meta" tone="ink2">
                Since {dateLabel(s.since)}
              </Text>
            )}
          </View>
          <Text variant="meta" tone={s.recoveryLeft <= 2 ? "danger" : "ink2"}>
            {s.recoveryLeft === 0
              ? "You have no recovery codes left. Make new ones so you can still get in if you lose your phone."
              : `${s.recoveryLeft} recovery ${s.recoveryLeft === 1 ? "code" : "codes"} left. Each one signs you in once if you lose your phone.`}
          </Text>

          {view.kind === "idle" && (
            <>
              <Button
                label="Make new recovery codes"
                icon={KeyRound}
                variant="outline"
                onPress={() => go({ kind: "newCodes" })}
              />
              <Button
                label="Turn off"
                icon={ShieldOff}
                variant="ghost"
                onPress={() => go({ kind: "off" })}
              />
            </>
          )}

          {view.kind === "newCodes" && (
            <>
              <Text variant="meta" tone="ink2">
                Your old recovery codes will stop working.
              </Text>
              <CodeField value={code} onChange={setCode} />
              {error && <Banner>{error}</Banner>}
              <Button
                label="Make new codes"
                icon={KeyRound}
                loading={busy}
                onPress={() =>
                  run(async () => {
                    if (!code.trim())
                      return setError(
                        "Enter the code from your authenticator app.",
                      );
                    const r = await post<{ codes: string[] }>({
                      action: "codes",
                      code: code.trim(),
                    });
                    go({ kind: "codes", codes: r.codes });
                    void refresh(); // the count of recovery codes left changed
                  })
                }
              />
              <Button
                label="Cancel"
                variant="ghost"
                onPress={() => go({ kind: "idle" })}
              />
            </>
          )}

          {view.kind === "off" && (
            <>
              <Text variant="meta" tone="ink2">
                After this, your password alone signs you in. Remove the account
                from the authenticator app afterwards.
              </Text>
              <Field
                label="Your password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoComplete="current-password"
              />
              <CodeField value={code} onChange={setCode} />
              {error && <Banner>{error}</Banner>}
              <Button
                label="Turn off two-step sign-in"
                icon={ShieldOff}
                variant="destructive"
                loading={busy}
                onPress={() =>
                  run(async () => {
                    if (!password) return setError("Enter your password.");
                    if (!code.trim())
                      return setError(
                        "Enter the code from your authenticator app.",
                      );
                    const r = await post<{ message: string }>({
                      action: "off",
                      password,
                      code: code.trim(),
                    });
                    go({ kind: "idle" });
                    await refresh();
                    Alert.alert("Two-step sign-in is off", r.message);
                  })
                }
              />
              <Button
                label="Cancel"
                variant="ghost"
                onPress={() => go({ kind: "idle" })}
              />
            </>
          )}
        </Card>
      ) : null}
    </Screen>
  );
}

function Step({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children?: React.ReactNode;
}) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View
        style={{
          width: 28,
          height: 28,
          borderRadius: 14,
          backgroundColor: t.brand,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text variant="caption" tone="brandFg">
          {n}
        </Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="strong">{title}</Text>
        {children ? (
          <Text variant="meta" tone="ink2">
            {children}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function CodeField({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <Field
      label="Code from your authenticator app"
      hint="Lost your phone? A recovery code works here too."
      value={value}
      onChangeText={onChange}
      autoCapitalize="none"
      autoCorrect={false}
      maxLength={20}
      autoComplete="one-time-code"
      textContentType="oneTimeCode"
    />
  );
}
