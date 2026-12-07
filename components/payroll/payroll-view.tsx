"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { PayrollView as View } from "@/lib/validations/payroll";

const TAB_LABEL: Record<View, string> = { run: "Monthly run", salaries: "Salaries", setup: "Setup", import: "Import old sheets" };
const DESCRIPTION: Record<View, string> = {
  run: "Work out each month's pay from salaries and attendance, check it, then lock it so people get their payslips.",
  salaries: "Each person's monthly salary, its history, and their bank and tax numbers.",
  setup: "The salary parts on every payslip, how a day's pay is worked out, and the government rules (PF, ESI, professional tax, income tax).",
  import: "Bring in months you kept in Excel, so their payslips and reports live here too.",
};

/** Payroll page frame: header and tabs (?view=); the active panel comes in as children. */
export function PayrollFrame({ view, children }: { view: View; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, start] = useTransition();
  const go = (v: string) => {
    const next = new URLSearchParams(searchParams.toString());
    if (v === "run") next.delete("view");
    else next.set("view", v);
    next.delete("emp");
    start(() => router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false }));
  };
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Finance" title="Payroll" description={DESCRIPTION[view]} />
      <Tabs value={view} onValueChange={go}>
        <TabsList>
          {(Object.keys(TAB_LABEL) as View[]).map((t) => (
            <TabsTrigger key={t} value={t} className="px-3">
              {TAB_LABEL[t]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className={cn("transition-opacity duration-[180ms]", pending && "opacity-60")} aria-busy={pending || undefined}>
        {children}
      </div>
    </div>
  );
}
