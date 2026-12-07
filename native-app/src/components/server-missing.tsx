import { View } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";
import { Canvas } from "@/components/ui/screen";
import { EmptyState } from "@/components/ui/misc";

/** A build made without the company's https address: say so instead of failing quietly. */
export function ServerMissing() {
  useEffect(() => SplashScreen.hide(), []);
  return (
    <View style={{ flex: 1, justifyContent: "center", padding: 24 }}>
      <Canvas />
      <EmptyState art="zzz" title="This app isn't set up yet">
        {"It was built without your company's secure (https) address. Ask HR for the right app."}
      </EmptyState>
    </View>
  );
}
