"use client";

import { Landmark, Loader2, Pencil, Plus, Sparkles, Trash2, Wallet, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/layout/page-header";
import * as T from "@/components/reports/table-styles";
import { DrawerContent, drawerBody, drawerDescription, drawerFooter, drawerHeader, drawerTitle } from "@/components/requests/drawer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { addDefaultComponents, deleteComponent, saveComponent, savePayrollSettings } from "@/lib/actions/payroll";
import type { ComponentRow } from "@/lib/payroll/queries";
import { replacedCodes } from "@/lib/payroll/statutory";
import { rupees } from "@/lib/payroll/types";
import { cn } from "@/lib/utils";
import { DAY_BASIS_LABEL, type PayrollSettings } from "@/lib/validations/payroll";
import type { StatutoryRules } from "@/lib/validations/payroll-statutory";
import { FormError, Note } from "./bits";
import { StatutoryPanel } from "./statutory-panel";

type Kind = "EARNING" | "DEDUCTION" | "EMPLOYER";

/** The Government rules section that works out a replaced deduction. */
const GOV_SECTION: Record<string, string> = {
  PF: "Provident fund (PF)",
  VPF: "Provident fund (PF)",
  EPF: "Provident fund (PF)",
  PF_ER: "Provident fund (PF)",
  EPF_ER: "Provident fund (PF)",
  EPS: "Provident fund (PF)",
  EDLI: "Provident fund (PF)",
  PF_ADMIN: "Provident fund (PF)",
  ESI: "ESI",
  ESI_ER: "ESI",
  LWF_ER: "Labour Welfare Fund",
  GRATUITY: "Gratuity",
  BONUS: "Bonus",
  BONUS_PROV: "Bonus",
  PT: "Professional tax",
  LWF: "Labour Welfare Fund",
  TDS: "Income tax (TDS)",
  IT: "Income tax (TDS)",
  INCOMETAX: "Income tax (TDS)",
};

/** How a part is worked out, in words. */
export function ruleText(c: ComponentRow): string {
  if (c.calc === "PERCENT") {
    const base = c.percentOf === "GROSS" ? (c.kind === "EARNING" ? "the fixed parts" : "gross") : "Basic";
    return `${c.percent}% of ${base}${c.maxAmount !== null ? `, at most ${rupees(c.maxAmount)}` : ""}${c.grossLimit !== null ? `, only when gross is up to ${rupees(c.grossLimit)}` : ""}`;
  }
  if (c.calc === "SLAB") return `By gross: ${(c.slabs ?? []).map((s) => `${s.upTo === null ? "above" : `up to ${rupees(s.upTo)}`} ${rupees(s.amount)}`).join(" · ")}`;
  return "Each person's amount";
}

export function SetupPanel({ components, settings, rules, superAdmin = false }: { components: ComponentRow[]; settings: PayrollSettings; rules: StatutoryRules; superAdmin?: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<ComponentRow | null>(null);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<ComponentRow | null>(null);
  const [pending, start] = useTransition();
  const edit = (c: ComponentRow | null) => {
    setEditing(c);
    setOpen(true);
  };
  const act = (fn: () => ReturnType<typeof deleteComponent>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.message);
      router.refresh();
    });

  // Deduction parts the government rules work out instead (PF, ESI, PT, LWF, TDS while their rule is on).
  const replaced = replacedCodes(rules);
  const groups = [
    { kind: "EARNING" as const, title: "Earnings" },
    { kind: "DEDUCTION" as const, title: "Deductions" },
    { kind: "EMPLOYER" as const, title: "Paid by the company (cost to company, not in gross or deductions)" },
  ].filter((g) => g.kind !== "EMPLOYER" || components.some((c) => c.kind === "EMPLOYER"));

  return (
    <div className="space-y-6">
      <section className={T.tablePanel}>
        <div className={cn(T.toolbar, "justify-between")}>
          <div>
            <h3 className="text-title-3 text-ink">Salary parts</h3>
            <p className="text-caption text-ink-3">The earnings, deductions and company-paid extras on every payslip. {superAdmin ? "Turn off parts already in use to keep salaries as they are; deleting one takes it off every salary." : "Parts already in use can be turned off, not deleted."}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => edit(null)}>
            <Plus /> New part
          </Button>
        </div>
        {components.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="No salary parts yet"
            action={
              <Button onClick={() => act(addDefaultComponents)} disabled={pending}>
                {pending ? <Loader2 className="animate-spin" /> : <Sparkles />} Add the usual salary parts
              </Button>
            }
          >
            Basic, HRA, special allowance, PF (12% of Basic, at most ₹1,800), ESI (0.75% up to ₹21,000 gross), professional tax and TDS. You can change any of them.
          </EmptyState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className={T.headRow}>
                <TableHead className={T.th}>Part</TableHead>
                <TableHead className={T.th}>Worked out as</TableHead>
                <TableHead className={T.th}>Loss of pay</TableHead>
                <TableHead className={cn(T.th, "w-24")}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            {groups.map((g) => (
              <TableBody key={g.kind}>
                <TableRow className="border-line hover:bg-transparent">
                  <TableCell colSpan={4} className="px-4 pt-4 pb-1 text-caption font-medium text-ink-3">
                    {g.title}
                  </TableCell>
                </TableRow>
                {components
                  .filter((c) => c.kind === g.kind)
                  .map((c) => (
                    <TableRow key={c.id} className={cn(T.row, !c.isActive && "[&_td]:text-ink-3")}>
                      <TableCell className={T.td}>
                        <span className="font-medium text-ink">{c.name}</span>
                        <span className="ml-2 text-caption text-ink-3">{c.code}</span>
                        {c.isBasic && <span className="ml-2 rounded-full bg-sunken px-2 py-0.5 text-caption">Basic</span>}
                        {!c.isActive && <span className="ml-2 text-caption">Off</span>}
                        {replaced.has(c.code.toUpperCase()) && (
                          <span className="mt-1 flex w-fit items-center gap-1 rounded-full bg-sunken px-2 py-0.5 text-caption text-ink-2">
                            <Landmark aria-hidden className="size-3.5 shrink-0" /> Worked out by the government rules
                          </span>
                        )}
                      </TableCell>
                      <TableCell className={cn(T.td, "max-w-96 tabular-nums")}>
                        {/* The part's own figures aren't used while a government rule works it out: don't show stale ones. */}
                        <span className="line-clamp-2">{replaced.has(c.code.toUpperCase()) ? `As set in ${GOV_SECTION[c.code.toUpperCase()] ?? "Government rules"} below` : ruleText(c)}</span>
                      </TableCell>
                      <TableCell className={T.td}>
                        {replaced.has(c.code.toUpperCase()) ? (
                          <span className="text-ink-3">By the rule</span>
                        ) : c.calc === "FIXED" ? (
                          c.prorate ? (
                            "Reduced"
                          ) : (
                            "Paid in full"
                          )
                        ) : c.calc === "SLAB" ? (
                          "On earned gross"
                        ) : (
                          "On earned pay"
                        )}
                      </TableCell>
                      <TableCell className={cn(T.td, "py-2 text-right whitespace-nowrap")}>
                        <Button variant="ghost" size="icon" aria-label={`Edit ${c.name}`} onClick={() => edit(c)}>
                          <Pencil />
                        </Button>
                        <Button variant="ghost" size="icon" className="text-danger" aria-label={`Delete ${c.name}`} disabled={pending} onClick={() => setDeleting(c)}>
                          <Trash2 />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            ))}
          </Table>
        )}
      </section>

      <SettingsCard settings={settings} />
      <StatutoryPanel rules={rules} />
      <ComponentSheet open={open} onOpenChange={setOpen} component={editing} replaced={replaced} />
      <DeleteComponentDialog component={deleting} superAdmin={superAdmin} onClose={() => setDeleting(null)} />
    </div>
  );
}

/** Confirms deleting a salary part, saying plainly what happens to salaries and payslips that use it. */
function DeleteComponentDialog({ component: c, superAdmin, onClose }: { component: ComponentRow | null; superAdmin: boolean; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const inUse = !!c && (c.salaries > 0 || c.payslips > 0);
  const blocked = inUse && !superAdmin;
  const go = () =>
    c &&
    start(async () => {
      setError("");
      const res = await deleteComponent(c.id);
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      onClose();
      router.refresh();
    });
  return (
    <Dialog open={!!c} onOpenChange={(o) => !o && !pending && (setError(""), onClose())}>
      <DialogContent className="sm:max-w-[440px]">
        {c && (
          <>
            <DialogHeader>
              <DialogTitle className="text-title-3 text-ink">Delete {c.name}?</DialogTitle>
              <DialogDescription className="text-body text-ink-2 tabular-nums">
                {!inUse
                  ? "No salary or payslip uses this part, so nothing else changes."
                  : blocked
                    ? `${c.name} is used on ${[c.salaries ? `${c.salaries} salar${c.salaries === 1 ? "y" : "ies"}` : "", c.payslips ? `${c.payslips} payslip${c.payslips === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")}. Turn it off instead, or ask a Super Admin to delete it.`
                    : `${c.name} is used on ${[c.salaries ? `${c.salaries} salar${c.salaries === 1 ? "y" : "ies"}` : "", c.payslips ? `${c.payslips} payslip${c.payslips === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")}.`}
              </DialogDescription>
            </DialogHeader>
            {inUse && !blocked && (
              <Note>
                {c.salaries > 0 && <>It comes off every salary that has it, so those people&apos;s pay changes the next time a month is calculated. </>}
                {c.payslips > 0 && <>Payslips already made keep it as printed. </>}
                Turning it off instead keeps everything as it is.
              </Note>
            )}
            <FormError>{error}</FormError>
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={pending}>
                {blocked ? "Close" : "Cancel"}
              </Button>
              {!blocked && (
                <Button variant="destructive" onClick={go} disabled={pending} aria-busy={pending || undefined}>
                  {pending && <Loader2 className="animate-spin" />}
                  Delete
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SettingsCard({ settings }: { settings: PayrollSettings }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dayBasis, setDayBasis] = useState(settings.dayBasis);
  const [hours, setHours] = useState(String(settings.hoursPerDay));
  const [ot, setOt] = useState(String(settings.overtimeMultiplier));
  const [roundNet, setRoundNet] = useState(settings.roundNet);
  const [lockWhen, setLockWhen] = useState<"END" | "DAY">(settings.lockFromDay === null ? "END" : "DAY");
  const [lockDay, setLockDay] = useState(String(settings.lockFromDay ?? 25));
  const [error, setError] = useState("");
  const lockFromDay = lockWhen === "END" ? null : Number(lockDay);
  const dirty =
    dayBasis !== settings.dayBasis ||
    Number(hours) !== settings.hoursPerDay ||
    Number(ot) !== settings.overtimeMultiplier ||
    roundNet !== settings.roundNet ||
    lockFromDay !== settings.lockFromDay;

  return (
    <form
      className="max-w-3xl space-y-5 rounded-xl bg-surface p-5 shadow-card sm:p-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError("");
          const res = await savePayrollSettings({ dayBasis, hoursPerDay: Number(hours), overtimeMultiplier: Number(ot), roundNet, lockFromDay });
          if (!res.ok) return setError(res.error);
          toast.success(res.message);
          router.refresh();
        });
      }}
    >
      <div>
        <h3 className="text-title-3 text-ink">How pay is worked out</h3>
        <p className="text-caption text-ink-3">Used the next time a month is calculated. Locked months never change.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="pay-basis">One day&apos;s pay is the monthly salary divided by</Label>
          <Select value={dayBasis} onValueChange={(v) => setDayBasis(v as PayrollSettings["dayBasis"])}>
            <SelectTrigger id="pay-basis" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(DAY_BASIS_LABEL) as PayrollSettings["dayBasis"][]).map((k) => (
                <SelectItem key={k} value={k}>
                  {DAY_BASIS_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pay-hours">Working hours in a day</Label>
          <Input id="pay-hours" type="number" inputMode="decimal" min={1} max={24} step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} className="tabular-nums sm:w-32" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pay-ot">Overtime pay</Label>
          <Input id="pay-ot" type="number" inputMode="decimal" min={0} max={5} step="0.25" value={ot} onChange={(e) => setOt(e.target.value)} className="tabular-nums sm:w-32" />
          <p className="text-caption text-ink-3">Times the hourly rate. 0 = overtime isn&apos;t paid; 2 = double pay per extra hour.</p>
        </div>
        <label className="flex items-start justify-between gap-4 self-start rounded-md border border-line p-3.5">
          <span>
            <span className="block text-body font-medium">Round net pay to the rupee</span>
            <span className="block text-caption text-ink-3">₹14,471.60 becomes ₹14,472.</span>
          </span>
          <Switch aria-label="Round net pay to the rupee" checked={roundNet} onCheckedChange={setRoundNet} />
        </label>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="pay-lock">A month can be locked</Label>
          <div className="flex flex-wrap items-center gap-3">
            <Select value={lockWhen} onValueChange={(v) => setLockWhen(v as "END" | "DAY")}>
              <SelectTrigger id="pay-lock" className="w-full sm:w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="END">After the month ends</SelectItem>
                <SelectItem value="DAY">From a day of the month</SelectItem>
              </SelectContent>
            </Select>
            {lockWhen === "DAY" && (
              <span className="flex items-center gap-2">
                <Label htmlFor="pay-lock-day" className="sr-only">
                  Day of the month
                </Label>
                <span className="text-body text-ink-2">from the</span>
                <Input id="pay-lock-day" type="number" inputMode="numeric" min={1} max={31} step={1} value={lockDay} onChange={(e) => setLockDay(e.target.value)} className="w-24 tabular-nums" />
                <span className="text-body text-ink-2">of the month</span>
              </span>
            )}
          </div>
          <p className="text-caption text-ink-3">
            {lockWhen === "END"
              ? "Every day's attendance is known before payslips are final. Recommended."
              : "For paying before month end. The days still to come are paid as if attended; fix any difference next month with an adjustment. A day past the month's end means its last day."}
          </p>
        </div>
      </div>
      <FormError>{error}</FormError>
      <div className="flex items-center justify-end gap-3">
        {dirty && <span className="text-caption text-ink-3">Unsaved changes</span>}
        <Button type="submit" variant="outline" disabled={pending || !dirty} aria-busy={pending || undefined}>
          {pending && <Loader2 className="animate-spin" />}
          Save
        </Button>
      </div>
    </form>
  );
}

type SlabDraft = { upTo: string; amount: string };

function ComponentSheet({ open, onOpenChange, component, replaced }: { open: boolean; onOpenChange: (o: boolean) => void; component: ComponentRow | null; replaced: Set<string> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<Kind>("EARNING");
  const [calc, setCalc] = useState<"FIXED" | "PERCENT" | "SLAB">("FIXED");
  const [percent, setPercent] = useState("");
  const [percentOf, setPercentOf] = useState<"BASIC" | "GROSS">("BASIC");
  const [maxAmount, setMaxAmount] = useState("");
  const [grossLimit, setGrossLimit] = useState("");
  const [slabs, setSlabs] = useState<SlabDraft[]>([]);
  const [prorate, setProrate] = useState(true);
  const [isBasic, setIsBasic] = useState(false);
  const [inWages, setInWages] = useState(false);
  const [inEsiWages, setInEsiWages] = useState(true);
  const [taxable, setTaxable] = useState(true);
  const [sortOrder, setSortOrder] = useState("0");
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const c = component;
    setName(c?.name ?? "");
    setCode(c?.code ?? "");
    setKind(c?.kind ?? "EARNING");
    setCalc(c?.calc ?? "FIXED");
    setPercent(c?.percent != null ? String(c.percent) : "");
    setPercentOf(c?.percentOf ?? "BASIC");
    setMaxAmount(c?.maxAmount != null ? String(c.maxAmount) : "");
    setGrossLimit(c?.grossLimit != null ? String(c.grossLimit) : "");
    setSlabs(c?.slabs?.map((s) => ({ upTo: s.upTo === null ? "" : String(s.upTo), amount: String(s.amount) })) ?? [{ upTo: "", amount: "" }]);
    setProrate(c?.prorate ?? true);
    setIsBasic(c?.isBasic ?? false);
    setInWages(c?.inWages ?? c?.isBasic ?? false);
    setInEsiWages(c?.inEsiWages ?? true);
    setTaxable(c?.taxable ?? true);
    setSortOrder(String(c?.sortOrder ?? 0));
    setIsActive(c?.isActive ?? true);
    setError("");
  }, [open, component]);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      setError("");
      const res = await saveComponent(component?.id ?? null, {
        name,
        code,
        kind,
        calc,
        percent: percent === "" ? null : Number(percent),
        percentOf: calc === "PERCENT" ? percentOf : null,
        maxAmount: maxAmount === "" ? null : Number(maxAmount),
        grossLimit: grossLimit === "" ? null : Number(grossLimit),
        slabs: calc === "SLAB" ? slabs.filter((s) => s.amount !== "" || s.upTo !== "").map((s) => ({ upTo: s.upTo === "" ? null : Number(s.upTo), amount: s.amount === "" ? 0 : Number(s.amount) })) : null,
        prorate,
        isBasic: kind === "EARNING" && isBasic,
        inWages: kind === "EARNING" && (inWages || isBasic),
        inEsiWages: kind === "EARNING" && inEsiWages,
        taxable: kind === "EARNING" && taxable,
        sortOrder: Number(sortOrder),
        isActive,
      });
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      onOpenChange(false);
      router.refresh();
    });
  };

  return (
    <Sheet open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DrawerContent size="form">
        <SheetHeader className={drawerHeader}>
          <SheetTitle className={drawerTitle}>{component ? `Edit ${component.name}` : "New salary part"}</SheetTitle>
          <SheetDescription className={drawerDescription}>Changes apply the next time a month is calculated.</SheetDescription>
        </SheetHeader>
        <form id="component-form" onSubmit={save} noValidate className={cn(drawerBody, "space-y-5")}>
          <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
            <div className="space-y-1.5">
              <Label htmlFor="cmp-name">Name</Label>
              <Input id="cmp-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Conveyance allowance" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cmp-code">Short code</Label>
              <Input id="cmp-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={20} placeholder="CONV" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cmp-kind">Type</Label>
              <Select
                value={kind}
                onValueChange={(v) => {
                  setKind(v as Kind);
                  if (v !== "DEDUCTION" && calc === "SLAB") setCalc("FIXED");
                  if (v !== "EARNING") setIsBasic(false);
                }}
              >
                <SelectTrigger id="cmp-kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="EARNING">Earning</SelectItem>
                  <SelectItem value="DEDUCTION">Deduction</SelectItem>
                  <SelectItem value="EMPLOYER">Paid by the company</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cmp-calc">Amount</Label>
              <Select value={calc} onValueChange={(v) => setCalc(v as "FIXED" | "PERCENT" | "SLAB")}>
                <SelectTrigger id="cmp-calc" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FIXED">Each person&apos;s own amount</SelectItem>
                  <SelectItem value="PERCENT">A percent of Basic or gross</SelectItem>
                  {kind === "DEDUCTION" && <SelectItem value="SLAB">Slabs by gross (professional tax)</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          </div>

          {component && kind !== component.kind && (component.salaries > 0 || component.payslips > 0) && (
            <Note>
              {component.name} is already used on {[component.salaries ? `${component.salaries} salar${component.salaries === 1 ? "y" : "ies"}` : "", component.payslips ? `${component.payslips} payslip${component.payslips === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")}. Changing its type changes
              those people&apos;s pay the next time a month is calculated, and reports that compare months may not add up. Payslips already made keep it as printed. Adding a new part is usually safer.
            </Note>
          )}
          {kind === "EMPLOYER" && <p className="-mt-2 text-caption text-ink-3">Paid by the company on top of the salary, such as group insurance or a meal card. It shows in the cost to company, not in gross pay or deductions.</p>}
          {replaced.has(code.trim().toUpperCase()) && (
            <Note>While its government rule is on (Payroll → Setup → Government rules), this part is worked out by that rule and the amount here isn&apos;t used.</Note>
          )}

          {calc === "PERCENT" && (
            <div className="grid gap-4 rounded-md border border-line p-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cmp-pct">Percent</Label>
                <Input id="cmp-pct" type="number" inputMode="decimal" min={0} max={100} step="0.001" value={percent} onChange={(e) => setPercent(e.target.value)} className="tabular-nums" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cmp-of">Of</Label>
                <Select value={percentOf} onValueChange={(v) => setPercentOf(v as "BASIC" | "GROSS")}>
                  <SelectTrigger id="cmp-of" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BASIC">Basic</SelectItem>
                    <SelectItem value="GROSS">{kind === "EARNING" ? "The fixed parts (each person's own amounts)" : "Gross"}</SelectItem>
                  </SelectContent>
                </Select>
                {kind === "EARNING" && percentOf === "GROSS" && (
                  <p className="text-caption text-ink-3">An earning can&apos;t be a percent of a gross that includes itself, so this is a percent of the parts with each person&apos;s own amount.</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cmp-max">At most per month (optional)</Label>
                <Input id="cmp-max" type="number" inputMode="decimal" min={0} step="0.01" value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} placeholder="No limit" className="tabular-nums" />
              </div>
              {kind === "DEDUCTION" && (
                <div className="space-y-1.5">
                  <Label htmlFor="cmp-limit">Only when full gross is up to (optional)</Label>
                  <Input id="cmp-limit" type="number" inputMode="decimal" min={0} step="0.01" value={grossLimit} onChange={(e) => setGrossLimit(e.target.value)} placeholder="Always" className="tabular-nums" />
                </div>
              )}
            </div>
          )}

          {calc === "SLAB" && (
            <fieldset className="space-y-2 rounded-md border border-line p-3.5">
              <legend className="sr-only">Slabs</legend>
              <span className="block text-body font-medium">Slabs by the month&apos;s gross</span>
              <span className="block text-caption text-ink-3">Leave the last &quot;up to&quot; empty for &quot;and above&quot;.</span>
              {slabs.map((s, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    aria-label={`Slab ${i + 1}: gross up to`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    value={s.upTo}
                    onChange={(e) => setSlabs((list) => list.map((x, j) => (j === i ? { ...x, upTo: e.target.value } : x)))}
                    placeholder="And above"
                    className="tabular-nums"
                  />
                  <Input
                    aria-label={`Slab ${i + 1}: amount`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={s.amount}
                    onChange={(e) => setSlabs((list) => list.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))}
                    placeholder="Amount"
                    className="tabular-nums"
                  />
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove slab ${i + 1}`} onClick={() => setSlabs((list) => list.filter((_, j) => j !== i))}>
                    <X />
                  </Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setSlabs((list) => [...list, { upTo: "", amount: "" }])}>
                <Plus /> Add a slab
              </Button>
            </fieldset>
          )}

          {calc === "FIXED" && (
            <label className="flex items-start justify-between gap-4 rounded-md border border-line p-3.5">
              <span>
                <span className="block text-body font-medium">Reduce for loss-of-pay days</span>
                <span className="block text-caption text-ink-3">Off for things paid in full every month, such as TDS or a fixed phone allowance.</span>
              </span>
              <Switch aria-label="Reduce for loss-of-pay days" checked={prorate} onCheckedChange={setProrate} />
            </label>
          )}
          {calc === "PERCENT" && kind !== "DEDUCTION" && (
            <label className="flex items-start justify-between gap-4 rounded-md border border-line p-3.5">
              <span>
                <span className="block text-body font-medium">Reduce for loss-of-pay days</span>
                <span className="block text-caption text-ink-3">Worked out on the full month, then reduced like Basic.</span>
              </span>
              <Switch aria-label="Reduce for loss-of-pay days" checked={prorate} onCheckedChange={setProrate} />
            </label>
          )}
          {kind === "EARNING" && (
            <label className="flex items-start justify-between gap-4 rounded-md border border-line p-3.5">
              <span>
                <span className="block text-body font-medium">This is Basic</span>
                <span className="block text-caption text-ink-3">Percent-of-Basic parts (PF, HRA as a percent) use it. Only one part can be Basic.</span>
              </span>
              <Switch aria-label="This is Basic" checked={isBasic} onCheckedChange={setIsBasic} />
            </label>
          )}
          {kind === "EARNING" && (
            <fieldset className="space-y-3 rounded-md border border-line p-3.5">
              <legend className="sr-only">What this earning counts for</legend>
              <span className="block">
                <span className="block text-body font-medium">What it counts for</span>
                <span className="block text-caption text-ink-3">Used by the government rules. Basic and dearness allowance count as wages; most allowances don&apos;t.</span>
              </span>
              <FlagRow label="Counts as wages (PF, bonus, gratuity)" hint={isBasic ? "Basic always counts as wages." : "PF, bonus and gratuity are worked out on wages."} checked={inWages || isBasic} disabled={isBasic} onChange={setInWages} />
              <FlagRow label="Counts for ESI" hint="Off for parts the ESI rules leave out, such as a yearly bonus or leave encashment." checked={inEsiWages} onChange={setInEsiWages} />
              <FlagRow label="Taxable" hint="Off for tax-free parts, such as a reimbursement backed by bills." checked={taxable} onChange={setTaxable} />
            </fieldset>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cmp-order">Order on the payslip</Label>
              <Input id="cmp-order" type="number" inputMode="numeric" min={0} max={999} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} className="tabular-nums sm:w-32" />
            </div>
          </div>
          <label className="flex items-start justify-between gap-4 rounded-md border border-line p-3.5">
            <span>
              <span className="block text-body font-medium">Active</span>
              <span className="block text-caption text-ink-3">Turned-off parts aren&apos;t used in new calculations. Past payslips keep them.</span>
            </span>
            <Switch aria-label="Active" checked={isActive} onCheckedChange={setIsActive} />
          </label>
          <FormError>{error}</FormError>
        </form>
        <SheetFooter className={drawerFooter}>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="component-form" disabled={pending} aria-busy={pending || undefined}>
            {pending && <Loader2 className="animate-spin" />}
            {component ? "Save" : "Add part"}
          </Button>
        </SheetFooter>
      </DrawerContent>
    </Sheet>
  );
}

/** One on/off line inside the "What it counts for" group. */
function FlagRow({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-11 items-center justify-between gap-4 border-t border-line pt-3">
      <span>
        <span className="block text-body">{label}</span>
        <span className="block text-caption text-ink-3">{hint}</span>
      </span>
      <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}
