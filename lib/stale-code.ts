/**
 * "Stale code" errors: an open tab asks for a piece of the app that the server no longer has (a new
 * deploy, or the dev server rebuilt/restarted). Re-rendering can't fix it, because the tab's old module
 * list is still in memory; only a real page load fetches the current code.
 */
const STALE_CODE = /module factory is not available|ChunkLoadError|Loading chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i;

export const isStaleCodeError = (error: unknown) => STALE_CODE.test(error instanceof Error ? `${error.name} ${error.message}` : String(error));

const KEY = "stale-code-reload-at";
/** Don't reload again within this window, so a real, lasting failure shows the error screen instead of looping. */
const WINDOW_MS = 30_000;

/** Reloads the page once for a stale-code error. Returns true when a reload was started. */
export function reloadOnceForStaleCode(error: unknown): boolean {
  if (typeof window === "undefined" || !isStaleCodeError(error)) return false;
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < WINDOW_MS) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // Storage blocked: still reload once; the loop guard just isn't available.
  }
  window.location.reload();
  return true;
}
