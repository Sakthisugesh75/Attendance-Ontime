import { cookies } from "next/headers";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { BottomNav } from "@/components/layout/bottom-nav";
import { InstallAppCard } from "@/components/layout/install-app";
import { OfficeGate } from "@/components/layout/office-gate";
import { LiveUpdates } from "@/components/layout/live-updates";
import { WelcomeMoment } from "@/components/moments/session-moments";
import { ReminderPopup } from "@/components/layout/reminder-popup";
import { TopBar } from "@/components/layout/top-bar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { needsLocation } from "@/lib/access/office";
import { can, canUseTwoStep } from "@/lib/access/permissions";
import { pendingReviewsElsewhere } from "@/lib/daily-reports";
import { TwoStepNudge } from "@/components/layout/two-step-nudge";
import { prisma } from "@/lib/prisma";
import { requireUser, scopeEmployeeIds } from "@/lib/session";
import { getSetting } from "@/lib/settings";
import { formatDate, formatTime, istDate } from "@/lib/time";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const reviewer = can(user, "dailyreports.review");
  const [company, notifications, cookieStore, pendingReviews, twoStep] = await Promise.all([
    getSetting("company"),
    prisma.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    cookies(),
    // Reviewers: reports waiting for them on any day (the sidebar badge on Daily reports).
    reviewer ? scopeEmployeeIds(user).then((reach) => pendingReviewsElsewhere({ date: null, reach, excludeEmployeeId: user.isSuperAdmin ? null : user.employeeId })) : null,
    // Admins without two-step sign-in: the dashboard suggests turning it on.
    canUseTwoStep(user) ? prisma.user.findUnique({ where: { id: user.id }, select: { twoStepEnabledAt: true } }) : null,
  ]);
  const badges: Record<string, { count: number; label: string }> = pendingReviews ? { "/daily-reports": { count: pendingReviews.count, label: "waiting for review" } } : {};
  const suggestTwoStep = !!twoStep && !twoStep.twoStepEnabledAt;
  // Only what navigation needs; pages and actions re-check permissions on the server.
  const access = { isSuperAdmin: user.isSuperAdmin, permissions: user.permissions, hasEmployee: !!user.employeeId, writesReports: user.writesReports };
  const sidebarOpen = cookieStore.get("sidebar_state")?.value !== "false";

  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <AppSidebar company={company.name} logo={company.logoPath ? `/api/files/${company.logoPath}` : null} access={access} roleName={user.roleName} badges={badges} />
      <SidebarInset className="min-w-0 bg-transparent">
        <TopBar
          access={access}
          name={user.name}
          email={user.email}
          notifications={notifications.map((n) => ({
            id: n.id,
            title: n.title,
            body: n.body,
            link: n.link,
            read: n.readAt !== null,
            when: `${formatDate(istDate(n.createdAt)).slice(0, 6)}, ${formatTime(n.createdAt)}`,
          }))}
        />
        {/* Bottom padding on phones keeps content clear of the tab bar. */}
        <div className="mx-auto w-full max-w-7xl flex-1 px-4 pt-6 pb-[calc(6.5rem+var(--inset-bottom))] sm:px-6 md:pb-8 lg:px-8 lg:py-8">
          {/* Office-only roles: background location check, and what's closed while they're away. */}
          {needsLocation(user.office) && <OfficeGate outside={user.office.mode === "outside"} roleName={user.roleName} />}
          {/* On a computer, on the dashboard: "Install Attendance on this computer" (PWA), until installed or dismissed. */}
          <TwoStepNudge show={suggestTwoStep} />
          <InstallAppCard afterTwoStep={suggestTwoStep} />
          {children}
        </div>
        <BottomNav access={access} />
        <ReminderPopup />
        {/* Bell, register and approvals stay current while the page is open. */}
        <LiveUpdates />
        {/* Right after signing in: a greeting card (components/moments). */}
        <WelcomeMoment firstName={user.name.split(" ")[0] ?? ""} />
      </SidebarInset>
    </SidebarProvider>
  );
}
