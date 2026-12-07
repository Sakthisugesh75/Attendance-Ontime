import * as Haptics from "expo-haptics";
import { ChevronsRight, type LucideIcon } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, PanResponder, View } from "react-native";
import { Text } from "@/components/ui/text";
import { font, radius, useTheme } from "@/lib/theme";

const KNOB = 56;
const DONE_AT = 0.9;

/**
 * Slide-to-punch (DESIGN.md v4): an ink track with a butter knob. Sliding to the end punches, so
 * a pocket tap never does. Screen readers get a plain button with the same name ("Punch in"),
 * activated by double-tap.
 */
export function SlideToPunch({ label, icon: Icon, busy, onComplete }: { label: string; icon: LucideIcon; busy: boolean; onComplete: () => void }) {
  const t = useTheme();
  const [width, setWidth] = useState(0);
  const [hint, setHint] = useState("");
  const [x] = useState(() => new Animated.Value(0));
  // The gesture handlers read the latest props through this (they are created once).
  const latest = useRef({ busy, max: 1, onComplete, label });
  useEffect(() => {
    latest.current = { busy, max: Math.max(1, width - KNOB - 8), onComplete, label };
  });

  // The handlers only read `latest` while a finger moves, never during render (standard PanResponder use).
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => !latest.current.busy,
      onMoveShouldSetPanResponder: (_, g) => !latest.current.busy && Math.abs(g.dx) > 4,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => setHint(""),
      onPanResponderMove: (_, g) => x.setValue(Math.min(latest.current.max, Math.max(0, g.dx))),
      onPanResponderRelease: (_, g) => {
        const { max } = latest.current;
        if (g.dx / max >= DONE_AT) {
          Animated.timing(x, { toValue: max, duration: 80, useNativeDriver: true }).start();
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          latest.current.onComplete();
        } else {
          Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
          if (g.dx > 12) setHint(`Slide all the way to ${latest.current.label.toLowerCase()}`);
        }
      },
      onPanResponderTerminate: () => Animated.spring(x, { toValue: 0, useNativeDriver: true }).start(),
    }),
  );

  // Snap back once the punch has finished (or failed).
  useEffect(() => {
    if (!busy) Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
  }, [busy, x]);

  const max = Math.max(1, width - KNOB - 8);
  const textOpacity = x.interpolate({ inputRange: [0, max * 0.6], outputRange: [1, 0], extrapolate: "clamp" });

  return (
    <View style={{ gap: 6 }}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint="Slide to confirm, or double-tap."
        accessibilityState={{ busy }}
        accessibilityActions={[{ name: "activate", label }]}
        onAccessibilityAction={(e) => e.nativeEvent.actionName === "activate" && !busy && onComplete()}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={{ height: KNOB + 8, borderRadius: radius.pill, backgroundColor: t.brand, justifyContent: "center", paddingHorizontal: 4 }}
      >
        <Animated.View style={{ position: "absolute", left: 0, right: 0, alignItems: "center", opacity: textOpacity }} pointerEvents="none">
          <Text variant="strong" style={{ color: t.brandFg, fontFamily: font.medium }}>
            {busy ? "Working…" : `Slide to ${label.toLowerCase()}`}
          </Text>
        </Animated.View>
        {!busy && (
          <View style={{ position: "absolute", right: 18 }} pointerEvents="none">
            <ChevronsRight size={22} color={t.brandFg} opacity={0.5} />
          </View>
        )}
        <Animated.View
          {...responder.panHandlers}
          style={{ width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: t.butter, alignItems: "center", justifyContent: "center", transform: [{ translateX: x }] }}
        >
          {busy ? <ActivityIndicator color={t.onButter} /> : <Icon size={24} color={t.onButter} />}
        </Animated.View>
      </View>
      {hint ? (
        <Text variant="caption" tone="ink3" style={{ textAlign: "center" }}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}
