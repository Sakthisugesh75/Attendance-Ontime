import type { Tabs } from "expo-router";
import { CalendarDays, House, Inbox, Menu, type LucideIcon } from "lucide-react-native";
import type { ComponentProps } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "@/components/ui/text";
import { radius, useTheme } from "@/lib/theme";

type DockProps = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];

const ICONS: Record<string, LucideIcon> = { index: House, attendance: CalendarDays, requests: Inbox, more: Menu };

/**
 * The phone's floating glass dock (DESIGN.md v4): 48px circles, the active one ink. The names are
 * kept for screen readers; a small badge dot marks unread items on "More".
 */
export function Dock({ state, descriptors, navigateToTab, badge }: DockProps & { badge?: Record<string, boolean> }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: insets.bottom + 12, alignItems: "center" }}>
      <View
        accessibilityRole="tablist"
        style={{
          flexDirection: "row",
          gap: 10,
          padding: 8,
          borderRadius: radius.pill,
          backgroundColor: t.glass,
          borderWidth: 1,
          borderColor: t.glassEdge,
          shadowColor: t.shadow,
          shadowOpacity: 0.3,
          shadowRadius: 20,
          shadowOffset: { width: 0, height: 10 },
          elevation: 8,
        }}
      >
        {state.routes.map((route, i) => {
          const options = descriptors[route.key]!.options as { title?: string; href?: unknown };
          if (options.href === null) return null;
          const focused = state.index === i;
          const Icon = ICONS[route.name] ?? House;
          const label = options.title ?? route.name;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: focused }}
              onPress={() => !focused && navigateToTab(route.key)}
              style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: focused ? t.brand : t.glass }}
            >
              <Icon size={22} color={focused ? t.brandFg : t.ink2} />
              {badge?.[route.name] && <View style={{ position: "absolute", top: 9, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: t.danger }} />}
              <Text style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 }}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
