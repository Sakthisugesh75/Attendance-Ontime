import { Fingerprint } from "lucide-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/misc";
import { Canvas } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { useAuth } from "@/lib/auth";

/** Fingerprint unlock (on at the person's choice). Asks once on its own, then on the button. */
export function LockScreen() {
  const { unlock, signOut } = useAuth();
  const insets = useSafeAreaInsets();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setError(await unlock());
    setBusy(false);
  };
  // Ask once on its own when the screen opens.
  useEffect(() => {
    unlock().then(setError);
  }, [unlock]);
  return (
    <View style={{ flex: 1, padding: 24, paddingTop: insets.top + 80, paddingBottom: insets.bottom + 24, justifyContent: "space-between" }}>
      <Canvas />
      <View style={{ alignItems: "center", gap: 16 }}>
        <BrandMark />
        <Text variant="title">Attendance Desk is locked</Text>
        <Text variant="meta" tone="ink2" style={{ textAlign: "center" }}>
          {"Use your fingerprint or your phone's screen lock to open it."}
        </Text>
      </View>
      <View style={{ gap: 12 }}>
        {error && <Banner>{error}</Banner>}
        <Button label="Unlock" icon={Fingerprint} onPress={go} loading={busy} />
        <Button label="Sign out" variant="ghost" onPress={signOut} />
      </View>
    </View>
  );
}
