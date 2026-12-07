import { useState } from "react";
import { View } from "react-native";
import Svg, { Defs, Line, LinearGradient, Pattern, Rect, Stop } from "react-native-svg";
import { Illustration, type ArtName } from "@/components/ui/illustration";
import { Text } from "@/components/ui/text";
import { useTheme } from "@/lib/theme";

/**
 * The working day as a strip (DESIGN.md v4): the shift window (glass, dashed), the grace period,
 * late minutes hatched amber, worked time filled butter → amber, an ink "now" line, and the art
 * standing at "now" (or at the punch-out once the day is closed).
 */
export function DayStrip({
  shiftStart,
  shiftEnd,
  lateMark,
  inMin,
  outMin,
  nowMin,
  late,
  progress,
  art,
}: {
  shiftStart: number | null;
  shiftEnd: number | null;
  lateMark: number | null;
  inMin: number | null;
  outMin: number | null;
  nowMin: number;
  late: boolean;
  progress: number;
  art: ArtName;
}) {
  const t = useTheme();
  const [w, setW] = useState(0);
  const lo = Math.min(shiftStart ?? 9 * 60, inMin ?? Infinity);
  const hi = Math.max(shiftEnd ?? 18 * 60, outMin ?? 0, nowMin);
  const start = Math.max(0, Math.floor((lo - 60) / 120) * 120);
  const end = Math.min(24 * 60, Math.max(start + 8 * 60, Math.ceil((hi + 60) / 120) * 120));
  const x = (m: number) => (Math.min(1, Math.max(0, (m - start) / (end - start))) * w);
  const ticks: number[] = [];
  for (let m = start; m <= end; m += 120) ticks.push(m);
  const until = outMin ?? nowMin;
  const artAt = outMin ?? nowMin;
  const H = 40;
  const hour = (m: number) => `${(Math.floor(m / 60) % 12) || 12}${m < 720 ? "a" : "p"}`;

  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Hours worked today"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={{ paddingTop: 48 }}
    >
      {w > 0 && (
        <>
          <View style={{ position: "absolute", top: 0, left: Math.min(w - 46, Math.max(0, x(artAt) - 23)) }} importantForAccessibility="no-hide-descendants">
            <Illustration name={art} size={46} />
          </View>
          <Svg width={w} height={H}>
            <Defs>
              <LinearGradient id="fill" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={t.butter} />
                <Stop offset="1" stopColor={t.st.late.solid} />
              </LinearGradient>
              <Pattern id="hatch" width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                <Line x1={0} y1={0} x2={0} y2={6} stroke={t.st.late.solid} strokeWidth={3} />
              </Pattern>
            </Defs>
            <Rect x={0} y={0} width={w} height={H} rx={H / 2} fill={t.ink} fillOpacity={0.07} />
            {shiftStart !== null && shiftEnd !== null && (
              <Rect x={x(shiftStart)} y={4} width={Math.max(0, x(shiftEnd) - x(shiftStart))} height={H - 8} rx={(H - 8) / 2} fill={t.glass} stroke={t.borderStrong} strokeOpacity={0.5} strokeDasharray="4 3" />
            )}
            {shiftStart !== null && lateMark !== null && lateMark > shiftStart && (
              <Rect x={x(shiftStart)} y={4} width={Math.max(0, x(lateMark) - x(shiftStart))} height={H - 8} fill={t.st.present.tint} fillOpacity={0.8} />
            )}
            {late && inMin !== null && shiftStart !== null && <Rect x={x(shiftStart)} y={11} width={Math.max(0, x(inMin) - x(shiftStart))} height={H - 22} fill="url(#hatch)" opacity={0.6} />}
            {inMin !== null && (
              <Rect x={x(inMin)} y={9} width={Math.max(6, x(Math.max(until, inMin + 3)) - x(inMin))} height={H - 18} rx={(H - 18) / 2} fill="url(#fill)" />
            )}
            {!outMin && nowMin >= start && nowMin <= end && <Rect x={x(nowMin) - 1} y={4} width={2} height={H - 8} rx={1} fill={t.ink} />}
          </Svg>
          <View style={{ height: 18, marginTop: 6 }} importantForAccessibility="no-hide-descendants">
            {ticks.map((m, i) => (
              <Text
                key={m}
                variant="caption"
                tone="ink3"
                style={{ position: "absolute", fontSize: 12, left: i === ticks.length - 1 ? undefined : Math.max(0, x(m) - (i === 0 ? 0 : 12)), right: i === ticks.length - 1 ? 0 : undefined }}
              >
                {hour(m)}
              </Text>
            ))}
          </View>
        </>
      )}
    </View>
  );
}
