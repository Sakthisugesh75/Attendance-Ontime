"use client";

import { ChevronDown, Info, Loader2, Search } from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PhoneWebPeople, PhoneWebRole } from "@/app/(dashboard)/settings/data";
import { savePhoneWeb, savePhoneWebDepartment, savePhoneWebPerson } from "@/lib/actions/settings";
import { choiceOf, phoneWebSource, websiteOnPhoneAllowed, type PhoneWebChoice } from "@/lib/phone-web-rule";
import { cn } from "@/lib/utils";
import { SettingsCard, SettingsSection } from "./section";

type Person = PhoneWebPeople["people"][number];
type Department = PhoneWebPeople["departments"][number];

const PAGE = 50;

/**
 * Settings → Mobile app → Phone browser: who must use the app on an Android phone instead of the
 * website in its browser. Set it per role, per department or per person; the most specific setting
 * wins (lib/phone-web-rule.ts), and every person's row shows the result and where it comes from.
 */
export function PhoneWebCard({ roles, people, isSuperAdmin }: { roles: PhoneWebRole[]; people: PhoneWebPeople; isSuperAdmin: boolean }) {
  const [roleState, setRoleState] = useState(() => Object.fromEntries(roles.map((r) => [r.id, r.phoneWeb])) as Record<number, boolean>);
  const [deptState, setDeptState] = useState(() => Object.fromEntries(people.departments.map((d) => [d.id, choiceOf(d.phoneWeb)])) as Record<number, PhoneWebChoice>);
  const [personState, setPersonState] = useState(() => Object.fromEntries(people.people.map((p) => [p.id, choiceOf(p.phoneWeb)])) as Record<number, PhoneWebChoice>);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  const deptName = useMemo(() => new Map(people.departments.map((d) => [d.id, d.name])), [people.departments]);
  const roleSwitch = (p: Person) => (p.roleId != null && p.roleId in roleState ? roleState[p.roleId] : p.rolePhoneWeb);
  const inputs = (p: Person) => ({
    role: roleSwitch(p),
    department: p.departmentId != null ? toValue(deptState[p.departmentId] ?? "follow") : null,
    person: toValue(personState[p.id] ?? "follow"),
  });
  const allowed = (p: Person) => websiteOnPhoneAllowed(inputs(p));
  const appOnlyCount = people.people.filter((p) => !allowed(p)).length;

  /** Saves with the new value shown at once, and puts the old one back if the server says no. */
  function save<T>(key: string, set: (v: T) => void, next: T, prev: T, run: () => ReturnType<typeof savePhoneWeb>) {
    setBusy(key);
    set(next);
    start(async () => {
      const res = await run();
      setBusy(null);
      if (res.ok) toast.success(res.message);
      else {
        set(prev);
        toast.error(res.error);
      }
    });
  }
  const changeRole = (r: PhoneWebRole, v: boolean) => save(`r${r.id}`, (x: boolean) => setRoleState((s) => ({ ...s, [r.id]: x })), v, !v, () => savePhoneWeb(r.id, v));
  const changeDept = (d: Department, v: PhoneWebChoice) =>
    save(`d${d.id}`, (x: PhoneWebChoice) => setDeptState((s) => ({ ...s, [d.id]: x })), v, deptState[d.id] ?? "follow", () => savePhoneWebDepartment(d.id, v));
  const changePerson = (p: Person, v: PhoneWebChoice) =>
    save(`p${p.id}`, (x: PhoneWebChoice) => setPersonState((s) => ({ ...s, [p.id]: x })), v, personState[p.id] ?? "follow", () => savePhoneWebPerson(p.id, v));

  const personRow = (p: Person) => {
    const ok = allowed(p);
    const source = phoneWebSource(inputs(p));
    const from = source === "person" ? "set for this person" : source === "department" ? `from ${deptName.get(p.departmentId!) ?? "the department"}` : `from the ${p.roleName} role`;
    const locked = p.superAdmin && !isSuperAdmin;
    return (
      <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-medium text-ink">{p.name}</p>
          <p className="text-caption text-ink-3">
            <span className="tabular-nums">{p.code}</span> · {p.roleName}
            {p.departmentId != null && ` · ${deptName.get(p.departmentId)}`}
          </p>
          <p className={cn("text-caption", ok ? "text-ink-2" : "font-medium text-ink")}>
            {ok ? "Website or mobile app" : "Mobile app only on phones"} <span className="font-normal text-ink-3">({from})</span>
            {locked && <span className="text-ink-3"> · only a Super Admin can change this</span>}
          </p>
        </div>
        {busy === `p${p.id}` && <Loader2 aria-hidden className="size-4 animate-spin text-ink-3" />}
        <ChoiceSelect
          value={personState[p.id] ?? "follow"}
          onChange={(v) => changePerson(p, v)}
          disabled={locked || busy === `p${p.id}`}
          label={`Phone browser for ${p.name}`}
          followLabel={p.departmentId != null && (deptState[p.departmentId] ?? "follow") !== "follow" ? "Same as department" : "Same as role"}
        />
      </li>
    );
  };

  return (
    <SettingsSection
      title="Phone browser"
      description="Choose who must use the Attendance Desk mobile app on an Android phone. They can't sign in to the website in a phone browser, and anyone already signed in there is asked to use the mobile app. Computers aren't affected: everyone can still use the website on a computer. Set it for a role, a department or one person: a person's own setting comes first, then their department's, then their role's."
    >
      <SettingsCard>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-label text-ink">Website in a phone browser</p>
          <p className="text-caption text-ink-3 tabular-nums">
            {appOnlyCount === 0 ? "Allowed for everyone" : `Mobile app only for ${appOnlyCount} of ${people.people.length} ${people.people.length === 1 ? "person" : "people"}`}
          </p>
        </div>

        <Tabs defaultValue="roles" className="gap-4">
          <TabsList className="max-w-full overflow-x-auto">
            <TabsTrigger value="roles">By role</TabsTrigger>
            <TabsTrigger value="departments">By department</TabsTrigger>
            <TabsTrigger value="people">By person</TabsTrigger>
          </TabsList>

          <TabsContent value="roles">
            <ul className="divide-y divide-line overflow-hidden rounded-lg bg-glass ring-1 ring-line ring-inset">
              {roles.map((r) => {
                const on = roleState[r.id] ?? true;
                const locked = r.systemKey === "SUPER_ADMIN" && !isSuperAdmin;
                const id = `phone-web-${r.id}`;
                return (
                  <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <label htmlFor={id} className="block truncate text-body font-medium text-ink">
                        {r.name}
                      </label>
                      <p className="text-caption text-ink-3 tabular-nums">
                        {r.people === 1 ? "1 person" : `${r.people} people`} · {on ? "Website or mobile app" : "Mobile app only on phones"}
                        {locked && " · only a Super Admin can change this"}
                      </p>
                    </div>
                    {busy === `r${r.id}` && <Loader2 aria-hidden className="size-4 animate-spin text-ink-3" />}
                    <span aria-hidden className="hidden text-caption text-ink-2 sm:inline">
                      {on ? "Allowed" : "Mobile app only"}
                    </span>
                    <Switch id={id} checked={on} disabled={locked || busy === `r${r.id}`} aria-busy={busy === `r${r.id}`} onCheckedChange={(v) => changeRole(r, v)} />
                  </li>
                );
              })}
            </ul>
          </TabsContent>

          <TabsContent value="departments" className="space-y-3">
            {!people.canEditDepartments && (
              <p className="text-caption text-ink-3">A department&apos;s setting covers everyone in it, so only someone who can see every employee can change it. You can still set the people in your list one by one.</p>
            )}
            {people.departments.length === 0 ? (
              <p className="rounded-lg bg-glass px-4 py-6 text-center text-body text-ink-2 ring-1 ring-line ring-inset">No departments yet. Add them in Settings → Departments.</p>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-lg bg-glass ring-1 ring-line ring-inset">
                {people.departments.map((d) => (
                  <DepartmentRow
                    key={d.id}
                    department={d}
                    choice={deptState[d.id] ?? "follow"}
                    members={people.people.filter((p) => p.departmentId === d.id)}
                    appOnly={(p) => !allowed(p)}
                    busy={busy === `d${d.id}`}
                    disabled={!people.canEditDepartments}
                    onChange={(v) => changeDept(d, v)}
                    personRow={personRow}
                  />
                ))}
              </ul>
            )}
          </TabsContent>

          <TabsContent value="people">
            <PeopleList people={people.people} departments={people.departments} personRow={personRow} />
          </TabsContent>
        </Tabs>

        <p className="flex items-start gap-2 text-caption text-ink-3">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Computers, tablets and iPhones are not affected (there is no iPhone app yet). Android phones are caught in &ldquo;Desktop site&rdquo; mode too. This stops everyday
            use; someone with technical skills could still get around it.
          </span>
        </p>
      </SettingsCard>
    </SettingsSection>
  );
}

