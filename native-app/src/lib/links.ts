import type { Href } from "expo-router";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The app screen for a website link (from a notification), or null when the app has no screen for
 * it (it then opens on the website). Dates and filters in the link are kept, so a "your report for
 * 03 Dec was reviewed" notification opens that day, not today.
 */
export function appRoute(link: string): Href | null {
  const url = new URL(link, "https://x");
  const id = url.searchParams.get("id");
  const date = url.searchParams.get("date");
  const withDate = (path: string) =>
    date && YMD.test(date) ? (`${path}?date=${date}` as Href) : (path as Href);
  if (url.pathname.startsWith("/requests")) {
    if (id) return `/requests/${id}` as Href;
    if (url.searchParams.get("view") !== "approvals") return "/requests";
    // A withdrawn request ("status=CANCELLED"): the All tab lists it; the Waiting tab wouldn't.
    const status = url.searchParams.get("status");
    return status && status !== "OPEN"
      ? (`/approvals?status=ALL` as Href)
      : "/approvals";
  }
  if (url.pathname.startsWith("/daily-reports")) {
    const view = url.searchParams.get("view");
    if (view === "team") return withDate("/review");
    if (view === "mine") return withDate("/reports");
    return null;
  }
  if (url.pathname.startsWith("/attendance")) return "/attendance";
  if (url.pathname === "/dashboard" || url.pathname === "/") return "/";
  return null;
}
