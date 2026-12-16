"use client";

import { ChevronDown, Download, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { DrawerContent, drawerBody, drawerDescription, drawerFooter, drawerHeader, drawerTitle } from "@/components/requests/drawer";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { addAdjustment, deletePayslip, removeAdjustment } from "@/lib/actions/payroll";
import { amountInWords } from "@/lib/payroll/calculate";
import { payslipItems, registrationFacts, statutoryFacts, taxSummary, taxWorking, type Registrations, type SlipFact } from "@/lib/payroll/payslip-parts";
import { days, rupees, type PayslipView } from "@/lib/payroll/types";
import { formatDate, monthLabel } from "@/lib/time";
import { cn } from "@/lib/utils";
import { maskAccount } from "@/lib/validations/payroll";
import { FormError, Note } from "./bits";
import { PayslipEditForm } from "./payslip-edit-form";

export type SheetPayslip = PayslipView & {
  notes?: string[];
  /** Worked out from saved inputs (false once imported or edited by hand) */
  recalculable?: boolean;
};

/**
 * One payslip: days, earnings and deductions, net pay in figures and words, and the PDF.
 * When `editable` (a draft month, or any month for a Super Admin), HR can add or remove
 * adjustments (bonus, advance recovery…), edit every figure and detail by hand, or delete it.
 * Below the net pay: what the company pays on top (cost to company), the government numbers and
 * the income-tax summary; HR also sees the tax working (`showWorking`).
 */
export function PayslipSheet({
  payslip,
  onClose,
  editable,
  showName = true,
  showWorking = true,
  registrations,
}: {
  payslip: SheetPayslip | null;
  onClose: () => void;
  editable: boolean;
  showName?: boolean;
  showWorking?: boolean;
  /** The company's PF / ESI codes, PAN and TAN, when the page has them */
  registrations?: Registrations | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"EARNING" | "DEDUCTION">("EARNING");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setError("");
    setAdding(false);
    setLabel("");
    setAmount("");
    setNote("");
    setEditing(false);
    setDeleting(false);
  }, [payslip?.id]);

  const canAdjust = editable && !!payslip;
  const run = (fn: () => ReturnType<typeof addAdjustment>, after?: () => void) =>
    start(async () => {
      setError("");
      const res = await fn();
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      after?.();
      router.refresh();
    });

  const p = payslip;
  const earnings = p ? p.lines.filter((l) => l.kind === "EARNING") : [];
  const deductions = p ? p.lines.filter((l) => l.kind === "DEDUCTION") : [];
  const employer = p ? payslipItems(p).employer : [];
  const stat = p ? statutoryFacts(p) : [];
  const tax = p?.details.statutory?.tax ?? null;
  const company = registrationFacts(registrations);

  return (
    <Sheet open={!!p} onOpenChange={(o) => !o && !pending && onClose()}>
      <DrawerContent size="form">
        {p && editing && (
          <>
            <SheetHeader className={drawerHeader}>
              <SheetTitle className={drawerTitle}>
                Edit {p.details.name}&apos;s payslip · {monthLabel(p.month)}
              </SheetTitle>
              <SheetDescription className={drawerDescription}>Gross, deductions and net pay are worked out from the lines. The change is kept in the audit log.</SheetDescription>
            </SheetHeader>
            <PayslipEditForm
              payslip={p}
              onCancel={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                router.refresh();
              }}
            />
          </>
        )}
        {p && !editing && (
          <>
            <SheetHeader className={drawerHeader}>
              <SheetTitle className={drawerTitle}>
                {showName ? `${p.details.name} · ` : ""}
                {monthLabel(p.month)}
              </SheetTitle>
              <SheetDescription className={drawerDescription}>{[p.details.code, p.details.designation, p.details.department].filter(Boolean).join(" · ")}</SheetDescription>
            </SheetHeader>
            <div className={cn(drawerBody, "space-y-5")}>
              <NetHero net={p.net} gross={p.gross} deductions={p.deductions} />
              {p.status === "DRAFT" && <Note>This month is a draft. The payslip can still change and the employee can&apos;t see it yet.</Note>}
              {p.status === "LOCKED" && editable && <Note>This month is locked. As a Super Admin you can still change or delete this payslip; the employee sees changes straight away.</Note>}
              {!!p.notes?.length && (
                <Note>
                  <ul className="space-y-1">
                    {p.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </Note>
              )}

              <dl className={cn("grid gap-2", p.overtimeHours > 0 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
                {[
                  ["Month days", days(p.monthDays)],
                  ["Paid days", days(p.payableDays)],
                  ["Loss of pay", days(p.lopDays)],
                  ...(p.overtimeHours > 0 ? [["Overtime (h)", p.overtimeHours.toFixed(2)]] : []),
                ].map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-glass px-3 py-2.5">
                    <dt className="text-caption text-ink-3">{k}</dt>
                    <dd className="mt-0.5 text-title-3 font-light tracking-[-0.02em] text-ink tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>

              <Lines title="Earnings" total={p.gross}>
                {earnings.map((l, i) => (
                  <Row key={`e${i}`} name={l.name} amount={l.amount} hint={l.full !== l.amount ? `Full month ${rupees(l.full)}` : null} />
                ))}
                {p.adjustments.map((a, i) =>
                  a.kind === "EARNING" ? (
                    <Row
                      key={`ae${i}`}
                      name={a.label}
                      amount={a.amount}
                      hint={a.note || "Adjustment"}
                      onRemove={canAdjust ? () => run(() => removeAdjustment(p.id, i)) : undefined}
                      disabled={pending}
                    />
                  ) : null,
                )}
              </Lines>

              <Lines title="Deductions" total={p.deductions}>
                {deductions.map((l, i) => (
                  <Row key={`d${i}`} name={l.name} amount={l.amount} />
                ))}
                {p.adjustments.map((a, i) =>
                  a.kind === "DEDUCTION" ? (
                    <Row
                      key={`ad${i}`}
                      name={a.label}
                      amount={a.amount}
                      hint={a.note || "Adjustment"}
                      onRemove={canAdjust ? () => run(() => removeAdjustment(p.id, i)) : undefined}
                      disabled={pending}
                    />
                  ) : null,
                )}
                {!deductions.length && !p.adjustments.some((a) => a.kind === "DEDUCTION") && <li className="py-2 text-body text-ink-3">None</li>}
              </Lines>

              {employer.length > 0 && (
                <>
                  <Lines title="Paid by the company" total={p.employer} totalLabel="Total paid by the company">
                    {employer.map((l, i) => (
                      <Row key={`c${i}`} name={l.name} amount={l.amount} />
                    ))}
                  </Lines>
                  <p className="-mt-3 px-1 text-caption text-ink-3">On top of the pay above, not taken from it.</p>
                  <div className="flex items-baseline justify-between gap-3 rounded-lg bg-surface px-4 py-3 shadow-card">
                    <span className="text-body font-medium text-ink">
                      Cost to company
                      <span className="block text-caption font-normal text-ink-3">Gross pay + paid by the company</span>
                    </span>
                    <span className="text-title-3 font-light tracking-[-0.02em] text-ink tabular-nums">{rupees(p.ctc)}</span>
                  </div>
                </>
              )}

              {tax && (
                <section className="rounded-lg bg-glass p-4">
                  <h3 className="text-body font-medium text-ink">Income tax</h3>
                  <Facts facts={taxSummary(tax)} />
                  {tax.fixed && <p className="mt-1 text-caption text-ink-3">HR set a fixed monthly TDS for this person, so there&apos;s no yearly working.</p>}
                  {showWorking && !tax.fixed && (
                    <Collapsible className="mt-2">
                      <CollapsibleTrigger asChild>
                        <Button variant="ghost" size="sm" className="group -ml-3">
                          How it was worked out
                          <ChevronDown aria-hidden className="transition-transform duration-[180ms] group-data-[state=open]:rotate-180" />
                        </Button>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <Facts facts={taxWorking(tax)} />
                        <p className="mt-1 text-caption text-ink-3">The year is projected from what&apos;s been paid so far, this month and this month&apos;s full pay for the months left.</p>
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                </section>
              )}

              {canAdjust && !adding && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => setAdding(true)} disabled={pending}>
                    <Plus /> Add an adjustment
                  </Button>
                  <Button variant="outline" onClick={() => setEditing(true)} disabled={pending}>
                    <Pencil /> Edit payslip
                  </Button>
                  <Button variant="ghost" className="text-danger" onClick={() => setDeleting(true)} disabled={pending}>
                    <Trash2 /> Delete payslip
                  </Button>
                </div>
              )}
              {canAdjust && adding && (
                <form
                  className="space-y-3 rounded-lg bg-glass p-4"
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(
                      () =>
                        addAdjustment(p.id, {
                          kind,
                          label,
                          amount: amount === "" ? 0 : Number(amount),
                          note,
                        }),
                      () => {
                        setAdding(false);
                        setLabel("");
                        setAmount("");
                        setNote("");
                      },
                    );
                  }}
                >
                  <p className="text-body font-medium text-ink">Add an adjustment</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="adj-kind">Type</Label>
                      <Select value={kind} onValueChange={(v) => setKind(v as "EARNING" | "DEDUCTION")}>
                        <SelectTrigger id="adj-kind" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="EARNING">Add to pay (bonus, arrears)</SelectItem>
                          <SelectItem value="DEDUCTION">Take from pay (advance, recovery)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="adj-amount">Amount (₹)</Label>
                      <Input id="adj-amount" type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="tabular-nums" />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="adj-label">What it is</Label>
                    <Input
                      id="adj-label"
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      maxLength={60}
                      placeholder={kind === "EARNING" ? "e.g. Diwali bonus" : "e.g. Salary advance recovery"}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="adj-note">Note (optional)</Label>
                    <Input id="adj-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Printed under the line on the payslip" />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" onClick={() => setAdding(false)} disabled={pending}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
                      {pending && <Loader2 className="animate-spin" />}
                      Add
                    </Button>
                  </div>
                </form>
              )}
              <FormError>{error}</FormError>

              <section className="rounded-lg bg-glass p-4">
                <h3 className="text-body font-medium text-ink">Details</h3>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-body">
                  {[
                    ["Date of joining", p.details.joiningDate ? formatDate(p.details.joiningDate) : null],
                    ["PAN", p.details.pan],
                    ["UAN (PF)", p.details.uan],
                    ...stat.filter((f) => f.label !== "PAN" && f.label !== "UAN (PF)").map((f) => [f.label, typeof f.value === "number" ? rupees(f.value) : f.value]),
                    ["Bank", [p.details.bankName, maskAccount(p.details.accountNumber)].filter(Boolean).join(" · ") || null],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-caption text-ink-3">{k}</dt>
                      <dd className="text-ink-2 tabular-nums">{v || <span className="text-ink-3">—</span>}</dd>
                    </div>
                  ))}
                </dl>
                {company.length > 0 && <p className="mt-3 border-t border-line pt-2 text-caption text-ink-3 tabular-nums">Company: {company.map((f) => `${f.label} ${f.value}`).join(" · ")}</p>}
              </section>
            </div>
            <SheetFooter className={drawerFooter}>
              <Button variant="outline" onClick={onClose} disabled={pending}>
                Close
              </Button>
              <Button asChild>
                <a href={`/api/payslips/${p.id}/pdf`}>
                  <Download /> Download PDF
                </a>
              </Button>
            </SheetFooter>
          </>
        )}
      </DrawerContent>
      {p && editable && (
        <DeletePayslipDialog
          open={deleting}
          payslip={p}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            setDeleting(false);
            onClose();
            router.refresh();
          }}
        />
      )}
    </Sheet>
  );
}

