import { Tabs } from "expo-router";
import { Dock } from "@/components/dock";
import { useMe, useNotifications } from "@/lib/queries";
import { useTheme } from "@/lib/theme";

export const unstable_settings = { anchor: "index" };

/** Today · Attendance · Requests · More. Attendance and Requests need an employee record. */
export default function TabsLayout() {
  const t = useTheme();
  const me = useMe();
  const notes = useNotifications();
  const employee = me.data ? !!me.data.user.employeeId : true;
  return (
    <Tabs screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: t.canvas } }} tabBar={(props) => <Dock {...props} badge={{ more: (notes.data?.unread ?? 0) > 0 }} />}>
      <Tabs.Screen name="index" options={{ title: "Today" }} />
      <Tabs.Screen name="attendance" options={{ title: "Attendance", href: employee ? undefined : null }} />
      <Tabs.Screen name="requests" options={{ title: "Requests", href: employee ? undefined : null }} />
      <Tabs.Screen name="more" options={{ title: "More" }} />
    </Tabs>
  );
}
