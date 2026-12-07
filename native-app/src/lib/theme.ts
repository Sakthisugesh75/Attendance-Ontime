import { useColorScheme } from "react-native";

/**
 * DESIGN.md v4 "Glass" tokens (app/styles/design-tokens.css), light and dark. Use only these.
 * Glass in the app: cards are the translucent surface over the canvas lights, with the white edge.
 */
const light = {
  brand: "#151410",
  brandFg: "#FFFFFF",
  butter: "#F7CF6B",
  onButter: "#3B2A00",
  brandSubtle: "rgba(247, 207, 107, 0.28)",
  canvas: "#F5ECD6",
  glow1: "#FFD66B",
  glow2: "#FFBE98",
  glow3: "#BFE6D4",
  surface: "rgba(255, 255, 255, 0.6)",
  glass: "rgba(255, 255, 255, 0.78)",
  glassEdge: "rgba(255, 255, 255, 0.9)",
  raised: "#FFFDF8",
  sunken: "#F6EFDF",
  border: "rgba(21, 20, 16, 0.09)",
  borderStrong: "#8D8676",
  ink: "#151410",
  ink2: "#4F4B42",
  ink3: "#6E6858",
  inkDisabled: "#B3AD9E",
  danger: "#C81E1E",
  dangerSubtle: "#FDE8E8",
  success: "#1A8C4B",
  warning: "#B07D00",
  overlay: "rgba(40, 30, 10, 0.32)",
  shadow: "rgba(120, 88, 30, 0.38)",
  st: {
    present: { tint: "#E3F5E9", fg: "#14532D", solid: "#1A8C4B" },
    absent: { tint: "#FDE8E8", fg: "#9B1C1C", solid: "#DC2626" },
    late: { tint: "#FEF3D6", fg: "#7A4A00", solid: "#C47F00" },
    halfday: { tint: "#FFEBDD", fg: "#8A3A00", solid: "#EA6A0A" },
    leave: { tint: "#DDF4F3", fg: "#0F5757", solid: "#0E9494" },
    holiday: { tint: "#E1F0FD", fg: "#0B4A7A", solid: "#2F8FDB" },
    weeklyoff: { tint: "#EFECE4", fg: "#4F4B42", solid: "#8D8676" },
    pending: { tint: "#F6E9F7", fg: "#6B2170", solid: "#B0459F" },
  },
};

export type Theme = typeof light;
export type StatusTone = keyof Theme["st"];

const dark: Theme = {
  brand: "#F6F1E6",
  brandFg: "#15130F",
  butter: "#F7CF6B",
  onButter: "#2E2100",
  brandSubtle: "rgba(247, 207, 107, 0.16)",
  canvas: "#15130F",
  glow1: "#6B5114",
  glow2: "#5A2F1F",
  glow3: "#17463A",
  surface: "rgba(40, 36, 30, 0.58)",
  glass: "rgba(52, 47, 39, 0.72)",
  glassEdge: "rgba(255, 255, 255, 0.08)",
  raised: "#2B2720",
  sunken: "#24211B",
  border: "rgba(255, 255, 255, 0.08)",
  borderStrong: "#7D7564",
  ink: "#F6F1E6",
  ink2: "#CDC5B3",
  ink3: "#A0977F",
  inkDisabled: "#5E574A",
  danger: "#F87171",
  dangerSubtle: "#3A1517",
  success: "#46D08A",
  warning: "#F2B21B",
  overlay: "rgba(0, 0, 0, 0.55)",
  shadow: "rgba(0, 0, 0, 0.75)",
  st: {
    present: { tint: "#12321F", fg: "#86E5A9", solid: "#46D08A" },
    absent: { tint: "#3A1517", fg: "#FCA5A5", solid: "#F26A6A" },
    late: { tint: "#352708", fg: "#F8CF62", solid: "#F3B53F" },
    halfday: { tint: "#3A1F0C", fg: "#FDBA8C", solid: "#F7873A" },
    leave: { tint: "#0F3131", fg: "#7ADBD8", solid: "#3CC6C4" },
    holiday: { tint: "#0E2A42", fg: "#8CC8F5", solid: "#4AA8EE" },
    weeklyoff: { tint: "#2A2620", fg: "#C2BAA8", solid: "#857D6B" },
    pending: { tint: "#33173A", fg: "#E9AEEA", solid: "#D06BCB" },
  },
};

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

/** Outfit faces (loaded in the root layout). Headings 500, big numbers light 300. */
export const font = {
  light: "Outfit_300Light",
  regular: "Outfit_400Regular",
  medium: "Outfit_500Medium",
  semibold: "Outfit_600SemiBold",
  bold: "Outfit_700Bold",
};

/** 4px spacing scale (DESIGN.md §5.1) */
export const space = { 1: 2, 2: 4, 3: 6, 4: 8, 5: 12, 6: 16, 7: 20, 8: 24, 9: 32, 10: 40, 11: 48, 12: 64 } as const;
/** Cards 28, tiles 22, textareas 20, pills full */
export const radius = { card: 28, tile: 22, textarea: 20, sm: 12, pill: 999 } as const;