const toValue = (c: PhoneWebChoice): boolean | null => (c === "allow" ? true : c === "app" ? false : null);

function ChoiceSelect({ value, onChange, disabled, label, followLabel }: { value: PhoneWebChoice; onChange: (v: PhoneWebChoice) => void; disabled?: boolean; label: string; followLabel: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as PhoneWebChoice)} disabled={disabled}>
      <SelectTrigger className="w-52" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="follow">{followLabel}</SelectItem>
        <SelectItem value="app">Mobile app only</SelectItem>
        <SelectItem value="allow">Website allowed</SelectItem>
      </SelectContent>
    </Select>
  );
}

function DepartmentRow({
  department,
  choice,
  members,
  appOnly,
  busy,
  disabled,
  onChange,
  personRow,
}: {
  department: Department;
  choice: PhoneWebChoice;
  members: Person[];
  appOnly: (p: Person) => boolean;
  busy: boolean;
  disabled: boolean;
  onChange: (v: PhoneWebChoice) => void;
  personRow: (p: Person) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const blocked = members.filter(appOnly).length;
  const listId = `phone-web-dept-${department.id}`;
  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-medium text-ink">{department.name}</p>
          <p className="text-caption text-ink-3 tabular-nums">
            {members.length === 1 ? "1 person" : `${members.length} people`}
            {members.length > 0 && ` · mobile app only for ${blocked}`}
          </p>
        </div>
        {busy && <Loader2 aria-hidden className="size-4 animate-spin text-ink-3" />}
        <ChoiceSelect value={choice} onChange={onChange} disabled={disabled || busy} label={`Phone browser for ${department.name}`} followLabel="Each person's role" />
        {members.length > 0 && (
          <Button type="button" variant="ghost" size="sm" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)}>
            {open ? "Hide people" : "Choose people"}
            <ChevronDown aria-hidden className={cn("transition-transform", open && "rotate-180")} />
          </Button>
        )}
      </div>
      {open && (
        <ul id={listId} className="divide-y divide-line border-t border-line bg-sunken/60">
          {members.map(personRow)}
        </ul>
      )}
    </li>
  );
}

