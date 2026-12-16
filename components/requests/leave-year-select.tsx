"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** Year for the leave taken / allocated figures; written to ?year= (left out for this year). */
export function LeaveYearSelect({ year, years, className }: { year: number; years: number[]; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [, start] = useTransition();
  if (years.length < 2) return null;
  const onChange = (v: string) => {
    const next = new URLSearchParams(searchParams.toString());
    if (Number(v) === years[0]) next.delete("year");
    else next.set("year", v);
    start(() => router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false }));
  };
  return (
    <Select value={String(year)} onValueChange={onChange}>
      <SelectTrigger className={cn("w-full tabular-nums sm:w-36", className)} aria-label="Leave year">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {years.map((y) => (
          <SelectItem key={y} value={String(y)} className="tabular-nums">
            Leave {y}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
