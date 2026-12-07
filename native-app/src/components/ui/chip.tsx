import type { LucideIcon } from "lucide-react-native";
import { View, type ViewStyle } from "react-native";
import { radius, useTheme, type StatusTone } from "@/lib/theme";
import { Text } from "./text";

/** Status pill: icon + word on the status tint (never colour alone). Pending is dashed. */
export function Chip({ label, icon: Icon, tone, dashed, style }: { label: string; icon?: LucideIcon; tone?: StatusTone | null; dashed?: boolean; style?: ViewStyle }) {
  const t = useTheme();
  const c = tone ? t.st[tone] : { tint: t.sunken, fg: t.ink3, solid: t.borderStrong };
  return (
    <View
      style={[
        { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", minHeight: 28, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: c.tint },
        dashed && { borderWidth: 1, borderStyle: "dashed", borderColor: c.solid },
        style,
      ]}
    >
      {Icon && <Icon size={14} color={c.fg} />}
      <Text variant="caption" style={{ color: c.fg }}>
        {label}
      </Text>
    </View>
  );
}

/** Neutral glass chip (context: "On office Wi-Fi", "Selfie needed"). */
export function GlassChip({ label, icon: Icon }: { label: string; icon?: LucideIcon }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: 28, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: t.glass, borderWidth: 1, borderColor: t.border }}>
      {Icon && <Icon size={14} color={t.ink2} />}
      <Text variant="caption" tone="ink2">
        {label}
      </Text>
    </View>
  );
}
