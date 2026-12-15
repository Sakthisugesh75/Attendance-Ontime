"use client";

import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatDate } from "@/lib/time";
import { cn } from "@/lib/utils";

const pad = (n: number) => String(n).padStart(2, "0");
/** Calendar days are local Dates; values are IST calendar dates ("YYYY-MM-DD"). */
const toYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromYmd = (s: string) => {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
};

/**
 * One day, shown the way the app writes dates ("14 Dec 2026", DESIGN.md) instead of the browser's
 * own "14-12-2026" field; opens a calendar. `max` / `min` limit the days that can be picked.
 */
export function DatePicker({ value, onChange, max, min, label, className }: { value: string; onChange: (ymd: string) => void; max?: string; min?: string; label: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const disabled = [...(max ? [{ after: fromYmd(max) }] : []), ...(min ? [{ before: fromYmd(min) }] : [])];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" aria-label={`${label}: ${formatDate(value)}`} className={cn("h-11 gap-2 px-3 font-normal text-ink tabular-nums md:h-9", className)}>
          <CalendarDays aria-hidden className="text-ink-3" />
          {formatDate(value)}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto border-line bg-raised p-0 shadow-md">
        <Calendar
          mode="single"
          selected={fromYmd(value)}
          defaultMonth={fromYmd(value)}
          disabled={disabled.length ? disabled : undefined}
          onSelect={(d) => {
            if (!d) return;
            onChange(toYmd(d));
            setOpen(false);
          }}
          className="p-3"
        />
      </PopoverContent>
    </Popover>
  );
}
