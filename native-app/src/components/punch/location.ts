import * as Location from "expo-location";

export type Fix = { lat: number; lng: number; accuracy: number; mocked: boolean };

/**
 * The phone's location for a punch. Errors are plain sentences for the person; the server makes
 * the decision (an approved WFH or the office Wi-Fi can still let a punch through).
 */
export async function currentFix(): Promise<{ ok: true; fix: Fix } | { ok: false; message: string }> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (!perm.granted) {
    return {
      ok: false,
      message: perm.canAskAgain ? "Allow location so the app can confirm you're at the office." : "Location is turned off for this app. Turn it on in Settings → Apps → Attendance Desk → Permissions.",
    };
  }
  if (!(await Location.hasServicesEnabledAsync())) return { ok: false, message: "Turn on your phone's location (GPS), then try again." };
  try {
    const p = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 20_000)),
    ]);
    return { ok: true, fix: { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? 9999, mocked: !!p.mocked } };
  } catch {
    return { ok: false, message: "Couldn't find your location. Step near a window or outside and try again." };
  }
}