function PeopleList({ people, departments, personRow }: { people: Person[]; departments: Department[]; personRow: (p: Person) => React.ReactNode }) {
  const [query, setQuery] = useState("");
  const [dept, setDept] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const q = query.trim().toLowerCase();
  const list = people.filter(
    (p) => (dept === "all" || (dept === "none" ? p.departmentId == null : p.departmentId === Number(dept))) && (!q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)),
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-48 flex-1">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-3" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShown(PAGE);
            }}
            placeholder="Search name or code"
            aria-label="Search name or code"
            className="pl-10"
          />
        </div>
        <Select
          value={dept}
          onValueChange={(v) => {
            setDept(v);
            setShown(PAGE);
          }}
        >
          <SelectTrigger className="w-52" aria-label="Department">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All departments</SelectItem>
            {departments.map((d) => (
              <SelectItem key={d.id} value={String(d.id)}>
                {d.name}
              </SelectItem>
            ))}
            <SelectItem value="none">No department</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {list.length === 0 ? (
        <p className="rounded-lg bg-glass px-4 py-6 text-center text-body text-ink-2 ring-1 ring-line ring-inset">{q ? `No one matches "${query.trim()}".` : "No one with a sign-in here."}</p>
      ) : (
        <>
          <ul className="divide-y divide-line overflow-hidden rounded-lg bg-glass ring-1 ring-line ring-inset">{list.slice(0, shown).map(personRow)}</ul>
          {list.length > shown && (
            <div className="flex items-center justify-between gap-2">
              <p className="text-caption text-ink-3 tabular-nums">
                Showing {shown} of {list.length}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => setShown((s) => s + PAGE)}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
