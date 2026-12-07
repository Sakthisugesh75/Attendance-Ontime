import type { Href } from "expo-router";

/**
 * The app screen for a website link (from a notification), or null when the app has no screen for
 * it (it then opens on the website).
 */
export function appRoute(link: string): Href | null {
  const url = new URL(link, "https://x");
  const id = url.searchParams.get("id");
  if (url.pathname.startsWith("/requests")) {
    if (id) return `/requests/${id}` as Href;
    return url.searchParams.get("view") === "approvals" ? "/approvals" : "/requests";
  }
  if (url.pathname.startsWith("/daily-reports")) return url.searchParams.get("view") === "mine" ? "/reports" : null;
  if (url.pathname.startsWith("/attendance")) return "/attendance";
  if (url.pathname === "/dashboard" || url.pathname === "/") return "/";
  return null;
}
