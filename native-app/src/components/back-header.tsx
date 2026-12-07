import { useRouter } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import { radius, useTheme } from "@/lib/theme";

/** Title row for pushed screens: a 44px glass back button and the title. */
export function BackHeader({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  const router = useRouter();
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        accessibilityRole="button"
        accessibilityLabel="Back"
        style={{ width: 44, height: 44, borderRadius: radius.pill, backgroundColor: t.glass, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: t.border }}
      >
        <ChevronLeft size={22} color={t.ink} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text variant="title" accessibilityRole="header" numberOfLines={1}>
          {title}
        </Text>
        {sub ? (
          <Text variant="caption" tone="ink3">
            {sub}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}
