"use client";

import { Loader2, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/settings/confirm-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { resetStatutoryRules, saveStatutoryRules } from "@/lib/actions/payroll-rules";
import { FY_MONTHS, sortSlabs, type RuleSection } from "@/lib/payroll/statutory-form";
import { cn } from "@/lib/utils";
import { STATES, type LwfSchedule, type PtSchedule, type StatutoryRules, type TaxRegimeRules } from "@/lib/validations/payroll-statutory";
import { FormError, Note } from "./bits";

const MONTH = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const stateName = (code: string) => STATES[code] ?? code;
const STATE_LIST = Object.entries(STATES).sort((a, b) => a[1].localeCompare(b[1]));

/**
 * Payroll → Setup → Government rules: one card per rule (PF, ESI, professional tax, LWF, income
 * tax, bonus, gratuity, plus the company's registrations). Each card has its own Save, an unsaved
 * marker and "Reset to defaults". Saves only its own section (lib/actions/payroll-rules.ts).
 */
export function StatutoryPanel({ rules }: { rules: StatutoryRules }) {
  return (
    <section className="max-w-3xl space-y-4" aria-labelledby="gov-rules-title">
      <div>
        <h3 id="gov-rules-title" className="text-title-3 text-ink">
          Government rules
        </h3>
        <p className="text-caption text-ink-3">PF, ESI, professional tax, Labour Welfare Fund, income tax, bonus and gratuity, worked out for each person every month. Each can be switched off.</p>
      </div>
      <Note>
        The defaults follow the rules as of FY 2025-26. Check them against the latest government notifications each April. Changes apply the next time a month is calculated; locked months never
        change.
      </Note>
      <EmployerCard rules={rules} />
      <PfCard rules={rules} />
      <EsiCard rules={rules} />
      <PtCard rules={rules} />
      <LwfCard rules={rules} />
      <TdsCard rules={rules} />
      <BonusCard rules={rules} />
      <GratuityCard rules={rules} />
    </section>
  );
}

// ---- Card state and frame ----------------------------------------------------------

interface CardState<T> {
  draft: T;
  set: (patch: Partial<T>) => void;
  setDraft: React.Dispatch<React.SetStateAction<T>>;
  dirty: boolean;
  pending: boolean;
  error: string;
  save: (e: React.FormEvent) => void;
  discard: () => void;
  reset: () => ReturnType<typeof resetStatutoryRules>;
  refresh: () => void;
}

/** A card's draft, dirty state, save and reset. `pick` reads the card's part of the rules; `toPatch` turns the draft into what's saved. */
function useCard<T>(section: RuleSection, rules: StatutoryRules, pick: (r: StatutoryRules) => T, toPatch: (d: T) => Record<string, unknown>): CardState<T> {
  const router = useRouter();
  const saved = pick(rules);
  const [draft, setDraft] = useState<T>(saved);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  // What this card last saved, so it reads as saved while the page refreshes with the new rules.
  const [justSaved, setJustSaved] = useState<string | null>(null);
  const draftJson = JSON.stringify(draft);
  const dirty = draftJson !== JSON.stringify(saved) && draftJson !== justSaved;
  const settle = (next: T) => {
    setDraft(next);
    setJustSaved(JSON.stringify(next));
    setError("");
  };
  return {
    draft,
    setDraft,
    set: (patch) => setDraft((d) => ({ ...d, ...patch })),
    dirty,
    pending,
    error,
    save: (e) => {
      e.preventDefault();
      start(async () => {
        setError("");
        const res = await saveStatutoryRules(toPatch(draft));
        if (!res.ok) return setError(res.error);
        toast.success(res.message);
        settle(pick(res.rules));
        router.refresh();
      });
    },
    discard: () => {
      setDraft(saved);
      setError("");
    },
    reset: async () => {
      const res = await resetStatutoryRules(section);
      if (res.ok) settle(pick(res.rules));
      return res;
    },
    refresh: () => router.refresh(),
  };
}

function RuleCard<T>({
  id,
  title,
  description,
  card,
  enabled,
  onEnabled,
  offText,
  resettable = true,
  children,
}: {
  id: string;
  title: string;
  description: string;
  card: CardState<T>;
  /** Undefined for cards without an on/off switch */
  enabled?: boolean;
  onEnabled?: (on: boolean) => void;
  /** What happens while the rule is off */
  offText?: string;
  /** Company registrations have no defaults to go back to */
  resettable?: boolean;
  children: React.ReactNode;
}) {
  const on = enabled ?? true;
  return (
    <form onSubmit={card.save} noValidate aria-labelledby={`${id}-title`} className="overflow-hidden rounded-xl bg-surface shadow-card">
      <div className="space-y-5 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h4 id={`${id}-title`} className="text-title-3 text-ink">
              {title}
            </h4>
            <p className="mt-0.5 text-caption text-ink-3">{description}</p>
          </div>
          {enabled !== undefined && onEnabled && (
            <label className="flex min-h-11 shrink-0 items-center gap-2 text-body text-ink-2">
              {enabled ? "On" : "Off"}
              <Switch aria-label={`${title}: on`} checked={enabled} onCheckedChange={onEnabled} />
            </label>
          )}
        </div>
        {on ? children : <p className="rounded-lg bg-sunken px-4 py-3 text-body text-ink-2">{offText}</p>}
        <FormError>{card.error}</FormError>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-sunken px-4 py-3 sm:px-6">
        {resettable ? (
          <ConfirmButton
            variant="ghost"
            size="sm"
            className="max-md:h-11"
            aria-label={`Reset ${title} to the defaults`}
            title="Reset to the defaults?"
            description={`Puts ${title} back to the rules as of FY 2025-26, including its on/off switch. Unsaved changes here are lost. Months already calculated keep their numbers until you calculate them again.`}
            confirmLabel="Reset to defaults"
            action={card.reset}
            onDone={card.refresh}
          >
            <RotateCcw /> Reset to defaults
          </ConfirmButton>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          {card.dirty && (
            <>
              <span role="status" className="flex items-center gap-1.5 text-caption text-ink-2">
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
                Unsaved changes
              </span>
              <Button type="button" variant="ghost" className="max-md:h-11" onClick={card.discard} disabled={card.pending}>
                Discard
              </Button>
            </>
          )}
          <Button type="submit" variant="outline" className="max-md:h-11" disabled={card.pending || !card.dirty} aria-busy={card.pending || undefined}>
            {card.pending && <Loader2 className="animate-spin" />}
            Save
          </Button>
        </div>
      </div>
    </form>
  );
}

// ---- Small fields ------------------------------------------------------------------

/** A number box that lets the person clear it while typing; empty is NaN (or null when `nullable`). */
function NumInput({
  value,
  onValue,
  nullable,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: number | null;
  onValue: (v: number | null) => void;
  nullable?: boolean;
}) {
  const shown = value === null || Number.isNaN(value) ? "" : String(value);
  const [text, setText] = useState(shown);
  const [prev, setPrev] = useState(shown);
  // Follow changes from outside (discard, reset, save) without fighting the person's typing ("12." stays "12.").
  if (shown !== prev) {
    setPrev(shown);
    if (text === "" ? shown !== "" : Number(text) !== value) setText(shown);
  }
  return (
    <Input
      type="number"
      inputMode="decimal"
      step="any"
      min={0}
      value={text}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        onValue(t === "" ? (nullable ? null : Number.NaN) : Number(t));
      }}
      className={cn("tabular-nums", className)}
      {...props}
    />
  );
}

/** Label + number box with a unit (%, ₹, years) and a one-line hint. */
function NumField({ id, label, value, onValue, unit, hint, className }: { id: string; label: string; value: number; onValue: (v: number) => void; unit?: string; hint?: string; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <NumInput id={id} value={value} onValue={(v) => onValue(v ?? Number.NaN)} className={unit ? "pr-16" : undefined} aria-describedby={hint ? `${id}-hint` : undefined} />
        {unit && <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-caption text-ink-3 tabular-nums">{unit}</span>}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-caption text-ink-3">
          {hint}
        </p>
      )}
    </div>
  );
}

function SwitchRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-4 rounded-md border border-line p-3.5">
      <span>
        <span className="block text-body font-medium">{label}</span>
        <span className="block text-caption text-ink-3">{hint}</span>
      </span>
      <Switch aria-label={label} checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

const chip = "h-11 min-w-11 rounded-full px-3.5 tabular-nums md:h-9 data-[state=on]:border-transparent data-[state=on]:bg-brand data-[state=on]:text-on-brand";

/** A two- or three-way choice as pills. */
function Segmented<V extends string>({ label, value, options, onChange }: { label: string; value: V; options: [V, string][]; onChange: (v: V) => void }) {
  return (
    <ToggleGroup type="single" variant="outline" value={value} onValueChange={(v) => v && onChange(v as V)} aria-label={label} className="flex-wrap">
      {options.map(([v, text]) => (
        <ToggleGroupItem key={v} value={v} className={chip}>
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function MonthChips({ label, value, onChange }: { label: string; value: number[]; onChange: (v: number[]) => void }) {
  return (
    <ToggleGroup type="multiple" variant="outline" value={value.map(String)} onValueChange={(v) => onChange(FY_MONTHS.filter((m) => v.includes(String(m))))} aria-label={label} className="flex-wrap">
      {FY_MONTHS.map((m) => (
        <ToggleGroupItem key={m} value={String(m)} className={chip} aria-label={MONTH_LONG[m]}>
          {MONTH[m]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** Rows of "up to" + a value, add and remove. The last row's "up to" may be empty: "and above". */
function SlabRows<S extends { upTo: number | null }>({
  id,
  rows,
  onChange,
  limitLabel,
  valueKey,
  valueLabel,
  valueUnit,
  blank,
}: {
  id: string;
  rows: S[];
  onChange: (rows: S[]) => void;
  limitLabel: string;
  valueKey: keyof S & string;
  valueLabel: string;
  valueUnit: string;
  blank: S;
}) {
  const update = (i: number, patch: Partial<S>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-2 text-caption text-ink-3" aria-hidden>
        <span>{limitLabel}</span>
        <span>
          {valueLabel} ({valueUnit})
        </span>
      </div>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] items-center gap-2">
          <NumInput
            nullable
            id={`${id}-upto-${i}`}
            aria-label={`Row ${i + 1}: ${limitLabel.toLowerCase()}`}
            placeholder="And above"
            value={r.upTo}
            onValue={(v) => update(i, { upTo: v } as Partial<S>)}
          />
          <NumInput
            id={`${id}-val-${i}`}
            aria-label={`Row ${i + 1}: ${valueLabel.toLowerCase()}`}
            value={r[valueKey] as number}
            onValue={(v) => update(i, { [valueKey]: v ?? Number.NaN } as Partial<S>)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="max-md:size-11"
            aria-label={`Remove row ${i + 1}`}
            disabled={rows.length <= 1}
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
          >
            <X />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="max-md:h-11" onClick={() => onChange([...rows, { ...blank }])} disabled={rows.length >= 15}>
        <Plus /> Add a row
      </Button>
    </div>
  );
}

const ADD = "add:";

/**
 * Which state's schedule is open in a card: the chosen one if it's still on the list, else the
 * preferred (default) state, else the first. One state shows at a time, so the card stays short.
 */
function useOpenState(codes: string[], preferred: string) {
  const [chosen, setChosen] = useState<string | null>(null);
  const open = chosen && codes.includes(chosen) ? chosen : codes.includes(preferred) ? preferred : (codes[0] ?? null);
  return [open, setChosen] as const;
}

/**
 * One dropdown for the states of a card: the states set up (with whether each is collected) and,
 * below them, the states that can be added. Picking an added state creates its schedule and opens it.
 */
function StateSwitcher({
  id,
  label,
  codes,
  open,
  isOn,
  defaultState,
  onOpen,
  onAdd,
}: {
  id: string;
  label: string;
  codes: string[];
  open: string | null;
  isOn: (code: string) => boolean;
  defaultState: string;
  onOpen: (code: string) => void;
  onAdd: (code: string) => void;
}) {
  const sorted = [...codes].sort((a, b) => stateName(a).localeCompare(stateName(b)));
  const left = STATE_LIST.filter(([c]) => !codes.includes(c));
  const on = codes.filter(isOn).length;
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
      <div className="w-full space-y-1.5 sm:w-72">
        <Label htmlFor={id}>{label}</Label>
        <Select
          value={open ?? ""}
          onValueChange={(v) => {
            if (v.startsWith(ADD)) {
              const code = v.slice(ADD.length);
              onAdd(code);
              onOpen(code);
            } else onOpen(v);
          }}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue placeholder="Add a state" />
          </SelectTrigger>
          <SelectContent className="max-h-80">
            {sorted.length > 0 && (
              <SelectGroup>
                <SelectLabel className="text-caption text-ink-3">Set up ({sorted.length})</SelectLabel>
                {sorted.map((code) => (
                  <SelectItem key={code} value={code}>
                    {stateName(code)}
                    <span className="text-ink-3">
                      {code === defaultState ? " · default" : ""}
                      {isOn(code) ? "" : " · not collected"}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {sorted.length > 0 && left.length > 0 && <SelectSeparator />}
            {left.length > 0 && (
              <SelectGroup>
                <SelectLabel className="text-caption text-ink-3">Add a state</SelectLabel>
                {left.map(([code, name]) => (
                  <SelectItem key={code} value={ADD + code}>
                    <Plus aria-hidden className="size-3.5 text-ink-3" />
                    {name}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>
      </div>
      <p className="pb-2.5 text-caption text-ink-3 tabular-nums" aria-live="polite">
        {codes.length ? `${codes.length} ${codes.length === 1 ? "state" : "states"} set up, ${on} collected. Other states have none.` : "No states set up yet."}
      </p>
    </div>
  );
}

/** A state's block inside the professional tax and LWF cards. */
function StateBlock({ title, enabled, onEnabled, onRemove, children }: { title: string; enabled: boolean; onEnabled: (v: boolean) => void; onRemove: () => void; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-4 rounded-lg border border-line p-4">
      <legend className="sr-only">{title}</legend>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-body font-medium text-ink">{title}</span>
        <span className="flex items-center gap-1">
          <label className="flex min-h-11 items-center gap-2 pr-2 text-caption text-ink-2">
            {enabled ? "Collected" : "Not collected"}
            <Switch aria-label={`${title}: collected`} checked={enabled} onCheckedChange={onEnabled} />
          </label>
          <Button type="button" variant="ghost" size="icon" className="text-ink-3 hover:text-danger max-md:size-11" aria-label={`Remove ${title}`} onClick={onRemove}>
            <Trash2 />
          </Button>
        </span>
      </div>
      {enabled && children}
    </fieldset>
  );
}

const grid = "grid gap-4 sm:grid-cols-2";

// ---- Cards -------------------------------------------------------------------------

function EmployerCard({ rules }: { rules: StatutoryRules }) {
  const card = useCard(
    "employer",
    rules,
    (r) => r.employer,
    (d) => ({ employer: d }),
  );
  const d = card.draft;
  const text = (key: keyof typeof d, label: string, max: number, placeholder: string, upper = false) => (
    <div className="space-y-1.5">
      <Label htmlFor={`emp-${key}`}>{label}</Label>
      <Input
        id={`emp-${key}`}
        value={d[key]}
        maxLength={max}
        placeholder={placeholder}
        className={upper ? "uppercase" : undefined}
        onChange={(e) =>
          card.set({
            [key]: upper ? e.target.value.toUpperCase() : e.target.value,
          } as Partial<typeof d>)
        }
      />
    </div>
  );
  return (
    <RuleCard
      id="rules-employer"
      title="Company registrations"
      description="Printed on payslips and used in the PF (EPFO) and ESI (ESIC) upload files. Leave any you don't have empty."
      card={card}
      resettable={false}
    >
      <div className={grid}>
        {text("pfCode", "PF establishment code", 30, "e.g. TNMAS0012345000")}
        {text("esiCode", "ESI employer code", 30, "17 digits")}
        {text("pan", "Company PAN", 10, "AAACA1234A", true)}
        {text("tan", "TAN (for TDS)", 10, "CHEA12345B", true)}
        {text("ptNumber", "Professional tax number", 40, "As on the state's certificate")}
      </div>
    </RuleCard>
  );
}

function PfCard({ rules }: { rules: StatutoryRules }) {
  const card = useCard(
    "pf",
    rules,
    (r) => r.pf,
    (d) => ({ pf: d }),
  );
  const d = card.draft;
  return (
    <RuleCard
      id="rules-pf"
      title="Provident fund (PF)"
      description="Employee and company each pay 12% of wages up to ₹15,000. Part of the company's share goes to the pension scheme (EPS)."
      card={card}
      enabled={d.enabled}
      onEnabled={(enabled) => card.set({ enabled })}
      offText="Off: no PF is worked out. A salary part with the code PF, if any, is used instead."
    >
      <div className={grid}>
        <NumField id="pf-ee" label="Employee pays" unit="%" value={d.employeeRate} onValue={(employeeRate) => card.set({ employeeRate })} />
        <NumField id="pf-er" label="Company pays" unit="%" value={d.employerRate} onValue={(employerRate) => card.set({ employerRate })} />
        <NumField id="pf-ceiling" label="Wage ceiling" unit="₹/month" value={d.wageCeiling} onValue={(wageCeiling) => card.set({ wageCeiling })} hint="PF is worked out on wages up to this." />
        <NumField
          id="pf-eps"
          label="EPS (pension) share of the company's PF"
          unit="%"
          value={d.epsRate}
          onValue={(epsRate) => card.set({ epsRate })}
          hint="Always on wages up to the ceiling. The rest goes to EPF."
        />
        <NumField id="pf-edli" label="EDLI (life insurance)" unit="%" value={d.edliRate} onValue={(edliRate) => card.set({ edliRate })} hint="Paid by the company, on wages up to the ceiling." />
        <NumField id="pf-admin" label="PF admin charge" unit="%" value={d.adminRate} onValue={(adminRate) => card.set({ adminRate })} hint="Paid by the company." />
        <NumField
          id="pf-age"
          label="No pension share from age"
          unit="years"
          value={d.epsAgeLimit}
          onValue={(epsAgeLimit) => card.set({ epsAgeLimit })}
          hint="From this age the whole company share goes to EPF."
        />
      </div>
      <SwitchRow
        label="Cap PF wages at the ceiling"
        hint="Off: PF on full wages for everyone. People who opted for PF on full wages can be set one by one on their salary page."
        checked={d.capAtCeiling}
        onChange={(capAtCeiling) => card.set({ capAtCeiling })}
      />
      <SwitchRow
        label="Labour Codes 50% wage rule"
        hint="When allowances are more than half of the pay, the excess counts as wages for PF, bonus and gratuity."
        checked={d.labourCodeWages}
        onChange={(labourCodeWages) => card.set({ labourCodeWages })}
      />
    </RuleCard>
  );
}

function EsiCard({ rules }: { rules: StatutoryRules }) {
  const card = useCard(
    "esi",
    rules,
    (r) => r.esi,
    (d) => ({ esi: d }),
  );
  const d = card.draft;
  return (
    <RuleCard
      id="rules-esi"
      title="ESI"
      description="Employees' State Insurance: health cover for people earning up to ₹21,000 a month. Employee 0.75%, company 3.25% of gross."
      card={card}
      enabled={d.enabled}
      onEnabled={(enabled) => card.set({ enabled })}
      offText="Off: no ESI is worked out. A salary part with the code ESI, if any, is used instead."
    >
      <div className={grid}>
        <NumField id="esi-ee" label="Employee pays" unit="%" value={d.employeeRate} onValue={(employeeRate) => card.set({ employeeRate })} />
        <NumField id="esi-er" label="Company pays" unit="%" value={d.employerRate} onValue={(employerRate) => card.set({ employerRate })} />
        <NumField id="esi-limit" label="Covered while monthly gross is up to" unit="₹/month" value={d.wageLimit} onValue={(wageLimit) => card.set({ wageLimit })} />
        <NumField
          id="esi-low"
          label="Employee pays nothing at a daily wage up to"
          unit="₹/day"
          value={d.lowWageDaily}
          onValue={(lowWageDaily) => card.set({ lowWageDaily })}
          hint="The company still pays its share."
        />
      </div>
      <SwitchRow
        label="Keep cover to the end of the period"
        hint="Contribution periods are April to September and October to March. Someone covered at the start stays covered after a raise."
        checked={d.contributionPeriods}
        onChange={(contributionPeriods) => card.set({ contributionPeriods })}
      />
    </RuleCard>
  );
}

type PtDraft = { pt: StatutoryRules["pt"]; defaultState: string };

const NEW_PT = (code: string): PtSchedule => ({
  name: stateName(code),
  enabled: true,
  basis: "MONTHLY",
  collect: "LUMP",
  months: [],
  slabs: [{ upTo: null, amount: 0 }],
  special: null,
});

function PtCard({ rules }: { rules: StatutoryRules }) {
  const card = useCard(
    "pt",
    rules,
    (r): PtDraft => ({ pt: r.pt, defaultState: r.defaultState }),
    (d) => ({
      defaultState: d.defaultState,
      pt: {
        ...d.pt,
        states: Object.fromEntries(Object.entries(d.pt.states).map(([c, s]) => [c, { ...s, slabs: sortSlabs(s.slabs) }])),
      },
    }),
  );
  const { pt, defaultState } = card.draft;
  const setStates = (states: PtDraft["pt"]["states"]) => card.set({ pt: { ...pt, states } });
  const setState = (code: string, patch: Partial<PtSchedule>) => setStates({ ...pt.states, [code]: { ...pt.states[code]!, ...patch } });
  const codes = Object.keys(pt.states);
  const [open, setOpen] = useOpenState(codes, defaultState);
  return (
    <RuleCard
      id="rules-pt"
      title="Professional tax"
      description="A state tax on salaries. People pay their branch's state's tax; branches without a state use the default state. States not listed here have none."
      card={card}
      enabled={pt.enabled}
      onEnabled={(enabled) => card.set({ pt: { ...pt, enabled } })}
      offText="Off: no professional tax is worked out. A salary part with the code PT, if any, is used instead."
    >
      <div className="space-y-1.5">
        <Label htmlFor="pt-default">Default state</Label>
        <Select value={defaultState} onValueChange={(v) => card.set({ defaultState: v })}>
          <SelectTrigger id="pt-default" className="w-full sm:w-64" aria-describedby="pt-default-hint">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATE_LIST.map(([code, name]) => (
              <SelectItem key={code} value={code}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id="pt-default-hint" className="text-caption text-ink-3">
          Also used for the Labour Welfare Fund. Set a branch&apos;s own state in Settings → Branches.
        </p>
      </div>

      <StateSwitcher
        id="pt-state"
        label="Edit the rules for"
        codes={codes}
        open={open}
        isOn={(c) => pt.states[c]!.enabled}
        defaultState={defaultState}
        onOpen={setOpen}
        onAdd={(code) => setStates({ ...pt.states, [code]: NEW_PT(code) })}
      />

      {open &&
        pt.states[open] &&
        [open].map((code) => {
          const s = pt.states[code]!;
          const half = s.basis === "HALF_YEARLY";
          return (
            <StateBlock
              key={code}
              title={stateName(code)}
              enabled={s.enabled}
              onEnabled={(enabled) => setState(code, { enabled })}
              onRemove={() => setStates(Object.fromEntries(Object.entries(pt.states).filter(([c]) => c !== code)))}
            >
              <div className="space-y-2">
                <span className="block text-label text-ink">Slabs are on</span>
                <Segmented
                  label={`${stateName(code)}: slabs are on`}
                  value={s.basis}
                  options={[
                    ["MONTHLY", "The month's gross"],
                    ["HALF_YEARLY", "The half-year's gross"],
                  ]}
                  onChange={(basis) =>
                    setState(code, {
                      basis,
                      months: basis === "HALF_YEARLY" && !s.months.length ? [9, 3] : s.months,
                    })
                  }
                />
                {half && <p className="text-caption text-ink-3">Half-years are April to September and October to March, as in Tamil Nadu and Kerala.</p>}
              </div>
              {half && (
                <div className="space-y-2">
                  <span className="block text-label text-ink">Collected</span>
                  <Segmented
                    label={`${stateName(code)}: collected`}
                    value={s.collect}
                    options={[
                      ["LUMP", "In set months"],
                      ["SPREAD", "A sixth each month"],
                    ]}
                    onChange={(collect) => setState(code, { collect })}
                  />
                  {s.collect === "LUMP" && (
                    <>
                      <MonthChips label={`${stateName(code)}: months it's deducted in`} value={s.months} onChange={(months) => setState(code, { months })} />
                      <p className="text-caption text-ink-3">
                        {s.months.length ? `Deducted in ${s.months.map((m) => MONTH_LONG[m]).join(" and ")}.` : "Pick the months it's deducted in, usually September and March."}
                      </p>
                    </>
                  )}
                </div>
              )}
              <SlabRows
                id={`pt-${code}`}
                rows={s.slabs}
                onChange={(slabs) => setState(code, { slabs })}
                limitLabel={half ? "Half-year's gross up to" : "Month's gross up to"}
                valueKey="amount"
                valueLabel={half ? "Tax for the half-year" : "Tax"}
                valueUnit="₹"
                blank={{ upTo: null, amount: 0 }}
              />
              {!half && (
                <div className="space-y-3">
                  <SwitchRow
                    label="A different amount in one month"
                    hint="For the top slab, as in Karnataka and Maharashtra (₹300 in February)."
                    checked={s.special !== null}
                    onChange={(on) =>
                      setState(code, {
                        special: on ? { month: 2, amount: 300 } : null,
                      })
                    }
                  />
                  {s.special && (
                    <div className={grid}>
                      <div className="space-y-1.5">
                        <Label htmlFor={`pt-${code}-sm`}>Month</Label>
                        <Select
                          value={String(s.special.month)}
                          onValueChange={(v) =>
                            setState(code, {
                              special: { ...s.special!, month: Number(v) },
                            })
                          }
                        >
                          <SelectTrigger id={`pt-${code}-sm`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {FY_MONTHS.map((m) => (
                              <SelectItem key={m} value={String(m)}>
                                {MONTH_LONG[m]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <NumField id={`pt-${code}-sa`} label="Tax that month" unit="₹" value={s.special.amount} onValue={(amount) => setState(code, { special: { ...s.special!, amount } })} />
                    </div>
                  )}
                </div>
              )}
            </StateBlock>
          );
        })}
      {!codes.includes(defaultState) && <p className="text-caption text-ink-2">{stateName(defaultState)} (the default state) has no schedule here, so people there pay no professional tax.</p>}
    </RuleCard>
  );
}

function LwfCard({ rules }: { rules: StatutoryRules }) {
  const card = useCard(
    "lwf",
    rules,
    (r) => r.lwf,
    (d) => ({ lwf: d }),
  );
  const lwf = card.draft;
  const setStates = (states: StatutoryRules["lwf"]["states"]) => card.set({ states });
  const setState = (code: string, patch: Partial<LwfSchedule>) => setStates({ ...lwf.states, [code]: { ...lwf.states[code]!, ...patch } });
  const codes = Object.keys(lwf.states);
  const [open, setOpen] = useOpenState(codes, rules.defaultState);
  const addLwf = (code: string) =>
    setStates({
      ...lwf.states,
      [code]: { name: stateName(code), enabled: true, employee: 0, employer: 0, months: [12] },
    });
  return (
    <RuleCard
      id="rules-lwf"
      title="Labour Welfare Fund"
      description="A small state fund for workers' welfare, collected once or twice a year. Follows the same state as professional tax."
      card={card}
      enabled={lwf.enabled}
      onEnabled={(enabled) => card.set({ enabled })}
      offText="Off: no Labour Welfare Fund is worked out. A salary part with the code LWF, if any, is used instead."
    >
      <StateSwitcher id="lwf-state" label="Edit the rules for" codes={codes} open={open} isOn={(c) => lwf.states[c]!.enabled} defaultState={rules.defaultState} onOpen={setOpen} onAdd={addLwf} />

      {open &&
        lwf.states[open] &&
        [open].map((code) => {
          const s = lwf.states[code]!;
          return (
            <StateBlock
              key={code}
              title={stateName(code)}
              enabled={s.enabled}
              onEnabled={(enabled) => setState(code, { enabled })}
              onRemove={() => setStates(Object.fromEntries(Object.entries(lwf.states).filter(([c]) => c !== code)))}
            >
              <div className={grid}>
                <NumField id={`lwf-${code}-ee`} label="Employee pays" unit="₹" value={s.employee} onValue={(employee) => setState(code, { employee })} />
                <NumField id={`lwf-${code}-er`} label="Company pays" unit="₹" value={s.employer} onValue={(employer) => setState(code, { employer })} />
              </div>
              <div className="space-y-2">
                <span className="block text-label text-ink">Collected in</span>
                <MonthChips label={`${stateName(code)}: collected in`} value={s.months} onChange={(months) => setState(code, { months })} />
              </div>
            </StateBlock>
          );
        })}
    </RuleCard>
  );
}

function TdsCard({ rules }: { rules: StatutoryRules }) {
  const card = useCard(
    "tds",
    rules,
    (r) => r.tds,
    (d) => ({ tds: { ...d, NEW: tidyRegime(d.NEW), OLD: tidyRegime(d.OLD) } }),
  );
  const [regime, setRegime] = useState<"NEW" | "OLD">("NEW");
  const tds = card.draft;
  const r = tds[regime];
  const setRegimeRules = (patch: Partial<TaxRegimeRules>) => card.set(regime === "NEW" ? { NEW: { ...r, ...patch } } : { OLD: { ...r, ...patch } });
  const id = `tds-${regime.toLowerCase()}`;
  return (
    <RuleCard
      id="rules-tds"
      title="Income tax (TDS)"
      description="Tax deducted from salary each month: the year's tax on the expected income, spread over the months left. Each person's regime and declarations are on their salary page."
      card={card}
      enabled={tds.enabled}
      onEnabled={(enabled) => card.set({ enabled })}
      offText="Off: no income tax is worked out. A salary part with the code TDS, if any, is used instead."
    >
      <NumField
        id="tds-cess"
        label="Health and education cess"
        unit="%"
        value={tds.cess}
        onValue={(cess) => card.set({ cess })}
        hint="On tax plus surcharge, in both regimes."
        className="sm:max-w-[calc(50%-0.5rem)]"
      />
      <div className="space-y-4 rounded-lg border border-line p-4">
        <Segmented
          label="Regime"
          value={regime}
          options={[
            ["NEW", "New regime"],
            ["OLD", "Old regime"],
          ]}
          onChange={setRegime}
        />
        <div className={grid}>
          <NumField id={`${id}-std`} label="Standard deduction" unit="₹/year" value={r.standardDeduction} onValue={(standardDeduction) => setRegimeRules({ standardDeduction })} />
        </div>
        <div className="space-y-2">
          <span className="block text-label text-ink">Tax slabs (yearly taxable income)</span>
          <SlabRows
            key={regime}
            id={`${id}-slab`}
            rows={r.slabs}
            onChange={(slabs) => setRegimeRules({ slabs })}
            limitLabel="Income up to (₹)"
            valueKey="rate"
            valueLabel="Rate"
            valueUnit="%"
            blank={{ upTo: null, rate: 0 }}
          />
        </div>
        <div className={grid}>
          <NumField
            id={`${id}-rebup`}
            label="No tax while taxable income is up to"
            unit="₹/year"
            value={r.rebateUpTo}
            onValue={(rebateUpTo) => setRegimeRules({ rebateUpTo })}
            hint="The section 87A rebate."
          />
          <NumField id={`${id}-rebmax`} label="Most rebate" unit="₹" value={r.rebateMax} onValue={(rebateMax) => setRegimeRules({ rebateMax })} />
        </div>
        <div className="space-y-2">
          <span className="block text-label text-ink">Surcharge for high incomes</span>
          <span className="block text-caption text-ink-3">A percent added on the tax when income is above a limit. The highest limit that applies is used.</span>
          <SurchargeRows key={regime} id={`${id}-sur`} rows={r.surcharge} onChange={(surcharge) => setRegimeRules({ surcharge })} />
        </div>
      </div>
      <div className={grid}>
        <NumField id="tds-80c" label="Most for section 80C" unit="₹/year" value={tds.limit80C} onValue={(limit80C) => card.set({ limit80C })} hint="Old regime only: PF, PPF, insurance, ELSS." />
        <NumField id="tds-home" label="Most for home-loan interest" unit="₹/year" value={tds.limitHomeLoan} onValue={(limitHomeLoan) => card.set({ limitHomeLoan })} hint="Old regime only." />
      </div>
    </RuleCard>
  );
}

const tidyRegime = (r: TaxRegimeRules): TaxRegimeRules => ({
  ...r,
  slabs: sortSlabs(r.slabs),
  surcharge: [...r.surcharge].sort((a, b) => b.above - a.above),
});

function SurchargeRows({ id, rows, onChange }: { id: string; rows: TaxRegimeRules["surcharge"]; onChange: (rows: TaxRegimeRules["surcharge"]) => void }) {
  const update = (i: number, patch: Partial<TaxRegimeRules["surcharge"][number]>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      {rows.length > 0 && (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-2 text-caption text-ink-3" aria-hidden>
          <span>Income above (₹)</span>
          <span>Surcharge (%)</span>
        </div>
      )}
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] items-center gap-2">
          <NumInput id={`${id}-above-${i}`} aria-label={`Surcharge row ${i + 1}: income above`} value={r.above} onValue={(above) => update(i, { above: above ?? Number.NaN })} />
          <NumInput id={`${id}-rate-${i}`} aria-label={`Surcharge row ${i + 1}: rate`} value={r.rate} onValue={(rate) => update(i, { rate: rate ?? Number.NaN })} />
          <Button type="button" variant="ghost" size="icon" className="max-md:size-11" aria-label={`Remove surcharge row ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <X />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="max-md:h-11" onClick={() => onChange([...rows, { above: 0, rate: 0 }])} disabled={rows.length >= 10}>
        <Plus /> Add a row
      </Button>
    </div>
  );
}

function BonusCard({ rules }: { rules: StatutoryRules }) {
  const card = useCard(
    "bonus",
    rules,
    (r) => r.bonus,
    (d) => ({ bonus: d }),
  );
  const d = card.draft;
  return (
    <RuleCard
      id="rules-bonus"
      title="Bonus"
      description="Statutory bonus (Payment of Bonus Act): at least 8.33% of wages a year for people earning up to ₹21,000 a month."
      card={card}
      enabled={d.enabled}
      onEnabled={(enabled) => card.set({ enabled })}
      offText="Off: no bonus is worked out each month. Pay a yearly bonus as a payslip adjustment instead."
    >
      <div className="space-y-2">
        <span className="block text-label text-ink">How it&apos;s handled</span>
        <Segmented
          label="How bonus is handled"
          value={d.mode}
          options={[
            ["PROVISION", "Set aside each month"],
            ["MONTHLY", "Paid with the salary each month"],
          ]}
          onChange={(mode) => card.set({ mode })}
        />
        <p className="text-caption text-ink-3">{d.mode === "PROVISION" ? "Shown as a company cost on each payslip and paid out once a year." : "Added to each month's pay as an earning."}</p>
      </div>
      <div className={grid}>
        <NumField id="bonus-rate" label="Bonus rate" unit="%" value={d.rate} onValue={(rate) => card.set({ rate })} hint="8.33% is the least; up to 20% is allowed." />
        <NumField id="bonus-elig" label="Only for wages up to" unit="₹/month" value={d.eligibleUpTo} onValue={(eligibleUpTo) => card.set({ eligibleUpTo })} />
        <NumField
          id="bonus-ceil"
          label="Worked out on wages up to"
          unit="₹/month"
          value={d.calcCeiling}
          onValue={(calcCeiling) => card.set({ calcCeiling })}
          hint="₹7,000 or the state's minimum wage, whichever is higher."
        />
      </div>
    </RuleCard>
  );
}

function GratuityCard({ rules }: { rules: StatutoryRules }) {
  const card = useCard(
    "gratuity",
    rules,
    (r) => r.gratuity,
    (d) => ({ gratuity: d }),
  );
  const d = card.draft;
  return (
    <RuleCard
      id="rules-gratuity"
      title="Gratuity"
      description="Set aside each month and paid when someone leaves after 5 years: 15 days' wages for each year worked."
      card={card}
      enabled={d.enabled}
      onEnabled={(enabled) => card.set({ enabled })}
      offText="Off: no gratuity is set aside each month."
    >
      <NumField
        id="gratuity-rate"
        label="Set aside each month"
        unit="% of wages"
        value={d.rate}
        onValue={(rate) => card.set({ rate })}
        hint="15 of 26 working days a year, over 12 months, is about 4.81%."
        className="sm:max-w-[calc(50%-0.5rem)]"
      />
    </RuleCard>
  );
}
