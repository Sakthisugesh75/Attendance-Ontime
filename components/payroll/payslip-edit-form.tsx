"use client";

import { Loader2, Plus, X } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { drawerBody, drawerFooter } from "@/components/requests/drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SheetFooter } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { editPayslip } from "@/lib/actions/payroll";
import type { PayKind } from "@/lib/payroll/calculate";
import { editableLines, payslipTotals } from "@/lib/payroll/edit";
import { rupees, type PayslipView } from "@/lib/payroll/types";
import { cn } from "@/lib/utils";
import { FormError, Note } from "./bits";

type LineDraft = { key: number; componentId: number | null; code: string; name: string; kind: PayKind; full: number; amount: string; wasFull: boolean };

const GROUPS: { kind: PayKind; title: string; add: string }[] = [
  { kind: "EARNING", title: "Earnings", add: "Add an earning" },
  { kind: "DEDUCTION", title: "Deductions", add: "Add a deduction" },
  { kind: "EMPLOYER", title: "Paid by the company", add: "Add a company-paid line" },
];

const DETAIL_FIELDS = [
  ["name", "Name"],
  ["code", "Employee code"],
  ["designation", "Designation"],
  ["department", "Department"],
  ["pan", "PAN"],
  ["uan", "UAN (PF)"],
  ["esiNumber", "ESI number"],
  ["bankName", "Bank"],
  ["accountNumber", "Account number"],
  ["ifsc", "IFSC"],
] as const;
type DetailKey = (typeof DETAIL_FIELDS)[number][0] | "joiningDate";

const str = (n: number) => String(n);

/**
 * Edits a payslip by hand (HR): days, each line's amount, and the name, job and bank details it
 * prints. Gross, deductions and net follow the lines live. Renders the drawer's body and footer.
 */
