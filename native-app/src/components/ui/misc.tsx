import { CircleAlert, Eye, EyeOff, Info } from "lucide-react-native";
import { useState, type ComponentRef, type ReactNode, type Ref } from "react";
import {
  ActivityIndicator,
  Pressable,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { font, radius, useTheme } from "@/lib/theme";
import { Button } from "./button";
import { Illustration, type ArtName } from "./illustration";
import { Text } from "./text";

/** Inline error or note (never only a toast for punches and approvals). */
export function Banner({
  tone = "danger",
  children,
}: {
  tone?: "danger" | "info";
  children: ReactNode;
}) {
  const t = useTheme();
  const danger = tone === "danger";
  const Icon = danger ? CircleAlert : Info;
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: "row",
        gap: 10,
        padding: 12,
        borderRadius: radius.sm + 4,
        backgroundColor: danger ? t.dangerSubtle : t.glass,
      }}
    >
      <Icon
        size={18}
        color={danger ? t.danger : t.ink2}
        style={{ marginTop: 2 }}
      />
      <Text
        variant="meta"
        style={{ flex: 1, color: danger ? t.danger : t.ink2 }}
      >
        {children}
      </Text>
    </View>
  );
}

/** Friendly empty state: art, title, one line of help, at most one action. */
export function EmptyState({
  art,
  title,
  children,
  action,
}: {
  art: ArtName;
  title: string;
  children?: ReactNode;
  action?: { label: string; onPress: () => void };
}) {
  return (
    <View style={{ alignItems: "center", paddingVertical: 24, gap: 8 }}>
      <Illustration name={art} size={72} />
      <Text variant="section" style={{ textAlign: "center" }}>
        {title}
      </Text>
      {children ? (
        <Text
          variant="meta"
          tone="ink2"
          style={{ textAlign: "center", maxWidth: 300 }}
        >
          {children}
        </Text>
      ) : null}
      {action && (
        <Button
          label={action.label}
          onPress={action.onPress}
          variant="outline"
          style={{ marginTop: 8 }}
        />
      )}
    </View>
  );
}

/** Loading region (a skeleton-sized spinner, centred). */
export function Loading({ height = 160 }: { height?: number }) {
  const t = useTheme();
  return (
    <View
      style={{ height, alignItems: "center", justifyContent: "center" }}
      accessibilityLabel="Loading"
    >
      <ActivityIndicator color={t.ink3} />
    </View>
  );
}

/** Labelled pill input, 48px, 16px text (no zoom), error under it. */
/** A labelled input. Password fields (secureTextEntry) get an eye button to show what was typed. */
export function Field({
  label,
  error,
  hint,
  multiline,
  ref,
  secureTextEntry,
  ...input
}: TextInputProps & {
  label: string;
  error?: string | null;
  hint?: string;
  ref?: Ref<ComponentRef<typeof TextInput>>;
}) {
  const t = useTheme();
  const [shown, setShown] = useState(false);
  const EyeIcon = shown ? EyeOff : Eye;
  return (
    <View style={{ gap: 6 }}>
      <Text variant="meta" tone="ink2">
        {label}
      </Text>
      <View style={{ justifyContent: "center" }}>
        <TextInput
          ref={ref}
          {...input}
          secureTextEntry={secureTextEntry && !shown}
          multiline={multiline}
          accessibilityLabel={label}
          placeholderTextColor={t.ink3}
          style={{
            minHeight: multiline ? 96 : 48,
            paddingLeft: 18,
            paddingRight: secureTextEntry ? 52 : 18,
            paddingVertical: multiline ? 12 : 0,
            borderRadius: multiline ? radius.textarea : radius.pill,
            backgroundColor: t.glass,
            borderWidth: 1,
            borderColor: error ? t.danger : t.border,
            color: t.ink,
            fontSize: 16,
            fontFamily: font.regular,
            textAlignVertical: multiline ? "top" : "center",
          }}
        />
        {secureTextEntry && (
          <Pressable
            onPress={() => setShown((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={shown ? "Hide password" : "Show password"}
            hitSlop={4}
            style={({ pressed }) => ({
              position: "absolute",
              right: 4,
              width: 44,
              height: 44,
              borderRadius: radius.pill,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <EyeIcon size={20} color={t.ink3} />
          </Pressable>
        )}
      </View>
      {error ? (
        <Text variant="caption" tone="danger">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" tone="ink3">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

/** Page heading with an optional line under it. */
export function Heading({
  title,
  sub,
  right,
}: {
  title: string;
  sub?: string;
  right?: ReactNode;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ flex: 1 }}>
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
        {sub ? (
          <Text variant="meta" tone="ink3">
            {sub}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}
