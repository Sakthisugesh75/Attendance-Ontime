import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";

const KEY = "biometric_unlock";

/** The phone has a fingerprint / face sensor with something enrolled. */
export async function biometricsReady(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

export const biometricUnlockOn = async () => (await SecureStore.getItemAsync(KEY)) === "1";
export const setBiometricUnlock = (on: boolean) => (on ? SecureStore.setItemAsync(KEY, "1") : SecureStore.deleteItemAsync(KEY));

/**
 * Asks for the fingerprint (or the phone's PIN / pattern as a fallback). A phone with a PIN but no
 * fingerprint enrolled asks for the PIN. Only a phone with no screen lock at all passes straight
 * through (there is nothing to ask for); the server's rules still apply to every punch.
 */
export async function confirmIdentity(promptMessage: string): Promise<{ ok: true } | { ok: false; message: string | null }> {
  let level = LocalAuthentication.SecurityLevel.NONE;
  try {
    level = await LocalAuthentication.getEnrolledLevelAsync();
  } catch {
    // Treated as no screen lock
  }
  if (level === LocalAuthentication.SecurityLevel.NONE) return { ok: true };
  const r = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: "Cancel", disableDeviceFallback: false });
  if (r.success) return { ok: true };
  if (r.error === "user_cancel" || r.error === "system_cancel" || r.error === "app_cancel") return { ok: false, message: null };
  if (r.error === "lockout") return { ok: false, message: "Too many tries. Unlock your phone with its PIN, then try again." };
  return { ok: false, message: "That didn't match. Try again." };
}
