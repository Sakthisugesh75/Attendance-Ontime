import { requireOptionalNativeModule } from "expo";

/** The phone's hardware signing key (Android Keystore). See android/…/DeviceKeyModule.kt. */
interface DeviceKeyNative {
  createKeyAsync(challengeBase64Url: string): Promise<string>;
  signAsync(payload: string): Promise<string>;
  hasKeyAsync(): Promise<boolean>;
  deleteKeyAsync(): Promise<void>;
}

/** null where the module isn't built in (iOS for now, Expo Go). */
export const DeviceKeyModule = requireOptionalNativeModule<DeviceKeyNative>("DeviceKey");
