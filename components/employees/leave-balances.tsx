"use client";

import { ChevronLeft, ChevronRight, CircleAlert, Loader2, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { adjustLeaveBalance } from "@/lib/actions/settings";
import { cn } from "@/lib/utils";

export interface BalanceItem {
  leaveTypeId: number;
  code: string;
  name: string;
  isPaid: boolean;
  allotted: number;
  carriedForward: number;
  used: number;
  pending: number;
  available: number;
}

const days = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Employee profile: leave balances for a year, with "Adjust" per leave type for people who manage leave settings. */
export function LeaveBalances({ employeeId, name, year, rows, canAdjust }: { employeeId: number; name: string; year: number; rows: BalanceItem[]; canAdjust: boolean }) {
  const [editing, setEditing] = useState<BalanceItem | null>(null);
  return (
    <section className="overflow-hidden rounded-xl bg-surface shadow-card">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <h3 className="text-title-3 text-ink">Leave balance</h3>
        <span className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" asChild aria-label={`Leave balance for ${year - 1}`}>
            <Link href={`?year=${year - 1}`} scroll={false}>
              <ChevronLeft />
            </Link>
          </Button>
          <span className="w-12 text-center text-label text-ink tabular-nums">{year}</span>
          <Button variant="ghost" size="icon-sm" asChild aria-label={`Leave balance for ${year + 1}`}>
            <Link href={`?year=${year + 1}`} scroll={false}>
              <ChevronRight />
            </Link>
          </Button>
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-8 text-center text-body text-ink-2">No leave types apply to {name}.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.leaveTypeId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium text-ink">{r.name}</span>
                <span className="block text-caption text-ink-3 tabular-nums">
                  {r.isPaid
                    ? `${days(r.allotted)} allotted · ${days(r.carriedForward)} carried · ${days(r.used)} used${r.pending ? ` · ${days(r.pending)} waiting` : ""}`
                    : `Unpaid · ${days(r.used)} used`}
                </span>
              </span>
              {r.isPaid && (
                <span className={cn("text-body font-medium tabular-nums", r.available < 0 ? "text-danger" : "text-ink")}>
                  {days(r.available)} left
                </span>
              )}
              {canAdjust && (
                <Button variant="ghost" size="sm" onClick={() => setEditing(r)} aria-label={`Adjust ${r.name} for ${year}`}>
                  <SlidersHorizontal /> Adjust
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <AdjustDialog employeeId={employeeId} name={name} year={year} row={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

function AdjustDialog({ employeeId, name, year, row, onClose }: { employeeId: number; name: string; year: number; row: BalanceItem | null; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [values, setValues] = useState({ allotted: "", carriedForward: "", used: "", reason: "" });
  const [error, setError] = useState("");
  const [openFor, setOpenFor] = useState<number | null>(null);

  // Fill the form each time it opens for a row.
  if (row && openFor !== row.leaveTypeId) {
    setOpenFor(row.leaveTypeId);
    setValues({ allotted: days(row.allotted), carriedForward: days(row.carriedForward), used: days(row.used), reason: "" });
    setError("");
  }
  if (!row && openFor !== null) setOpenFor(null);

  const num = (s: string) => (s.trim() === "" ? NaN : Number(s));
  const left = num(values.allotted) + num(values.carriedForward) - num(values.used);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!row) return;
    start(async () => {
      setError("");
      const res = await adjustLeaveBalance({
        employeeId,
        leaveTypeId: row.leaveTypeId,
        year,
        allotted: num(values.allotted),
        carriedForward: num(values.carriedForward),
        used: num(values.used),
        reason: values.reason.trim() || undefined,
      });
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      onClose();
      router.refresh();
    });
  };

  const field = (key: "allotted" | "carriedForward" | "used", label: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`bal-${key}`}>{label}</Label>
      <Input
        id={`bal-${key}`}
        type="number"
        inputMode="decimal"
        min={0}
        max={366}
        step={0.5}
        className="tabular-nums"
        value={values[key]}
        onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
      />
    </div>
  );

  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="bg-raised sm:max-w-[440px]">
        <form onSubmit={save} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle className="text-title-3 text-ink">
              {row?.name} for {year}
            </DialogTitle>
            <DialogDescription className="text-body text-ink-2">
              Set {name}&apos;s figures by hand. &ldquo;Allocate balances&rdquo; keeps them from now on; approved and cancelled leaves still add to or take from the used days.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-3">
            {field("allotted", "Allotted")}
            {field("carriedForward", "Carried forward")}
            {field("used", "Used")}
          </div>
          <p className="text-caption text-ink-3 tabular-nums">{Number.isFinite(left) ? `${days(Math.round(left * 10) / 10)} days left, not counting requests still waiting` : "Enter all three numbers"}</p>
          <div className="space-y-1.5">
            <Label htmlFor="bal-reason">
              Reason <span className="font-normal text-ink-3">(optional)</span>
            </Label>
            <Textarea id="bal-reason" rows={2} value={values.reason} onChange={(e) => setValues((v) => ({ ...v, reason: e.target.value }))} placeholder="e.g. Leave taken before we started using the app" />
          </div>
          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
              {pending && <Loader2 className="animate-spin" />}
              Save balance
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
