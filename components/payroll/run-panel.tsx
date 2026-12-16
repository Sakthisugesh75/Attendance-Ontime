"use client";

import { Calculator, CircleAlert, Loader2, Lock, LockOpen, Trash2, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { MonthSwitcher } from "@/components/layout/month-switcher";
import { EmptyState } from "@/components/layout/page-header";
import * as T from "@/components/reports/table-styles";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { calculatePayroll, deleteDraftPayroll, lockPayroll, unlockPayroll } from "@/lib/actions/payroll";
import type { RunView } from "@/lib/payroll/queries";
import { days, rupees } from "@/lib/payroll/types";
import { formatDate, formatTime, istDate, monthLabel } from "@/lib/time";
import { cn } from "@/lib/utils";
import { FormError, Note, RunStatusChip } from "./bits";
import { DownloadMenu } from "./download-menu";
import { PayslipSheet } from "./payslip-sheet";
import { GovernmentDues, RunSteps, RunTotals } from "./run-summary";

type Missing = { id: number; code: string; name: string }[];
type Recent = {
  month: string;
  status: "DRAFT" | "LOCKED";
  source: "CALCULATED" | "IMPORTED";
  count: number;
}[];

const when = (iso: string) => `${formatDate(istDate(new Date(iso)))}, ${formatTime(iso)}`;
const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;

export function RunPanel({
  month,
  current,
  run,
  missing,
  recent,
  lockFrom,
  superAdmin = false,
}: {
  month: string;
  current: string;
  run: RunView | null;
  missing: Missing;
  recent: Recent;
  /** The date locking opens, while it hasn't yet (Payroll → Setup) */
  lockFrom: string | null;
  /** Super Admins may change, and delete, a locked month without unlocking it */
  superAdmin?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [openId, setOpenId] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<"lock" | "unlock" | "delete" | null>(null);
  const slips = run?.payslips ?? [];
  const open = slips.find((p) => p.id === openId) ?? null;
  const draft = run?.status === "DRAFT";
  const canCalculate = !run || (draft && run.source === "CALCULATED");
  const showOt = slips.some((p) => p.overtimeHours > 0);
  // Hours are counted even when overtime isn't paid (Setup → Overtime pay 0): say so, or the column reads as pay.
  const otUnpaid = showOt && !slips.some((p) => p.lines.some((l) => l.code === "OT" && l.amount > 0));
  const showCtc = slips.some((p) => p.employer > 0);

  const act = (fn: () => ReturnType<typeof calculatePayroll>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.message);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <MonthSwitcher month={month} current={current} max={current} />
        {run && <RunStatusChip status={run.status} source={run.source} />}
        <div className="ml-auto flex flex-wrap gap-2">
          {canCalculate && (
            <Button variant={run ? "outline" : "default"} disabled={pending} aria-busy={pending || undefined} onClick={() => act(() => calculatePayroll(month))}>
              {pending ? <Loader2 className="animate-spin" /> : <Calculator />}
              {run ? "Calculate again" : "Calculate"}
            </Button>
          )}
          {draft && slips.length > 0 && (
            <Button disabled={pending || !!lockFrom} aria-describedby={lockFrom ? "lock-wait" : undefined} onClick={() => setConfirm("lock")}>
              <Lock /> Lock month
            </Button>
          )}
          {run?.status === "LOCKED" && (
            <Button variant="outline" disabled={pending} onClick={() => setConfirm("unlock")}>
              <LockOpen /> Unlock
            </Button>
          )}
          {(draft || (run?.status === "LOCKED" && superAdmin)) && (
            <Button variant="ghost" className="text-danger" disabled={pending} onClick={() => setConfirm("delete")}>
              <Trash2 /> {draft ? "Delete draft" : "Delete month"}
            </Button>
          )}
          {slips.length > 0 && <DownloadMenu month={month} slips={slips} />}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <RunSteps stage={!run ? "none" : run.status === "LOCKED" ? "locked" : "draft"} />
      </div>
      {run && (
        <p className="text-caption text-ink-3 tabular-nums">
          {run.locked
            ? `Locked by ${run.locked.by} · ${when(run.locked.at)}`
            : run.calculatedAt
              ? `Last worked out ${when(run.calculatedAt)}. Lock the month when it's right; employees see their payslip only after that.`
              : null}
          {run.note ? ` · ${run.note}` : ""}
        </p>
      )}
      {draft && slips.length > 0 && lockFrom && (
        <p id="lock-wait" className="text-caption text-ink-3 tabular-nums">
          Can be locked from {formatDate(lockFrom)}, once the month&apos;s attendance is complete. Change this in Setup.
        </p>
      )}

      {run?.source === "IMPORTED" && (
        <Note>
          This month was imported from an Excel sheet, so it can&apos;t be calculated again: there is no salary and attendance behind it to work from. Open a payslip to adjust or edit it
          {run.status === "LOCKED" && !superAdmin ? " (unlock the month first)" : ""}, or delete the month and import the sheet again.
        </Note>
      )}

      {slips.length > 0 && <RunTotals slips={slips} />}

      {missing.length > 0 && canCalculate && (
        <Note>
          <p className="font-medium text-ink">
            {missing.length} {missing.length === 1 ? "person has" : "people have"} no salary for {monthLabel(month)}, so they get no payslip.
          </p>
          <p className="mt-1 leading-6">
            {missing.slice(0, 12).map((m, i) => (
              <span key={m.id}>
                {i > 0 && ", "}
                <Link href={`/payroll?view=salaries&emp=${m.id}`} className="text-brand-ink underline-offset-4 hover:underline">
                  {m.name}
                </Link>
              </span>
            ))}
            {missing.length > 12 && ` and ${missing.length - 12} more`}
          </p>
        </Note>
      )}
      {otUnpaid && (
        <Note>
          Overtime isn&apos;t paid: overtime pay is set to 0 in Setup, so the hours below are for reference only and aren&apos;t in gross pay.{" "}
          <Link href="/payroll?view=setup" className="font-medium text-ink underline underline-offset-2">
            Change it in Setup
          </Link>
        </Note>
      )}
      {run && run.outside > 0 && <Note>{run.outside} more payslips this month belong to people outside the part of the team you look after. They aren&apos;t shown.</Note>}

      <section className={T.tablePanel}>
        {!slips.length ? (
          <EmptyState
            icon={Wallet}
            title={run ? "No payslips this month" : `${monthLabel(month)} isn't worked out yet`}
            action={
              canCalculate && (
                <Button onClick={() => act(() => calculatePayroll(month))} disabled={pending}>
                  {pending ? <Loader2 className="animate-spin" /> : <Calculator />} Calculate {monthLabel(month)}
                </Button>
              )
            }
          >
            Calculate uses each person&apos;s salary and this month&apos;s attendance (loss-of-pay days and overtime). You can check and adjust before locking.
          </EmptyState>
        ) : (
          <>
            <Table className="hidden md:table">
              <TableHeader>
                <TableRow className={T.headRow}>
                  <TableHead className={T.th}>Employee</TableHead>
                  <TableHead className={cn(T.th, "text-right")}>Payable days</TableHead>
                  <TableHead className={cn(T.th, "text-right")}>Loss of pay</TableHead>
                  {showOt && <TableHead className={cn(T.th, "text-right")}>{otUnpaid ? "Overtime (h, not paid)" : "Overtime (h)"}</TableHead>}
                  <TableHead className={cn(T.th, "text-right")}>Gross</TableHead>
                  <TableHead className={cn(T.th, "text-right")}>Deductions</TableHead>
                  <TableHead className={cn(T.th, "text-right")}>Net pay</TableHead>
                  {showCtc && <TableHead className={cn(T.th, "hidden text-right xl:table-cell")}>Cost to company</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {slips.map((p) => (
                  <TableRow key={p.id} className={cn(T.row, "cursor-pointer")} onClick={() => setOpenId(p.id)}>
                    <TableCell className={T.td}>
                      <button type="button" className="text-left" onClick={() => setOpenId(p.id)}>
                        <span className="block font-medium text-ink">{p.details.name}</span>
                        <span className="block text-caption text-ink-3 tabular-nums">
                          {p.details.code}
                          {p.details.department ? ` · ${p.details.department}` : ""}
                          {p.adjustments.length ? ` · ${p.adjustments.length} adjustment${p.adjustments.length === 1 ? "" : "s"}` : ""}
                        </span>
                        {p.notes.length > 0 && (
                          <span className="mt-1 inline-flex h-[22px] items-center gap-1 rounded-full bg-glass pr-2 pl-1.5 text-xs font-semibold text-ink-2 ring-1 ring-line">
                            <CircleAlert aria-hidden className="size-3.5 text-warning" /> Needs a look
                          </span>
                        )}
                      </button>
                    </TableCell>
                    <TableCell className={cn(T.td, T.num)}>{days(p.payableDays)}</TableCell>
                    <TableCell className={cn(T.td, T.num)}>{p.lopDays ? days(p.lopDays) : <span className={T.empty}>—</span>}</TableCell>
                    {showOt && <TableCell className={cn(T.td, T.num)}>{p.overtimeHours ? p.overtimeHours.toFixed(2) : <span className={T.empty}>—</span>}</TableCell>}
                    <TableCell className={cn(T.td, T.num)}>{rupees(p.gross)}</TableCell>
                    <TableCell className={cn(T.td, T.num)}>{rupees(p.deductions)}</TableCell>
                    <TableCell className={cn(T.td, T.num, "font-medium text-ink")}>{rupees(p.net)}</TableCell>
                    {showCtc && <TableCell className={cn(T.td, T.num, "hidden xl:table-cell")}>{rupees(p.ctc)}</TableCell>}
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow className="border-line bg-sunken hover:bg-sunken">
                  <TableCell className={cn(T.td, "font-medium text-ink")}>
                    Total · <span className="tabular-nums">{slips.length}</span> {slips.length === 1 ? "person" : "people"}
                  </TableCell>
                  <TableCell className={T.td} />
                  <TableCell className={cn(T.td, T.num)}>{days(sum(slips.map((p) => p.lopDays)))}</TableCell>
                  {showOt && <TableCell className={cn(T.td, T.num)}>{sum(slips.map((p) => p.overtimeHours)).toFixed(2)}</TableCell>}
                  <TableCell className={cn(T.td, T.num, "font-medium text-ink")}>{rupees(sum(slips.map((p) => p.gross)))}</TableCell>
                  <TableCell className={cn(T.td, T.num, "font-medium text-ink")}>{rupees(sum(slips.map((p) => p.deductions)))}</TableCell>
                  <TableCell className={cn(T.td, T.num, "font-medium text-ink")}>{rupees(sum(slips.map((p) => p.net)))}</TableCell>
                  {showCtc && <TableCell className={cn(T.td, T.num, "hidden font-medium text-ink xl:table-cell")}>{rupees(sum(slips.map((p) => p.ctc)))}</TableCell>}
                </TableRow>
              </TableFooter>
            </Table>

            {/* Phones */}
            <ul className="divide-y divide-line md:hidden">
              {slips.map((p) => (
                <li key={p.id}>
                  <button type="button" className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left" onClick={() => setOpenId(p.id)}>
                    <span className="min-w-0">
                      <span className="block truncate text-body font-medium text-ink">{p.details.name}</span>
                      <span className="block text-caption text-ink-3 tabular-nums">
                        {days(p.payableDays)} payable · {days(p.lopDays)} LOP · gross {rupees(p.gross)}
                      </span>
                    </span>
                    <span className="text-body font-medium text-ink tabular-nums">{rupees(p.net)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className={cn(T.footer, "md:hidden")}>
              <span>
                <span className="tabular-nums">{slips.length}</span> people
              </span>
              <span className="font-medium text-ink-2 tabular-nums">Net {rupees(sum(slips.map((p) => p.net)))}</span>
            </div>
          </>
        )}
      </section>

      {slips.length > 0 && <GovernmentDues month={month} slips={slips} />}

      {recent.length > 0 && (
        <section aria-label="Recent months" className="flex flex-wrap items-center gap-2">
          <span className="text-caption text-ink-3">Recent months</span>
          {recent.map((r) => (
            <Link
              key={r.month}
              href={r.month === current ? "/payroll" : `/payroll?month=${r.month}`}
              aria-current={r.month === month ? "page" : undefined}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-glass px-3 text-caption text-ink-2 tabular-nums hover:bg-raised",
                r.month === month && "border-brand bg-brand-subtle text-brand-ink",
              )}
            >
              {monthLabel(r.month)}
              <span className="text-ink-3">{r.status === "LOCKED" ? "· final" : "· draft"}</span>
            </Link>
          ))}
        </section>
      )}

      <PayslipSheet payslip={open} editable={draft || superAdmin} onClose={() => setOpenId(null)} />
      <ConfirmDialog kind={confirm} month={month} count={slips.length} net={sum(slips.map((p) => p.net))} locked={run?.status === "LOCKED"} onClose={() => setConfirm(null)} />
    </div>
  );
}

function ConfirmDialog({ kind, month, count, net, locked, onClose }: { kind: "lock" | "unlock" | "delete" | null; month: string; count: number; net: number; locked: boolean; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const label = monthLabel(month);
  const lockedDelete = kind === "delete" && locked;
  const copy = {
    lock: {
      title: `Lock ${label}?`,
      body: `${count} payslips, net pay ${rupees(net)} in all. They become final, and each person is told their payslip is ready.`,
      action: "Lock month",
    },
    unlock: {
      title: `Unlock ${label}?`,
      body: "Employees won't see these payslips until the month is locked again. The reason is kept in the audit log.",
      action: "Unlock",
    },
    delete: lockedDelete
      ? {
          title: `Delete the locked payroll for ${label}?`,
          body: `${count} final payslips, net pay ${rupees(net)} in all, are removed for good. Employees lose them from My payslips, and reports and government returns for ${label} no longer have them. This can't be undone.`,
          action: "Delete month",
        }
      : {
          title: `Delete the draft for ${label}?`,
          body: "All draft payslips of this month and their adjustments are removed. You can calculate it again later.",
          action: "Delete draft",
        },
  };
  const c = kind ? copy[kind] : null;
  const typedOk = !lockedDelete || typed.trim().toLowerCase() === label.toLowerCase();

  const go = () =>
    start(async () => {
      setError("");
      const res = kind === "lock" ? await lockPayroll(month) : kind === "unlock" ? await unlockPayroll(month, reason) : await deleteDraftPayroll(month, { confirm: typed, reason });
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      setReason("");
      setTyped("");
      onClose();
      router.refresh();
    });

  return (
    <Dialog open={!!kind} onOpenChange={(o) => !o && !pending && (setError(""), setTyped(""), onClose())}>
      <DialogContent className="sm:max-w-[440px]">
        {c && (
          <>
            <DialogHeader>
              <DialogTitle className="text-title-3 text-ink">{c.title}</DialogTitle>
              <DialogDescription className="text-body text-ink-2 tabular-nums">{c.body}</DialogDescription>
            </DialogHeader>
            {kind === "unlock" && (
              <div className="space-y-1.5">
                <Label htmlFor="unlock-reason">Why is it being unlocked?</Label>
                <Textarea id="unlock-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Ravi's LOP was wrong" />
              </div>
            )}
            {lockedDelete && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="delete-month-confirm">
                    Type <span className="font-medium text-ink">{label}</span> to confirm
                  </Label>
                  <Input id="delete-month-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="delete-month-reason">Reason (optional)</Label>
                  <Textarea id="delete-month-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Kept in the audit log" />
                </div>
              </>
            )}
            <FormError>{error}</FormError>
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button variant={kind === "delete" ? "destructive" : "default"} onClick={go} disabled={pending || !typedOk} aria-busy={pending || undefined}>
                {pending && <Loader2 className="animate-spin" />}
                {c.action}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
