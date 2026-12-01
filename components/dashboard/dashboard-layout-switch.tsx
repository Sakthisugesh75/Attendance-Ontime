"use client";

import { ChartNoAxesColumn, LayoutGrid } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { DASHBOARD_LAYOUT_COOKIE, type DashboardLayout } from "@/lib/dashboard-layout";
import { cn } from "@/lib/utils";

/**
 * Classic / Insights switch for "My day". The choice is kept in a cookie for a year, so each
 * person's dashboard opens the way they left it, on the web and in the app.
 */
export function DashboardLayoutSwitch({ value }: { value: DashboardLayout }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const pick = (v: DashboardLayout) => {
    if (v === value) return;
    document.cookie = `${DASHBOARD_LAYOUT_COOKIE}=${v}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
    start(() => router.refresh());
  };
  return (
    <div role="radiogroup" aria-label="Dashboard layout" aria-busy={pending || undefined} className="glass inline-flex h-10 shrink-0 items-center gap-1 rounded-full p-1">
      {(
        [
          { v: "classic", label: "Classic", icon: LayoutGrid },
          { v: "insights", label: "Insights", icon: ChartNoAxesColumn },
        ] as const
      ).map((o) => (
        <button
          key={o.v}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          onClick={() => pick(o.v)}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors duration-[120ms] outline-none focus-visible:ring-2 focus-visible:ring-brand",
            value === o.v ? "bg-brand text-on-brand" : "text-ink-2 hover:text-ink",
          )}
        >
          <o.icon aria-hidden className="size-4" />
          {o.label}
        </button>
      ))}
    </div>
  );
}
