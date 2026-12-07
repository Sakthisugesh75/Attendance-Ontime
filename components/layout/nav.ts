import {
  BarChart3,
  CalendarDays,
  CalendarHeart,
  FileSpreadsheet,
  Grid3x3,
  Inbox,
  Laptop,
  LayoutDashboard,
  ListChecks,
  Megaphone,
  NotebookPen,
  Receipt,
  ReceiptIndianRupee,
  ScrollText,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@/lib/access/permissions";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Permission needed to see the page (any one of a list); none = everyone signed in. */
  perm?: Permission | Permission[];
  /** Also (or only, without `perm`) shown to people with an employee record / who write daily reports. */
  needs?: "employee" | "reports";
  /** Words the command palette also matches */
  keywords?: string;
}

export const NAV: { label: string; items: NavItem[] }[] = [
  {
    label: "Workspace",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, keywords: "home overview punch" },
      { href: "/attendance", label: "My attendance", icon: CalendarDays, needs: "employee", keywords: "history calendar days" },
      { href: "/requests", label: "Requests", icon: Inbox, needs: "employee", perm: "requests.approve", keywords: "leave wfh permission on duty regularization approvals" },
      { href: "/daily-reports", label: "Daily reports", icon: NotebookPen, needs: "reports", perm: "dailyreports.review", keywords: "work update eod end of day tasks status report" },
      { href: "/tasks", label: "Tasks", icon: ListChecks, needs: "employee", perm: "tasks.manage", keywords: "todo to do assign work board stage due recurring" },
    ],
  },
  {
    label: "People",
    items: [
      { href: "/employees", label: "Employees", icon: Users, perm: "employees.view", keywords: "staff team members" },
      { href: "/muster", label: "Muster roll", icon: Grid3x3, perm: "attendance.view", keywords: "monthly grid register edit attendance" },
      { href: "/holidays", label: "Holidays", icon: CalendarHeart, keywords: "calendar festival" },
      { href: "/announcements", label: "Announcements", icon: Megaphone, keywords: "notice board news circular birthday" },
    ],
  },
  {
    label: "Finance",
    items: [
      { href: "/expenses", label: "Expenses", icon: Receipt, needs: "employee", perm: "expenses.manage", keywords: "claim reimbursement bill travel food fuel approve pay" },
      { href: "/assets", label: "Assets", icon: Laptop, needs: "employee", perm: "assets.manage", keywords: "laptop phone sim id card inventory hand over return" },
      { href: "/payroll", label: "Payroll", icon: Wallet, perm: "payroll.manage", keywords: "salary pay run lop pf esi pt bank register ctc" },
      { href: "/payslips", label: "My payslips", icon: ReceiptIndianRupee, needs: "employee", keywords: "salary slip pay slip net pay" },
    ],
  },
  {
    label: "Insights",
    items: [
      { href: "/reports", label: "Reports", icon: BarChart3, perm: "reports.view", keywords: "export excel pdf payroll late overtime" },
      { href: "/import", label: "Import Excel", icon: FileSpreadsheet, perm: "import.run", keywords: "upload old log" },
    ],
  },
  {
    label: "Admin",
    items: [
      { href: "/settings", label: "Settings", icon: Settings, perm: ["settings.manage", "mobile.manage"], keywords: "company shifts weekly off leave types geofence" },
      { href: "/access", label: "Access & roles", icon: ShieldCheck, perm: "access.manage", keywords: "permissions roles users sign in activity online" },
      { href: "/audit-log", label: "Audit log", icon: ScrollText, perm: "audit.view", keywords: "history changes who" },
    ],
  },
];
