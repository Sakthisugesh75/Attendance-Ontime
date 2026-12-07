import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";
import { Linking, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Canvas } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { serverUrl } from "@/lib/config";

/** A full-screen message with one way forward (a crash, or an app too old for the server). */
function Problem({ title, body, action }: { title: string; body: string; action: { label: string; onPress: () => void } }) {
  useEffect(() => void SplashScreen.hide(), []);
  return (
    <View style={{ flex: 1, justifyContent: "center", padding: 24, gap: 12 }}>
      <Canvas />
      <Text variant="title" style={{ textAlign: "center" }} accessibilityRole="header">
        {title}
      </Text>
      <Text variant="body" tone="ink2" style={{ textAlign: "center" }}>
        {body}
      </Text>
      <Button label={action.label} onPress={action.onPress} style={{ marginTop: 8 }} />
    </View>
  );
}

export function Crashed({ retry }: { retry: () => void }) {
  return <Problem title="Something went wrong" body="The app hit a problem and the screen couldn't open. It has been reported. Try again; your punches and requests are safe on the server." action={{ label: "Try again", onPress: retry }} />;
}

export function UpdateRequired({ message }: { message: string }) {
  // The website's app page has the download (and says what to do on a Play Store install).
  return <Problem title="Update the app" body={message} action={{ label: "Get the new version", onPress: () => void Linking.openURL(serverUrl("/app")) }} />;
}
