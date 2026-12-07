import "server-only";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { apkProblem, readApkFile } from "@/lib/apk-info";

/**
 * The Android app file that staff download straight from the website (/app, the sign-in page,
 * the dashboard) and that installed apps check for updates (/api/app/android/latest).
 *
 * It ships with the website: building the app (`npm run bundle:android` in native-app/) or
 * `npm run publish:apk` puts it in downloads/android/, and the deploy bundle carries it to the
 * server. Nothing to upload. The version and checks come from the file itself.
 */
export const APK_PATH = path.join(process.cwd(), "downloads", "android", "attendance-desk.apk");

export type AndroidApp = {
  /** versionName, shown to people (e.g. 1.0.3) */
  version: string;
  /** versionCode, what phones compare to decide whether to update */
  versionCode: number;
  size: number;
  /** When the file was built into the site */
  uploadedAt: string;
  sha256: string;
  /** The address the app talks to */
  serverUrl: string | null;
  /** Why staff can't use this file (test build, opens another address…), or null */
  problem: string | null;
};

/** The site itself runs on this computer: a local preview build of the app is fine then. */
const siteIsLocal = () => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(process.env.APP_URL ?? "");

/**
 * Read once per file version and shared by every request (the sign-in page asks on every view).
 * The promise itself is kept, so requests arriving while it's being read wait for that one read.
 * Kept on globalThis because in development each page gets its own copy of this module.
 * The file (40–110 MB) is never loaded whole: the version comes from the zip's index and two small
 * entries, the checksum from a stream. Loading it whole ran the development server out of memory.
 */
const store = globalThis as typeof globalThis & { __androidApp?: { key: string; app: Promise<AndroidApp | null> } };

async function readAndroidApp(mtime: Date): Promise<AndroidApp | null> {
  try {
    const apk = readApkFile(APK_PATH);
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of createReadStream(APK_PATH)) {
      hash.update(chunk as Buffer);
      size += (chunk as Buffer).length;
    }
    return {
      version: apk.versionName,
      versionCode: apk.versionCode,
      size,
      uploadedAt: mtime.toISOString(),
      sha256: hash.digest("hex"),
      serverUrl: apk.serverUrl,
      problem: apkProblem(apk, { allowLocal: siteIsLocal() }),
    };
  } catch {
    return null;
  }
}

/**
 * The app file in the site. Files staff can't use are hidden unless includeBroken is set
 * (Settings shows them with the reason).
 */
export async function androidApp({ includeBroken = false }: { includeBroken?: boolean } = {}): Promise<AndroidApp | null> {
  let info;
  try {
    info = await stat(APK_PATH);
  } catch {
    return null;
  }
  const key = `${info.size}:${info.mtimeMs}`;
  if (store.__androidApp?.key !== key) store.__androidApp = { key, app: readAndroidApp(info.mtime) };
  const app = await store.__androidApp.app;
  return app && (includeBroken || !app.problem) ? app : null;
}

/** File name the phone saves, e.g. Attendance-Desk-1.0.2.apk */
export const apkFileName = (version: string) => `Attendance-Desk-${version.replace(/[^0-9A-Za-z.\-]+/g, "-")}.apk`;