export function PayslipEditForm({ payslip: p, onCancel, onSaved }: { payslip: PayslipView & { recalculable?: boolean }; onCancel: () => void; onSaved: () => void }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [days, setDays] = useState({ monthDays: str(p.monthDays), employedDays: str(p.employedDays), payableDays: str(p.payableDays), lopDays: str(p.lopDays), overtimeHours: str(p.overtimeHours) });
  const [lines, setLines] = useState<LineDraft[]>(() =>
    editableLines(p).map((l, i) => ({ key: i, componentId: l.componentId, code: l.code, name: l.name, kind: l.kind, full: l.full, amount: str(l.amount), wasFull: l.full === l.amount })),
  );
  const [nextKey, setNextKey] = useState(lines.length);
  const [details, setDetails] = useState<Record<DetailKey, string>>(() => ({
    name: p.details.name,
    code: p.details.code,
    designation: p.details.designation ?? "",
    department: p.details.department ?? "",
    joiningDate: p.details.joiningDate ?? "",
    pan: p.details.pan ?? "",
    uan: p.details.uan ?? "",
    esiNumber: p.details.esiNumber ?? "",
    bankName: p.details.bankName ?? "",
    accountNumber: p.details.accountNumber ?? "",
    ifsc: p.details.ifsc ?? "",
  }));
  const [reason, setReason] = useState("");

  const amountOf = (l: LineDraft) => Number(l.amount) || 0;
  const totals = payslipTotals(
    lines.map((l) => ({ kind: l.kind, amount: amountOf(l) })),
    p.adjustments,
  );
  const setLine = (key: number, patch: Partial<LineDraft>) => setLines((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = (kind: PayKind) => {
    setLines((list) => [...list, { key: nextKey, componentId: null, code: "", name: "", kind, full: 0, amount: "", wasFull: true }]);
    setNextKey((k) => k + 1);
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      setError("");
      const res = await editPayslip(p.id, {
        monthDays: Number(days.monthDays),
        employedDays: Number(days.employedDays),
        payableDays: Number(days.payableDays),
        lopDays: Number(days.lopDays),
        overtimeHours: Number(days.overtimeHours),
        // A line paid in full keeps its full-month amount in step with the amount.
        lines: lines.map((l) => ({ componentId: l.componentId, code: l.code, name: l.name, kind: l.kind, full: l.wasFull ? amountOf(l) : l.full, amount: amountOf(l) })),
        details,
        reason,
      });
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      onSaved();
    });
  };

  return (
    <>
      <form id="payslip-edit" onSubmit={save} noValidate className={cn(drawerBody, "space-y-5")}>
        {p.status === "LOCKED" && <Note>This month is locked. As a Super Admin you can still change it, and the employee sees the change straight away.</Note>}
        {p.recalculable && <Note>Once you change the days or the lines, this payslip keeps your figures. Adjustments then change the totals directly, and &quot;Calculate again&quot; on a draft month replaces your changes.</Note>}

        <dl className="grid grid-cols-3 gap-2" aria-live="polite">
          {[
            ["Gross", totals.gross],
            ["Deductions", totals.deductions],
            ["Net pay", totals.net],
          ].map(([k, v]) => (
            <div key={k as string} className={cn("rounded-lg px-3 py-2.5", k === "Net pay" ? "bg-mint text-on-mint" : "bg-glass")}>
              <dt className={cn("text-caption", k === "Net pay" ? "" : "text-ink-3")}>{k}</dt>
              <dd className="mt-0.5 text-[18px] leading-6 font-light tracking-[-0.02em] tabular-nums">{rupees(v as number)}</dd>
            </div>
          ))}
        </dl>

        <fieldset className="space-y-3 rounded-lg bg-glass p-4">
          <legend className="sr-only">Days</legend>
          <p className="text-body font-medium text-ink">Days</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {(
              [
                ["monthDays", "Month days"],
                ["employedDays", "Days employed"],
                ["payableDays", "Paid days"],
                ["lopDays", "Loss of pay"],
                ["overtimeHours", "Overtime (h)"],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className="space-y-1.5">
                <Label htmlFor={`pe-${k}`}>{label}</Label>
                <Input id={`pe-${k}`} type="number" inputMode="decimal" min={0} step="0.01" value={days[k]} onChange={(e) => setDays((d) => ({ ...d, [k]: e.target.value }))} className="tabular-nums" />
              </div>
            ))}
          </div>
          <p className="text-caption text-ink-3">Changing days doesn&apos;t change the amounts. Set the lines below to match.</p>
        </fieldset>

        {GROUPS.map((g) => {
          const rows = lines.filter((l) => l.kind === g.kind);
          if (g.kind === "EMPLOYER" && !rows.length && !p.lines.some((l) => l.kind === "EMPLOYER")) return null;
          return (
            <fieldset key={g.kind} className="space-y-2 rounded-lg bg-glass p-4">
              <legend className="sr-only">{g.title}</legend>
              <p className="text-body font-medium text-ink">{g.title}</p>
              {rows.map((l) => (
                <div key={l.key} className="flex items-center gap-2">
                  <Input aria-label={`${g.title}: line name`} value={l.name} onChange={(e) => setLine(l.key, { name: e.target.value })} maxLength={60} placeholder="What it is" className="min-w-0 flex-1" />
                  <Input
                    aria-label={`${l.name || "New line"}: amount in rupees`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={l.amount}
                    onChange={(e) => setLine(l.key, { amount: e.target.value })}
                    placeholder="0"
                    className="w-32 shrink-0 tabular-nums"
                  />
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${l.name || "this line"}`} onClick={() => setLines((list) => list.filter((x) => x.key !== l.key))}>
                    <X />
                  </Button>
                </div>
              ))}
              {!rows.length && <p className="text-body text-ink-3">None</p>}
              <Button type="button" variant="ghost" size="sm" className="-ml-3" onClick={() => addLine(g.kind)}>
                <Plus /> {g.add}
              </Button>
            </fieldset>
          );
        })}
        {p.adjustments.length > 0 && <p className="-mt-3 px-1 text-caption text-ink-3">The payslip&apos;s {p.adjustments.length} adjustment{p.adjustments.length === 1 ? "" : "s"} stay as they are and count in the totals.</p>}

        <fieldset className="space-y-3 rounded-lg bg-glass p-4">
          <legend className="sr-only">Details printed on the payslip</legend>
          <p className="text-body font-medium text-ink">Details printed on the payslip</p>
          <p className="-mt-2 text-caption text-ink-3">Only this payslip changes. The person&apos;s record and bank details stay as they are.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {DETAIL_FIELDS.map(([k, label]) => (
              <div key={k} className="space-y-1.5">
                <Label htmlFor={`pe-d-${k}`}>{label}</Label>
                <Input id={`pe-d-${k}`} value={details[k]} onChange={(e) => setDetails((d) => ({ ...d, [k]: e.target.value }))} className={cn(k !== "name" && k !== "designation" && k !== "department" && k !== "bankName" && "tabular-nums")} />
              </div>
            ))}
            <div className="space-y-1.5">
              <Label htmlFor="pe-d-joiningDate">Date of joining</Label>
              <Input id="pe-d-joiningDate" type="date" value={details.joiningDate} onChange={(e) => setDetails((d) => ({ ...d, joiningDate: e.target.value }))} className="tabular-nums" />
            </div>
          </div>
        </fieldset>

        <div className="space-y-1.5">
          <Label htmlFor="pe-reason">Reason (optional)</Label>
          <Textarea id="pe-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Kept in the audit log, e.g. Arrears agreed with Ravi" />
        </div>
        <FormError>{error}</FormError>
      </form>
      <SheetFooter className={drawerFooter}>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" form="payslip-edit" disabled={pending} aria-busy={pending || undefined}>
          {pending && <Loader2 className="animate-spin" />}
          Save payslip
        </Button>
      </SheetFooter>
    </>
  );
}
