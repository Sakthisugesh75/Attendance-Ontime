import { memo, type ReactNode } from "react";
import { RefreshControl, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { useTheme } from "@/lib/theme";

/**
 * The warm canvas with its three soft lights (the only gradients the design allows).
 * Memoised: it depends only on the theme, so a screen's state changes don't redraw it.
 */
export const Canvas = memo(function Canvas() {
  const t = useTheme();
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id="g1" cx="12%" cy="4%" r="60%">
            <Stop offset="0" stopColor={t.glow1} stopOpacity={0.75} />
            <Stop offset="1" stopColor={t.glow1} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="g2" cx="96%" cy="22%" r="55%">
            <Stop offset="0" stopColor={t.glow2} stopOpacity={0.55} />
            <Stop offset="1" stopColor={t.glow2} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="g3" cx="40%" cy="100%" r="60%">
            <Stop offset="0" stopColor={t.glow3} stopOpacity={0.6} />
            <Stop offset="1" stopColor={t.glow3} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={t.canvas} />
        <Rect width="100%" height="100%" fill="url(#g1)" />
        <Rect width="100%" height="100%" fill="url(#g2)" />
        <Rect width="100%" height="100%" fill="url(#g3)" />
      </Svg>
    </View>
  );
});

/**
 * A scrolling page on the canvas, padded for the status bar and the floating dock.
 * `onRefresh` adds pull-to-refresh.
 */
export function Screen({ children, refreshing = false, onRefresh, dock = true, style }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void; dock?: boolean; style?: ViewStyle }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Canvas />
      <ScrollView
        contentContainerStyle={[{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + (dock ? 112 : 24), paddingHorizontal: 16, gap: 16 }, style]}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.ink} colors={[t.ink]} progressBackgroundColor={t.raised} /> : undefined}
      >
        {children}
      </ScrollView>
    </View>
  );
}
