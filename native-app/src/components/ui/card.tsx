import type { ReactNode } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import { radius, useTheme } from "@/lib/theme";

/** Glass card: translucent surface, white edge, soft warm shadow (shadow-card). */
export function Card({ children, style, onPress, accessibilityLabel }: { children: ReactNode; style?: ViewStyle | ViewStyle[]; onPress?: () => void; accessibilityLabel?: string }) {
  const t = useTheme();
  const base: ViewStyle = {
    backgroundColor: t.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: t.glassEdge,
    padding: 20,
    gap: 12,
    shadowColor: t.shadow,
    shadowOpacity: 0.25,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 2,
  };
  if (!onPress) return <View style={[base, style as ViewStyle]}>{children}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} style={({ pressed }) => [base, style as ViewStyle, pressed && { transform: [{ scale: 0.99 }] }]}>
      {children}
    </Pressable>
  );
}

/** Inner tile (rounded-lg, glass-2). */
export function Tile({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return <View style={[{ backgroundColor: t.glass, borderRadius: radius.tile, padding: 14, gap: 4 }, style]}>{children}</View>;
}
