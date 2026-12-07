import * as Application from "expo-application";
import * as Crypto from "expo-crypto";
import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * Who this phone is, for the server's one-phone-per-employee rule. On Android the install id is
 * the Android ID (stays the same if the app is reinstalled, differs per phone and per signing key);
 * elsewhere a random id kept in secure storage.
 */
const INSTALL_KEY = "install_id";

export async function installId(): Promise<string> {
  if (Platform.OS === "android") {
    const id = Application.getAndroidId();
    if (id && /^[A-Za-z0-9]{8,}$/.test(id)) return `android-${id}`.slice(0, 64).padEnd(16, "0");
  }
  const saved = await SecureStore.getItemAsync(INSTALL_KEY);
  if (saved) return saved;
  const made = `install-${Crypto.randomUUID()}`;
  await SecureStore.setItemAsync(INSTALL_KEY, made);
  return made;
}

export async function deviceInfo() {
  return {
    installId: await installId(),
    platform: (Platform.OS === "ios" ? "ios" : "android") as "android" | "ios",
    model: [Device.manufacturer, Device.modelName].filter(Boolean).join(" ").slice(0, 60) || null,
    os: `${Platform.OS === "ios" ? "iOS" : "Android"} ${Device.osVersion ?? ""}`.trim().slice(0, 40),
    appVersion: Application.nativeApplicationVersion ?? "1.0.0",
  };
}
