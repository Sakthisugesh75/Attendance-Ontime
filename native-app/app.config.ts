import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Build-time settings. The server address comes from ATTENDANCE_API_URL (e.g.
 * https://attendance.example.com); release builds refuse anything but https (see src/lib/config.ts).
 * VERSION_CODE must go up by one for every Play Store upload.
 */
const apiUrl = (process.env.ATTENDANCE_API_URL ?? "http://10.0.2.2:6001").replace(/\/+$/, "");
// Same rule as src/lib/config.ts LOCAL_SERVER: http to this computer only (USB cable or emulator).
const localPreview = /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$/.test(apiUrl);
const versionCode = Number(process.env.VERSION_CODE ?? 1);
// Push notifications: Firebase's google-services.json for this app (Firebase console → Project
// settings → Your apps → Android, package as below). Without it the app builds and works, minus push.
const googleServices = process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json";
// eslint-disable-next-line @typescript-eslint/no-require-imports -- runs in Node at build time; the app has no Node types
const { existsSync } = require("fs") as { existsSync(path: string): boolean };
const hasFirebase = existsSync(googleServices);

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: process.env.APP_NAME ?? "Attendance Desk",
  slug: "attendance-desk",
  scheme: "attendancedesk",
  version: process.env.APP_VERSION ?? "1.0.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  ios: { supportsTablet: false, bundleIdentifier: process.env.APP_ID ?? "com.attendancedesk.app", config: { usesNonExemptEncryption: false } },
  android: {
    package: process.env.APP_ID ?? "com.attendancedesk.app",
    versionCode,
    adaptiveIcon: {
      backgroundColor: "#F5ECD6",
      foregroundImage: "./assets/android-icon-foreground.png",
      backgroundImage: "./assets/android-icon-background.png",
      monochromeImage: "./assets/android-icon-monochrome.png",
    },
    // Nothing is backed up to Google Drive: sign-in tokens must never move to another phone.
    allowBackup: false,
    softwareKeyboardLayoutMode: "resize",
    ...(hasFirebase && { googleServicesFile: googleServices }),
    predictiveBackGestureEnabled: false,
    // Only what the app uses: location while open, camera for selfies, fingerprint.
    blockedPermissions: [
      "android.permission.RECORD_AUDIO",
      "android.permission.ACCESS_BACKGROUND_LOCATION",
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
    ],
  },
  plugins: [
    "expo-router",
    ["expo-secure-store", { configureAndroidBackup: true, faceIDPermission: "Unlock Attendance Desk with Face ID." }],
    ["expo-local-authentication", { faceIDPermission: "Unlock Attendance Desk with Face ID." }],
    ["expo-location", { locationWhenInUsePermission: "Your location is checked when you punch in or out, to confirm you are at the office." }],
    ["expo-camera", { cameraPermission: "The camera takes a selfie when your company asks for one with each punch.", recordAudioAndroid: false }],
    "expo-font",
    ["expo-splash-screen", { backgroundColor: "#F5ECD6", image: "./assets/splash-icon.png", imageWidth: 160, resizeMode: "contain", dark: { backgroundColor: "#15130F", image: "./assets/splash-icon.png" } }],
    "expo-web-browser",
    "expo-image",
    ["expo-notifications", { icon: "./assets/android-icon-monochrome.png", color: "#F7CF6B", defaultChannel: "default" }],
    // Release builds: R8 shrinks and optimises the Java/Kotlin code and drops unused resources
    // (smaller download, quicker start). Debug builds are unaffected.
    // Plain http is allowed only for a local preview build (server on this computer via USB/emulator).
    ["expo-build-properties", { android: { enableMinifyInReleaseBuilds: true, enableShrinkResourcesInReleaseBuilds: true, ...(localPreview && { usesCleartextTraffic: true }) } }],
    "./plugins/with-release-signing",
    "./plugins/with-short-cmake-path",
  ],
  experiments: { typedRoutes: true },
  extra: { apiUrl },
});
