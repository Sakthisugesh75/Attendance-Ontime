/** Which "My day" layout someone picked (Classic or Insights); kept in a cookie for a year. */
export const DASHBOARD_LAYOUT_COOKIE = "dashboard_layout";
export type DashboardLayout = "classic" | "insights";
export const parseDashboardLayout = (v: string | undefined): DashboardLayout => (v === "insights" ? "insights" : "classic");
