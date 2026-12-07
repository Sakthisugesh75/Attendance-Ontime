import { Platform } from "react-native";
import { APP_BUILD } from "./api";
import { API_BASE } from "./config";

/**
 * Crash reports to the company's own server (POST /api/mobile/v1/errors, written to the server log),
 * so problems in the field are seen without a third-party service. Only the error and the app's
 * version go: no personal data. At most a few per app run.
 */
let sent = 0;
const MAX_PER_RUN = 5;

export function reportError(error: unknown, where: string, fatal = false) {
  if (sent >= MAX_PER_RUN) return;
  sent++;
  const e = error instanceof Error ? error : new Error(String(error));
  void fetch(`${API_BASE}/errors`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-App-Build": APP_BUILD },
    body: JSON.stringify({
      message: e.message.slice(0, 500),
      stack: (e.stack ?? "").slice(0, 4000),
      where: where.slice(0, 100),
      fatal,
      build: APP_BUILD,
      os: `${Platform.OS} ${Platform.Version}`,
    }),
  }).catch(() => {});
}

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
const errorUtils = (globalThis as { ErrorUtils?: { getGlobalHandler(): GlobalHandler; setGlobalHandler(h: GlobalHandler): void } }).ErrorUtils;

/** Reports uncaught errors too, then lets React Native handle them as before. */
export function installCrashReporting() {
  if (__DEV__ || !errorUtils) return;
  const previous = errorUtils.getGlobalHandler();
  errorUtils.setGlobalHandler((error, isFatal) => {
    reportError(error, "uncaught", !!isFatal);
    previous(error, isFatal);
  });
}
