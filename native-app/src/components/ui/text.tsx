import { Text as RNText, type TextProps, type TextStyle } from "react-native";
import { font, useTheme } from "@/lib/theme";

/**
 * Outfit text in the app's type scale. Numbers are always tabular so times line up.
 * Mobile floor is 13px (DESIGN.md §3.2).
 */
const VARIANTS = {
  hero: { fontSize: 44, lineHeight: 50, fontFamily: font.light, letterSpacing: -1.6 },
  display: { fontSize: 32, lineHeight: 38, fontFamily: font.light, letterSpacing: -1.2 },
  title: { fontSize: 22, lineHeight: 28, fontFamily: font.medium },
  section: { fontSize: 18, lineHeight: 24, fontFamily: font.medium },
  body: { fontSize: 16, lineHeight: 24, fontFamily: font.regular },
  strong: { fontSize: 16, lineHeight: 24, fontFamily: font.medium },
  meta: { fontSize: 14, lineHeight: 20, fontFamily: font.medium },
  caption: { fontSize: 13, lineHeight: 18, fontFamily: font.medium },
} satisfies Record<string, TextStyle>;

export type TextVariant = keyof typeof VARIANTS;

export function Text({ variant = "body", tone = "ink", style, ...rest }: TextProps & { variant?: TextVariant; tone?: "ink" | "ink2" | "ink3" | "danger" | "brandFg" | "onButter" }) {
  const t = useTheme();
  return <RNText {...rest} maxFontSizeMultiplier={1.6} style={[VARIANTS[variant], { color: t[tone], fontVariant: ["tabular-nums"] }, style]} />;
}
