"use client";

import { CircleCheck, Loader2, Plus, Search, Trash2, TriangleAlert, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/layout/page-header";
import * as T from "@/components/reports/table-styles";
import { DrawerContent, drawerBody, drawerDescription, drawerFooter, drawerHeader, drawerTitle } from "@/components/requests/drawer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { deleteSalary, loadEmployeePay, savePayInfo, saveSalary } from "@/lib/actions/payroll";
import { savePersonStatutory } from "@/lib/actions/payroll-person";
import { calculatePay, type CalcComponent, type CalcSettings } from "@/lib/payroll/calculate";
import type { EmployeePay, SalaryListRow } from "@/lib/payroll/queries";
import { rupees } from "@/lib/payroll/types";
import { formatDate, istDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { replacedCodes, typicalMonth } from "@/lib/payroll/statutory";
import type { Declarations, StatutoryPerson, StatutoryRules } from "@/lib/validations/payroll-statutory";
import { FormError, Note } from "./bits";

type FixedPart = { id: number; name: string; code: string; kind: "EARNING" | "DEDUCTION" | "EMPLOYER"; prorate: boolean };

export function SalariesPanel({ rows, fixedParts, components, settings, rules, initialEmp }: { rows: SalaryListRow[]; fixedParts: FixedPart[]; components: CalcComponent[]; settings: CalcSettings; rules: StatutoryRules; initialEmp: number | null }) {
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<number | null>(initialEmp);
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return k ? rows.filter((r) => r.name.toLowerCase().includes(k) || r.code.toLowerCase().includes(k)) : rows;
  }, [rows, q]);
  const without = rows.filter((r) => r.fixedGross === null && !r.upcoming && !r.exited).length;
  const open = rows.find((r) => r.id === openId) ?? null;

  return (
    <section className={T.tablePanel}>
      <div className={T.toolbar}>
        <div className={T.searchBox}>
          <Search aria-hidden className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or code" aria-label="Search name or code" className="pl-9" />
        </div>
        <p className="ml-auto text-caption text-ink-3 tabular-nums">{without ? `${without} without a salary` : "Everyone has a salary"}</p>
      </div>
      {!fixedParts.length ? (
        <EmptyState icon={Users} title="Set up the salary parts first">
          Open the Setup tab and add the usual salary parts. Then each person&apos;s salary can be entered here.
        </EmptyState>
      ) : list.length === 0 ? (
        <EmptyState icon={Search} title={q ? `No one matches '${q}'` : "No employees"} action={q && <Button variant="outline" onClick={() => setQ("")}>Clear search</Button>} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow className={T.headRow}>
              <TableHead className={T.th}>Employee</TableHead>
              <TableHead className={cn(T.th, "max-md:hidden")}>Department</TableHead>
              <TableHead className={cn(T.th, "text-right")}>Monthly earnings</TableHead>
              <TableHead className={cn(T.th, "max-sm:hidden")}>Since</TableHead>
              <TableHead className={cn(T.th, "max-sm:hidden")}>Bank details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((r) => (
              <TableRow key={r.id} className={cn(T.row, "cursor-pointer")} onClick={() => setOpenId(r.id)}>
                <TableCell className={T.td}>
                  <button type="button" className="text-left" onClick={() => setOpenId(r.id)}>
                    <span className="block font-medium text-ink">{r.name}</span>
                    <span className="block text-caption text-ink-3 tabular-nums">
                      {r.code}
                      {r.designation ? ` · ${r.designation}` : ""}
                      {r.exited ? ` · left ${formatDate(r.exited)}` : ""}
                    </span>
                  </button>
                </TableCell>
                <TableCell className={cn(T.td, "max-md:hidden")}>{r.department ?? <span className={T.empty}>—</span>}</TableCell>
                <TableCell className={cn(T.td, T.num)}>
                  {r.fixedGross !== null ? <span className="text-ink">{rupees(r.fixedGross)}</span> : <span className="text-danger">Not set</span>}
                  {r.upcoming && <span className="block text-caption text-ink-3">{`${rupees(r.upcoming.fixedGross ?? 0)} from ${formatDate(r.upcoming.from)}`}</span>}
                </TableCell>
                <TableCell className={cn(T.td, "max-sm:hidden tabular-nums")}>{r.since ? formatDate(r.since) : <span className={T.empty}>—</span>}</TableCell>
                <TableCell className={cn(T.td, "max-sm:hidden")}>
                  {r.bankReady ? (
                    <span className="inline-flex items-center gap-1.5">
                      <CircleCheck aria-hidden className="size-4 text-success" /> Added
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-ink-3">
                      <TriangleAlert aria-hidden className="size-4 text-warning" /> Missing
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <div className={T.footer}>
        <span>
          <span className="tabular-nums">{list.length}</span> {list.length === 1 ? "person" : "people"}
        </span>
        <span>Monthly earnings are a full month&apos;s gross (every earning part, percents included), before deductions and loss of pay.</span>
      </div>
      <EmployeePaySheet row={open} fixedParts={fixedParts} components={components} settings={settings} rules={rules} onClose={() => setOpenId(null)} />
    </section>
  );
}

type Tab = "salary" | "bank" | "rules";

function EmployeePaySheet({ row, fixedParts, components, settings, rules, onClose }: { row: SalaryListRow | null; fixedParts: FixedPart[]; components: CalcComponent[]; settings: CalcSettings; rules: StatutoryRules; onClose: () => void }) {
  const router = useRouter();
  const [data, setData] = useState<EmployeePay | null>(null);
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<Tab>("salary");
  const [changing, setChanging] = useState(false);

  const load = useCallback(async (id: number) => {
    setLoadError("");
    const res = await loadEmployeePay(id);
    if (res.ok) setData(res.data);
    else setLoadError(res.error);
  }, []);

  // Only when another person is opened (a refresh hands in a new row object for the same person).
  const rowId = row?.id ?? null;
  useEffect(() => {
    setData(null);
    setTab("salary");
    setChanging(false);
    if (rowId) void load(rowId);
  }, [rowId, load]);

  const refresh = () => {
    if (row) void load(row.id);
    router.refresh();
  };

  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DrawerContent size="form">
        {row && (
          <>
            <SheetHeader className={drawerHeader}>
              <SheetTitle className={drawerTitle}>{row.name}</SheetTitle>
              <SheetDescription className={drawerDescription}>{[row.code, row.designation, row.department].filter(Boolean).join(" · ")}</SheetDescription>
            </SheetHeader>
            <div className={cn(drawerBody, "space-y-5")}>
              <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
                <TabsList className="max-w-full overflow-x-auto">
                  <TabsTrigger value="salary" className="px-3">
                    Salary
                  </TabsTrigger>
                  <TabsTrigger value="bank" className="px-3">
                    Bank and tax numbers
                  </TabsTrigger>
                  <TabsTrigger value="rules" className="px-3">
                    Government rules
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              {loadError && <FormError>{loadError}</FormError>}
              {!data && !loadError && (
                <div className="space-y-3" aria-busy>
                  <div className="h-24 animate-pulse rounded-lg bg-sunken" />
                  <div className="h-40 animate-pulse rounded-lg bg-sunken" />
                </div>
              )}
              {data && tab === "salary" && !changing && <SalaryHistory data={data} components={components} settings={settings} rules={rules} onChange={() => setChanging(true)} onChanged={refresh} />}
              {data && tab === "salary" && changing && (
                <SalaryForm
                  data={data}
                  fixedParts={fixedParts}
                  components={components}
                  settings={settings}
                  rules={rules}
                  onCancel={() => setChanging(false)}
                  onSaved={() => {
                    setChanging(false);
                    refresh();
                  }}
                />
              )}
              {data && tab === "bank" && <BankForm data={data} onSaved={refresh} />}
              {data && tab === "rules" && <GovernmentForm data={data} onSaved={refresh} />}
            </div>
            <SheetFooter className={drawerFooter}>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
            </SheetFooter>
          </>
        )}
      </DrawerContent>
    </Sheet>
  );
}

/** A typical full month for a set of amounts: today's parts, settings and government rules for this person. */
function preview(components: CalcComponent[], settings: CalcSettings, amounts: Record<number, number>, rules: StatutoryRules, data: EmployeePay) {
  const statutory = typicalMonth(rules, data.statutory, data.state, Number(istDate().slice(0, 4)));
  return calculatePay({ components, amounts, attendance: { calendarDays: 30, employedDays: 30, lopDays: 0, overtimeHours: 0 }, settings, statutory });
}

function Figures({ gross, deductions, net }: { gross: number; deductions: number; net: number }) {
  return (
    <dl className="grid grid-cols-3 gap-2">
      {[
        ["Gross", gross],
        ["Deductions", deductions],
        ["Net pay", net],
      ].map(([k, v]) => (
        <div key={k as string} className={cn("rounded-lg px-3 py-2.5", k === "Net pay" ? "bg-mint text-on-mint" : "bg-glass")}>
          <dt className={cn("text-caption", k === "Net pay" ? "" : "text-ink-3")}>{k}</dt>
          <dd className="mt-0.5 text-[18px] leading-6 font-light tracking-[-0.02em] tabular-nums">{rupees(v as number)}</dd>
        </div>
      ))}
    </dl>
  );
}

function SalaryHistory({ data, components, settings, rules, onChange, onChanged }: { data: EmployeePay; components: CalcComponent[]; settings: CalcSettings; rules: StatutoryRules; onChange: () => void; onChanged: () => void }) {
  const [pending, start] = useTransition();
  const [removing, setRemoving] = useState<EmployeePay["structures"][number] | null>(null);
  const today = istDate();
  const current = data.structures.find((s) => s.effectiveFrom <= today) ?? null;
  const remove = (id: number) =>
    start(async () => {
      const res = await deleteSalary(id);
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.message);
      setRemoving(null);
      onChanged();
    });
  return (
    <div className="space-y-5">
      <Dialog open={!!removing} onOpenChange={(o) => !o && !pending && setRemoving(null)}>
        <DialogContent className="sm:max-w-[440px]">
          {removing && (
            <>
              <DialogHeader>
                <DialogTitle className="text-title-3 text-ink">Remove the salary from {formatDate(removing.effectiveFrom)}?</DialogTitle>
                <DialogDescription className="text-body text-ink-2">
                  {removing.locked
                    ? "Locked payslips were worked out from this salary. They stay as they are, but the history will no longer explain them, and months calculated again use the salary before it."
                    : "Months calculated after this use the salary before it."}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setRemoving(null)} disabled={pending}>
                  Cancel
                </Button>
                <Button variant="destructive" onClick={() => remove(removing.id)} disabled={pending} aria-busy={pending || undefined}>
                  {pending && <Loader2 className="animate-spin" />}
                  Remove salary
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      {current ? (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-body font-medium text-ink">Salary now</h3>
            <span className="text-caption text-ink-3 tabular-nums">from {formatDate(current.effectiveFrom)}</span>
          </div>
          {(() => {
            const r = preview(components, settings, Object.fromEntries(current.lines.map((l) => [l.componentId, l.amount])), rules, data);
            return <Figures gross={r.gross} deductions={r.deductions} net={r.net} />;
          })()}
          <p className="text-caption text-ink-3">A typical full month with no loss of pay: today&apos;s salary parts and government rules, income tax spread evenly over the year.</p>
        </section>
      ) : (
        <p className="rounded-lg bg-sunken px-4 py-3 text-body text-ink-2">No salary yet. Payroll skips this person until one is set.</p>
      )}
      <Button onClick={onChange}>
        <Plus /> {current ? "Change salary" : "Set salary"}
      </Button>

      {data.structures.length > 0 && (
        <section>
          <h3 className="text-body font-medium text-ink">History</h3>
          <ul className="mt-2 space-y-2">
            {data.structures.map((s) => (
              <li key={s.id} className="rounded-lg bg-glass p-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-body font-medium text-ink tabular-nums">
                      From {formatDate(s.effectiveFrom)}
                      {s.effectiveFrom > today && <span className="ml-2 text-caption text-ink-3">upcoming</span>}
                    </p>
                    <p className="text-caption text-ink-3 tabular-nums">
                      {s.lines.map((l) => `${l.name} ${rupees(l.amount)}`).join(" · ")}
                    </p>
                    {s.note && <p className="mt-1 text-caption text-ink-2">{s.note}</p>}
                    {s.by && <p className="mt-1 text-caption text-ink-3">Set by {s.by}</p>}
                  </div>
                  {s.removable && (
                    <Button variant="ghost" size="icon-sm" className="text-danger" aria-label={`Remove the salary from ${formatDate(s.effectiveFrom)}`} disabled={pending} onClick={() => setRemoving(s)}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function SalaryForm({ data, fixedParts, components, settings, rules, onCancel, onSaved }: { data: EmployeePay; fixedParts: FixedPart[]; components: CalcComponent[]; settings: CalcSettings; rules: StatutoryRules; onCancel: () => void; onSaved: () => void }) {
  const [pending, start] = useTransition();
  const latest = data.structures[0];
  const firstOfMonth = `${istDate().slice(0, 7)}-01`;
  const [from, setFrom] = useState(latest ? (latest.effectiveFrom >= firstOfMonth ? latest.effectiveFrom : firstOfMonth) : data.joiningDate > firstOfMonth ? data.joiningDate : firstOfMonth);
  const [note, setNote] = useState("");
  const [amounts, setAmounts] = useState<Record<number, string>>(() => Object.fromEntries(fixedParts.map((p) => [p.id, String(latest?.lines.find((l) => l.componentId === p.id)?.amount ?? "")])));
  const [error, setError] = useState("");
  const numbers = Object.fromEntries(Object.entries(amounts).map(([k, v]) => [Number(k), Number(v) || 0]));
  const r = preview(components, settings, numbers, rules, data);
  const groups = [
    { kind: "EARNING" as const, title: "Earnings" },
    { kind: "DEDUCTION" as const, title: "Fixed deductions (loan, advance)" },
    { kind: "EMPLOYER" as const, title: "Paid by the company (insurance, meal card)" },
  ];
  // Parts the government rules work out (PF, ESI, PT, TDS…) take no amount here.
  const replaced = replacedCodes(rules);

  return (
    <form
      className="space-y-5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError("");
          const res = await saveSalary(data.id, { effectiveFrom: from, note, amounts: fixedParts.map((p) => ({ componentId: p.id, amount: Number(amounts[p.id] || 0) })) });
          if (!res.ok) return setError(res.error);
          toast.success(res.message);
          onSaved();
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="sal-from">Applies from</Label>
          <Input id="sal-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="tabular-nums" />
          <p className="text-caption text-ink-3">A change during a month is paid day by day: the old salary up to the day before, the new one from this date.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sal-note">Note (optional)</Label>
          <Input id="sal-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. Annual raise 2027" />
        </div>
      </div>
      {groups.map((g) => {
        const parts = fixedParts.filter((p) => p.kind === g.kind && !(p.kind === "DEDUCTION" && replaced.has(p.code.toUpperCase())));
        if (!parts.length) return null;
        return (
          <fieldset key={g.kind} className="space-y-2">
            <legend className="text-body font-medium text-ink">{g.title}</legend>
            {parts.map((p) => (
              <div key={p.id} className="flex items-center gap-3">
                <Label htmlFor={`amt-${p.id}`} className="min-w-0 flex-1 font-normal text-ink-2">
                  {p.name}
                  {!p.prorate && <span className="block text-caption text-ink-3">Paid in full every month</span>}
                </Label>
                <Input
                  id={`amt-${p.id}`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={amounts[p.id] ?? ""}
                  onChange={(e) => setAmounts((a) => ({ ...a, [p.id]: e.target.value }))}
                  placeholder="0"
                  className="w-40 text-right tabular-nums"
                />
              </div>
            ))}
          </fieldset>
        );
      })}
      <section className="space-y-2">
        <h3 className="text-body font-medium text-ink">A full month at this salary</h3>
        <Figures gross={r.gross} deductions={r.deductions} net={r.net} />
        {r.lines.some((l) => l.kind === "DEDUCTION") && (
          <p className="text-caption text-ink-3 tabular-nums">
            {r.lines
              .filter((l) => l.kind === "DEDUCTION")
              .map((l) => `${l.name} ${rupees(l.amount)}`)
              .join(" · ")}
          </p>
        )}
      </section>
      <FormError>{error}</FormError>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
          {pending && <Loader2 className="animate-spin" />}
          Save salary
        </Button>
      </div>
    </form>
  );
}

function BankForm({ data, onSaved }: { data: EmployeePay; onSaved: () => void }) {
  const [pending, start] = useTransition();
  const [v, setV] = useState(data.payInfo);
  const [error, setError] = useState("");
  useEffect(() => setV(data.payInfo), [data.payInfo]);
  const field = (key: keyof typeof v, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`pi-${key}`}>{label}</Label>
      <Input id={`pi-${key}`} value={v[key]} onChange={(e) => setV((x) => ({ ...x, [key]: e.target.value }))} autoComplete="off" {...props} />
    </div>
  );
  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError("");
          const res = await savePayInfo(data.id, v);
          if (!res.ok) return setError(res.error);
          toast.success(res.message);
          onSaved();
        });
      }}
    >
      <p className="text-caption text-ink-3">Printed on payslips (the account number shows only its last 4 digits) and used for the bank transfer list. Only people who run payroll see these.</p>
      {field("bankName", "Bank name", { maxLength: 100, placeholder: "e.g. State Bank of India" })}
      <div className="grid gap-4 sm:grid-cols-2">
        {field("accountNumber", "Account number", { maxLength: 30, inputMode: "numeric", className: "tabular-nums" })}
        {field("ifsc", "IFSC", { maxLength: 11, className: "uppercase tabular-nums", placeholder: "SBIN0001234" })}
        {field("pan", "PAN", { maxLength: 10, className: "uppercase tabular-nums", placeholder: "ABCDE1234F" })}
        {field("uan", "UAN (PF)", { maxLength: 12, inputMode: "numeric", className: "tabular-nums" })}
        {field("esiNumber", "ESI number", { maxLength: 17, inputMode: "numeric", className: "tabular-nums" })}
      </div>
      <FormError>{error}</FormError>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
          {pending && <Loader2 className="animate-spin" />}
          Save details
        </Button>
      </div>
    </form>
  );
}

// ---- Government rules ------------------------------------------------------------------

type DeclKey = Exclude<keyof Declarations, "metro">;
type RulesDraft = Omit<StatutoryPerson, "vpfPercent" | "tdsMonthly" | "declarations"> & { vpfPercent: string; tdsMonthly: string; metro: boolean; decl: Record<DeclKey, string> };

const DECL_KEYS: DeclKey[] = ["rentMonthly", "sec80C", "sec80D", "homeLoanInterest", "otherDeductions", "otherIncome", "previousEmployerIncome", "previousEmployerTds"];
const blankZero = (n: number | null) => (n === null || n === 0 ? "" : String(n));

function rulesDraft(p: StatutoryPerson): RulesDraft {
  const { vpfPercent, tdsMonthly, declarations, ...rest } = p;
  return {
    ...rest,
    vpfPercent: blankZero(vpfPercent),
    tdsMonthly: tdsMonthly === null ? "" : String(tdsMonthly),
    metro: declarations.metro,
    decl: Object.fromEntries(DECL_KEYS.map((k) => [k, blankZero(declarations[k])])) as Record<DeclKey, string>,
  };
}

/** A switch row: the whole row is the label, so the touch target is the full row. */
function SwitchRow({ id, title, hint, checked, onChange, disabled }: { id: string; title: string; hint: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <Label htmlFor={id} className={cn("flex min-h-14 cursor-pointer items-center justify-between gap-4 px-4 py-3 font-normal", disabled && "cursor-not-allowed")}>
      <span className="min-w-0">
        <span className={cn("block text-body font-medium", disabled ? "text-ink-3" : "text-ink")}>{title}</span>
        <span className="block text-caption text-ink-3">{hint}</span>
      </span>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </Label>
  );
}

function MoneyField({ id, label, hint, value, onChange, muted, suffix = "₹" }: { id: string; label: string; hint?: string; value: string; onChange: (v: string) => void; muted?: boolean; suffix?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={cn(muted && "text-ink-3")}>
        {label} ({suffix})
      </Label>
      <Input id={id} type="number" inputMode="decimal" min={0} step="0.01" value={value} onChange={(e) => onChange(e.target.value)} placeholder="0" className={cn("tabular-nums", muted && "text-ink-3")} aria-describedby={hint ? `${id}-hint` : undefined} />
      {hint && (
        <p id={`${id}-hint`} className="text-caption text-ink-3">
          {hint}
        </p>
      )}
    </div>
  );
}

function GovernmentForm({ data, onSaved }: { data: EmployeePay; onSaved: () => void }) {
  const [pending, start] = useTransition();
  const [v, setV] = useState<RulesDraft>(() => rulesDraft(data.statutory));
  const [error, setError] = useState("");
  useEffect(() => setV(rulesDraft(data.statutory)), [data.statutory]);
  const set = <K extends keyof RulesDraft>(k: K, value: RulesDraft[K]) => setV((x) => ({ ...x, [k]: value }));
  const setDecl = (k: DeclKey) => (value: string) => setV((x) => ({ ...x, decl: { ...x.decl, [k]: value } }));
  const oldRegime = v.taxRegime === "OLD";

  return (
    <form
      className="space-y-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError("");
          const res = await savePersonStatutory(data.id, {
            pfEnabled: v.pfEnabled,
            pfFullWage: v.pfFullWage,
            vpfPercent: v.vpfPercent,
            esiEnabled: v.esiEnabled,
            ptEnabled: v.ptEnabled,
            lwfEnabled: v.lwfEnabled,
            taxRegime: v.taxRegime,
            tdsMonthly: v.tdsMonthly,
            declarations: { ...v.decl, metro: v.metro },
          });
          if (!res.ok) return setError(res.error);
          toast.success(res.message);
          onSaved();
        });
      }}
    >
      <p className="text-caption text-ink-3">
        Each rule follows the company&apos;s settings in Payroll → Setup. Switch one off here only for someone it doesn&apos;t apply to. Changes count from the next time a draft month is calculated.
      </p>

      <fieldset className="space-y-2">
        <legend className="text-body font-medium text-ink">Deductions that apply</legend>
        <div className="divide-y divide-line rounded-lg bg-glass">
          <SwitchRow id="gr-pf" title="Provident fund (PF)" hint="12% from the employee and 12% from the company, on wages up to ₹15,000." checked={v.pfEnabled} onChange={(c) => set("pfEnabled", c)} />
          <SwitchRow
            id="gr-pf-full"
            title="PF on full wages (higher PF)"
            hint="PF on the whole wages instead of stopping at ₹15,000. Only if the person chose it."
            checked={v.pfEnabled && v.pfFullWage}
            onChange={(c) => set("pfFullWage", c)}
            disabled={!v.pfEnabled}
          />
          <div className="flex min-h-14 items-center justify-between gap-4 px-4 py-3">
            <span className="min-w-0">
              <Label htmlFor="gr-vpf" className={cn("block text-body font-medium", v.pfEnabled ? "text-ink" : "text-ink-3")}>
                Voluntary PF
              </Label>
              <span id="gr-vpf-hint" className="block text-caption text-ink-3">
                Extra PF the employee chose to pay, as a percent of PF wages. Blank for none.
              </span>
            </span>
            <div className="relative w-28 shrink-0">
              <Input
                id="gr-vpf"
                type="number"
                inputMode="decimal"
                min={0}
                max={100}
                step="0.01"
                value={v.vpfPercent}
                onChange={(e) => set("vpfPercent", e.target.value)}
                disabled={!v.pfEnabled}
                placeholder="0"
                aria-describedby="gr-vpf-hint"
                className="pr-8 text-right tabular-nums"
              />
              <span aria-hidden className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-body text-ink-3">
                %
              </span>
            </div>
          </div>
          <SwitchRow id="gr-esi" title="Employees' State Insurance (ESI)" hint="Only while monthly gross is ₹21,000 or less. The rules decide; switch off for someone exempt." checked={v.esiEnabled} onChange={(c) => set("esiEnabled", c)} />
          <SwitchRow id="gr-pt" title="Professional tax" hint="The state's slabs, from the person's branch." checked={v.ptEnabled} onChange={(c) => set("ptEnabled", c)} />
          <SwitchRow id="gr-lwf" title="Labour Welfare Fund" hint="The state's small fixed share, in the months it's collected." checked={v.lwfEnabled} onChange={(c) => set("lwfEnabled", c)} />
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-body font-medium text-ink">Income tax (TDS)</legend>
        <div className="space-y-1.5">
          <span id="gr-regime-label" className="text-label text-ink">
            Tax regime
          </span>
          <div role="radiogroup" aria-labelledby="gr-regime-label" className="grid grid-cols-2 gap-1 rounded-full bg-sunken p-1">
            {[
              { value: "NEW" as const, label: "New regime" },
              { value: "OLD" as const, label: "Old regime" },
            ].map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={v.taxRegime === o.value}
                onClick={() => set("taxRegime", o.value)}
                className={cn(
                  "h-11 rounded-full text-label transition-colors duration-[120ms] outline-none focus-visible:ring-2 focus-visible:ring-brand md:h-9",
                  v.taxRegime === o.value ? "bg-surface text-ink shadow-sm" : "text-ink-2 hover:text-ink",
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
          <p className="text-caption text-ink-3">The new regime is the default. The old one allows rent, 80C, 80D and home-loan deductions but has higher rates.</p>
        </div>
        <MoneyField
          id="gr-tds"
          label="Fixed monthly TDS"
          hint="Leave blank to work it out each month from the salary and declarations. A figure here replaces that."
          value={v.tdsMonthly}
          onChange={(x) => set("tdsMonthly", x)}
        />
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-body font-medium text-ink">Income-tax declarations</legend>
        <p className="text-caption text-ink-3">What the person told you for this financial year (April to March). Yearly amounts, except rent.</p>
        <div className={cn("space-y-4 rounded-lg p-4", oldRegime ? "bg-glass" : "bg-sunken")}>
          <p className={cn("text-body font-medium", oldRegime ? "text-ink" : "text-ink-3")}>Old regime only</p>
          {!oldRegime && <Note>These count only in the old regime. They&apos;re kept, but the new regime ignores them.</Note>}
          <div className="grid gap-4 sm:grid-cols-2">
            <MoneyField id="gr-rent" label="Rent paid per month" hint="For the HRA exemption." value={v.decl.rentMonthly} onChange={setDecl("rentMonthly")} muted={!oldRegime} />
            <SwitchRowCompact id="gr-metro" title="Lives in a metro" hint="Mumbai, Delhi, Kolkata or Chennai (50% of Basic instead of 40%)." checked={v.metro} onChange={(c) => set("metro", c)} muted={!oldRegime} />
            <MoneyField id="gr-80c" label="80C investments" hint="PPF, ELSS, life insurance, tuition. Employee PF is added for you." value={v.decl.sec80C} onChange={setDecl("sec80C")} muted={!oldRegime} />
            <MoneyField id="gr-80d" label="Health insurance (80D)" value={v.decl.sec80D} onChange={setDecl("sec80D")} muted={!oldRegime} />
            <MoneyField id="gr-home" label="Home-loan interest" hint="Up to ₹2,00,000 counts." value={v.decl.homeLoanInterest} onChange={setDecl("homeLoanInterest")} muted={!oldRegime} />
            <MoneyField id="gr-other-ded" label="Other deductions" hint="80E, 80G, NPS and the like, in total." value={v.decl.otherDeductions} onChange={setDecl("otherDeductions")} muted={!oldRegime} />
          </div>
        </div>
        <div className="space-y-4 rounded-lg bg-glass p-4">
          <p className="text-body font-medium text-ink">Both regimes</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <MoneyField id="gr-other-inc" label="Other income" hint="Interest, rent received and so on, for the year." value={v.decl.otherIncome} onChange={setDecl("otherIncome")} />
            <MoneyField id="gr-prev-inc" label="Previous employer's salary" hint="Salary from another job earlier this year." value={v.decl.previousEmployerIncome} onChange={setDecl("previousEmployerIncome")} />
            <MoneyField id="gr-prev-tds" label="TDS by the previous employer" hint="Tax already deducted there this year." value={v.decl.previousEmployerTds} onChange={setDecl("previousEmployerTds")} />
          </div>
        </div>
      </fieldset>

      <FormError>{error}</FormError>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
          {pending && <Loader2 className="animate-spin" />}
          Save government rules
        </Button>
      </div>
    </form>
  );
}

function SwitchRowCompact({ id, title, hint, checked, onChange, muted }: { id: string; title: string; hint: string; checked: boolean; onChange: (v: boolean) => void; muted?: boolean }) {
  return (
    <Label htmlFor={id} className="flex min-h-11 cursor-pointer items-start justify-between gap-3 self-start pt-1 font-normal">
      <span className="min-w-0">
        <span className={cn("block text-label", muted ? "text-ink-3" : "text-ink")}>{title}</span>
        <span className="block text-caption text-ink-3">{hint}</span>
      </span>
      <Switch id={id} checked={checked} onCheckedChange={onChange} className="mt-1" />
    </Label>
  );
}
