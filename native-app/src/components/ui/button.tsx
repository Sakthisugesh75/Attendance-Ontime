import type { LucideIcon } from "lucide-react-native";
import { ActivityIndicator, Pressable, View, type ViewStyle } from "react-native";
import { font, radius, useTheme } from "@/lib/theme";
import { Text } from "./text";

/**
 * Pill buttons (DESIGN.md v4): default = ink (one per screen), mint = butter (Approve / yes),
 * outline / soft = glass, ghost, destructive. 48px tall on the phone; loading keeps the width.
 */
type Variant = "default" | "mint" | "outline" | "ghost" | "destructive";

export function Button({
  label,
  onPress,
  variant = "default",
  icon: Icon,
  loading = false,
  disabled = false,
  size = "lg",
  style,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  variant?: Variant;
  icon?: LucideIcon;
  loading?: boolean;
  disabled?: boolean;
  size?: "lg" | "md";
  style?: ViewStyle;
  accessibilityLabel?: string;
}) {
  const t = useTheme();
  const colors: Record<Variant, { bg: string; fg: string; border?: string }> = {
    default: { bg: t.brand, fg: t.brandFg },
    mint: { bg: t.butter, fg: t.onButter },
    outline: { bg: t.glass, fg: t.ink, border: t.border },
    ghost: { bg: "transparent", fg: t.ink2 },
    destructive: { bg: t.danger, fg: "#FFFFFF" },
  };
  const off = disabled && !loading;
  const c = off ? { bg: t.sunken, fg: t.inkDisabled } : colors[variant];
  return (
    <Pressable
      onPress={loading || disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: off, busy: loading }}
      hitSlop={size === "md" ? 4 : 0}
      style={({ pressed }) => [
        {
          minHeight: size === "lg" ? 48 : 40,
          paddingHorizontal: size === "lg" ? 22 : 16,
          borderRadius: radius.pill,
          backgroundColor: c.bg,
          borderWidth: c.border ? 1 : 0,
          borderColor: c.border,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          transform: [{ translateY: pressed && !off ? 1 : 0 }],
          opacity: pressed && !off ? 0.92 : 1,
        },
        style,
      ]}
    >
      <View style={{ width: Icon || loading ? 18 : 0, alignItems: "center" }}>{loading ? <ActivityIndicator size="small" color={c.fg} /> : Icon ? <Icon size={18} color={c.fg} /> : null}</View>
      <Text variant={size === "lg" ? "strong" : "meta"} style={{ color: c.fg, fontFamily: font.medium }}>
        {label}
      </Text>
    </Pressable>
  );
}