function DeletePayslipDialog({ open, payslip: p, onClose, onDeleted }: { open: boolean; payslip: SheetPayslip; onClose: () => void; onDeleted: () => void }) {
  const [pending, start] = useTransition();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const go = () =>
    start(async () => {
      setError("");
      const res = await deletePayslip(p.id, reason);
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      setReason("");
      onDeleted();
    });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && (setError(""), onClose())}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="text-title-3 text-ink">
            Delete {p.details.name}&apos;s payslip for {monthLabel(p.month)}?
          </DialogTitle>
          <DialogDescription className="text-body text-ink-2 tabular-nums">
            Net pay {rupees(p.net)}. {p.status === "LOCKED" ? "This month is locked, so the employee loses this payslip straight away." : "The rest of the month stays as it is."}{" "}
            {p.source === "CALCULATED" && p.status === "DRAFT" ? "Calculate again brings it back while the month is a draft." : "It can't be brought back here."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="del-slip-reason">Reason (optional)</Label>
          <Textarea id="del-slip-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Kept in the audit log" />
        </div>
        <FormError>{error}</FormError>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={go} disabled={pending} aria-busy={pending || undefined}>
            {pending && <Loader2 className="animate-spin" />}
            Delete payslip
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The headline: net pay in figures and words, and how gross pay splits into take-home and deductions. */
function NetHero({ net, gross, deductions }: { net: number; gross: number; deductions: number }) {
  const share = gross > 0 ? Math.max(0, Math.min(100, (net / gross) * 100)) : 0;
  return (
    <div className="rounded-xl bg-mint px-4 py-4 text-on-mint">
      <p className="text-caption">Net pay</p>
      <p className="mt-0.5 text-[34px] leading-10 font-light tracking-[-0.04em] tabular-nums">{rupees(net)}</p>
      <p className="mt-0.5 text-caption">{amountInWords(net)}</p>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-on-mint/15" role="img" aria-label={`Take-home is ${Math.round(share)}% of gross pay`}>
        <div className="h-full rounded-full bg-on-mint" style={{ width: `${share}%` }} />
      </div>
      <p className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-caption tabular-nums">
        <span>Gross {rupees(gross)}</span>
        <span>Deductions {rupees(deductions)}</span>
      </p>
    </div>
  );
}

function Lines({ title, total, totalLabel, children }: { title: string; total: number; totalLabel?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg bg-glass p-4">
      <h3 className="text-body font-medium text-ink">{title}</h3>
      <ul className="mt-1 divide-y divide-line">{children}</ul>
      <p className="flex justify-between border-t border-line-strong pt-2 text-body font-medium text-ink">
        <span>{totalLabel ?? `Total ${title.toLowerCase()}`}</span>
        <span className="tabular-nums">{rupees(total)}</span>
      </p>
    </section>
  );
}

function Row({ name, amount, hint, onRemove, disabled }: { name: string; amount: number; hint?: string | null; onRemove?: () => void; disabled?: boolean }) {
  return (
    <li className="flex items-center gap-2 py-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body text-ink-2">{name}</span>
        {hint && <span className="block truncate text-caption text-ink-3 tabular-nums">{hint}</span>}
      </span>
      <span className="text-body text-ink tabular-nums">{rupees(amount)}</span>
      {onRemove && (
        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${name}`} onClick={onRemove} disabled={disabled}>
          <X />
        </Button>
      )}
    </li>
  );
}

function Facts({ facts }: { facts: SlipFact[] }) {
  return (
    <dl className="mt-1 divide-y divide-line">
      {facts.map((f) => (
        <div key={f.label} className="flex items-baseline justify-between gap-3 py-2">
          <dt className="min-w-0 text-body text-ink-2">{f.label}</dt>
          <dd className="text-body text-ink tabular-nums">{typeof f.value === "number" ? rupees(f.value) : f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
