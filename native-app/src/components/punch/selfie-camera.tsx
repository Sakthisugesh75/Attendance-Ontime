import { CameraView, useCameraPermissions } from "expo-camera";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Camera, X } from "lucide-react-native";
import { useRef, useState } from "react";
import { Linking, Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/misc";
import { Text } from "@/components/ui/text";
import { radius } from "@/lib/theme";

/**
 * Front camera for the punch selfie. The photo is shrunk to 480px wide JPEG (about 40 KB) before
 * it is sent, the size the server expects. Nothing is saved to the phone's gallery.
 */
export function SelfieCamera({ open, onCancel, onTaken }: { open: boolean; onCancel: () => void; onTaken: (dataUrl: string) => void }) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const take = async () => {
    if (!camera.current || busy) return;
    setBusy(true);
    setError(null);
    try {
      const photo = await camera.current.takePictureAsync({ quality: 0.8, shutterSound: false });
      const image = await ImageManipulator.manipulate(photo.uri).resize({ width: 480, height: null }).renderAsync();
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.7, base64: true });
      if (!saved.base64) throw new Error("no image");
      onTaken(`data:image/jpeg;base64,${saved.base64}`);
    } catch {
      setError("Couldn't take the photo. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={open} animationType="slide" onRequestClose={onCancel} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: "#000", paddingTop: insets.top, paddingBottom: insets.bottom + 16 }}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 8 }}>
          <Text variant="section" style={{ flex: 1, color: "#FFFFFF" }}>
            Take a selfie
          </Text>
          <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel="Close camera" hitSlop={12} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <X size={24} color="#FFFFFF" />
          </Pressable>
        </View>
        {!permission ? null : !permission.granted ? (
          <View style={{ flex: 1, justifyContent: "center", padding: 24, gap: 16 }}>
            <Text variant="body" style={{ color: "#FFFFFF", textAlign: "center" }}>
              Your company asks for a selfie with each punch. Allow the camera to continue.
            </Text>
            <Button label={permission.canAskAgain ? "Allow camera" : "Open settings"} variant="mint" onPress={() => (permission.canAskAgain ? requestPermission() : Linking.openSettings())} />
          </View>
        ) : (
          <>
            <View style={{ flex: 1, margin: 16, borderRadius: radius.card, overflow: "hidden" }}>
              <CameraView ref={camera} style={{ flex: 1 }} facing="front" mirror onCameraReady={() => setReady(true)} />
            </View>
            <View style={{ paddingHorizontal: 16, gap: 12 }}>
              {error && <Banner>{error}</Banner>}
              <Text variant="meta" style={{ color: "#FFFFFF", textAlign: "center" }}>
                Face the camera in good light.
              </Text>
              <Button label="Take photo" icon={Camera} variant="mint" loading={busy} disabled={!ready} onPress={take} />
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}
