import { Clock3 } from "lucide-react-native";
import { View } from "react-native";
import { useTheme } from "@/lib/theme";

/** The app mark: a white clock on the ink tile (same as the website's icon). */
export function BrandMark({ size = 64 }: { size?: number }) {
  const t = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: t.brand, alignItems: "center", justifyContent: "center" }}>
      <Clock3 size={size * 0.56} color={t.brandFg} strokeWidth={2.25} />
    </View>
  );
}
