"use client";

import { ArrowDown, ArrowUp, CircleAlert, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { DrawerContent, drawerBody, drawerDescription, drawerFooter, drawerHeader, drawerTitle } from "@/components/requests/drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import {
  deletePriority,
  deleteStage,
  deleteTaskField,
  deleteTaskType,
  reorderTaskSetup,
  savePriority,
  saveStage,
  saveTaskField,
  saveTaskType,
  type TaskResult,
} from "@/lib/actions/tasks";
import type { TaskSetup } from "@/lib/tasks/queries";
import { cn } from "@/lib/utils";
import { FIELD_KIND_LABEL, FIELD_KINDS, TASK_TONES, TONE_LABEL, type FieldKind, type SetupKind, type TaskTone } from "@/lib/validations/tasks";
import { FieldError } from "./field-inputs";
import { PriorityChip, StageChip } from "./task-chips";

type Stage = TaskSetup["stages"][number];
type Type = TaskSetup["types"][number];
type Priority = TaskSetup["priorities"][number];
type Field = TaskSetup["fields"][number];
type Editing = { kind: "stage"; item: Stage | null } | { kind: "type"; item: Type | null } | { kind: "priority"; item: Priority | null } | { kind: "field"; item: Field | null };

const off = <span className="ml-2 rounded-full bg-sunken px-2 text-caption text-ink-3">Off</span>;
const days = (n: number | null) => (n === null ? "No default due date" : n === 0 ? "Due the same day" : `Due in ${n} day${n === 1 ? "" : "s"}`);

/** tasks.manage: stages, task types, priorities and custom fields. */
export function SetupPanel({ setup }: { setup: TaskSetup }) {
  const [editing, setEditing] = useState<Editing | null>(null);
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <SetupCard
        kind="stage"
        title="Stages"
        description="The steps a task moves through. Reaching a done stage finishes the task."
        items={setup.stages}
        name={(s) => s.name}
        render={(s) => (
          <>
            <StageChip stage={s} />
            {!s.isActive && off}
            <span className="ml-auto text-caption text-ink-3 tabular-nums">
              {s.tasks} task{s.tasks === 1 ? "" : "s"}
            </span>
          </>
        )}
        onAdd={() => setEditing({ kind: "stage", item: null })}
        onEdit={(item) => setEditing({ kind: "stage", item })}
        onDelete={(s) => deleteStage(s.id)}
      />
      <SetupCard
        kind="priority"
        title="Priorities"
        description="Each priority sets a default due date, which people can still change."
        items={setup.priorities}
        name={(p) => p.name}
        render={(p) => (
          <>
            <PriorityChip priority={p} />
            {!p.isActive && off}
            <span className="ml-auto text-caption text-ink-3 tabular-nums">{days(p.dueInDays)}</span>
          </>
        )}
        onAdd={() => setEditing({ kind: "priority", item: null })}
        onEdit={(item) => setEditing({ kind: "priority", item })}
        onDelete={(p) => deletePriority(p.id)}
      />
      <SetupCard
        kind="type"
        title="Task types"
        description="Kinds of work, such as Client work or Support. Each can have its own extra fields."
        items={setup.types}
        name={(t) => t.name}
        render={(t) => (
          <>
            <span className="font-medium text-ink">{t.name}</span>
            {!t.isActive && off}
            <span className="ml-auto text-caption text-ink-3 tabular-nums">
              {setup.fields.filter((f) => f.typeId === t.id).length} field{setup.fields.filter((f) => f.typeId === t.id).length === 1 ? "" : "s"} · {t.tasks} task{t.tasks === 1 ? "" : "s"}
            </span>
          </>
        )}
        onAdd={() => setEditing({ kind: "type", item: null })}
        onEdit={(item) => setEditing({ kind: "type", item })}
        onDelete={(t) => deleteTaskType(t.id)}
      />
      <SetupCard
        kind="field"
        title="Extra fields"
        description="Questions a task asks, for every task or for one task type."
        items={setup.fields}
        name={(f) => f.label}
        render={(f) => (
          <>
            <span className="min-w-0 truncate font-medium text-ink">
              {f.label}
              {f.required && <span className="font-normal text-ink-3"> · required</span>}
            </span>
            {!f.isActive && off}
            <span className="ml-auto shrink-0 text-caption text-ink-3">
              {FIELD_KIND_LABEL[f.kind]} · {f.typeName ?? "Every task"}
            </span>
          </>
        )}
        empty="No extra fields yet. Add one to ask for things like the client name or hours spent."
        onAdd={() => setEditing({ kind: "field", item: null })}
        onEdit={(item) => setEditing({ kind: "field", item })}
        onDelete={(f) => deleteTaskField(f.id)}
      />
      <SetupSheet editing={editing} onClose={() => setEditing(null)} types={setup.types} />
    </div>
  );
}

function SetupCard<I extends { id: number }>({
  kind,
  title,
  description,
  items,
  name,
  render,
  empty,
  onAdd,
  onEdit,
  onDelete,
}: {
  kind: SetupKind;
  title: string;
  description: string;
  items: I[];
  name: (i: I) => string;
  render: (i: I) => React.ReactNode;
  empty?: string;
  onAdd: () => void;
  onEdit: (i: I) => void;
  onDelete: (i: I) => Promise<TaskResult>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<TaskResult>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.message);
      router.refresh();
    });
  const move = (index: number, by: -1 | 1) => {
    const ids = items.map((i) => i.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    run(() => reorderTaskSetup(kind, ids));
  };

  return (
    <section className="overflow-hidden rounded-xl bg-surface shadow-card" aria-busy={pending || undefined}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <h3 className="text-title-3 text-ink">{title}</h3>
          <p className="mt-0.5 text-caption text-ink-3">{description}</p>
        </div>
        <Button variant="outline" size="sm" onClick={onAdd}>
          <Plus /> Add
        </Button>
      </div>
      {items.length === 0 ? (
        <p className="px-5 py-6 text-body text-ink-2">{empty ?? "Nothing here yet."}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((item, i) => (
            <li key={item.id} className="flex items-center gap-2 py-1.5 pr-2 pl-5">
              <div className="flex min-w-0 flex-1 items-center gap-2 py-1.5">{render(item)}</div>
              <div className="flex shrink-0 items-center">
                <Button variant="ghost" size="icon-sm" aria-label={`Move ${name(item)} up`} disabled={pending || i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Move ${name(item)} down`} disabled={pending || i === items.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Edit ${name(item)}`} onClick={() => onEdit(item)}>
                  <Pencil />
                </Button>
                <Button variant="ghost" size="icon-sm" className="text-danger" aria-label={`Delete ${name(item)}`} disabled={pending} onClick={() => run(() => onDelete(item))}>
                  <Trash2 />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const TITLES: Record<SetupKind, [string, string]> = {
  stage: ["New stage", "Edit stage"],
  type: ["New task type", "Edit task type"],
  priority: ["New priority", "Edit priority"],
  field: ["New extra field", "Edit extra field"],
};

function SwitchRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-4 rounded-lg border border-line p-3.5">
      <span>
        <span className="block text-body font-medium">{label}</span>
        <span className="block text-caption text-ink-3">{hint}</span>
      </span>
      <Switch aria-label={label} checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

function SetupSheet({ editing, onClose, types }: { editing: Editing | null; onClose: () => void; types: Type[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [isDone, setIsDone] = useState(false);
  const [dueInDays, setDueInDays] = useState("");
  const [tone, setTone] = useState<TaskTone>("weeklyoff");
  const [kind, setKind] = useState<FieldKind>("TEXT");
  const [options, setOptions] = useState<string[]>([]);
  const [option, setOption] = useState("");
  const [required, setRequired] = useState(false);
  const [typeId, setTypeId] = useState("all");
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});

  useEffect(() => {
    if (!editing) return;
    const i = editing.item;
    setName(i ? ("label" in i ? i.label : i.name) : "");
    setIsActive(i?.isActive ?? true);
    setIsDone(editing.kind === "stage" ? (editing.item?.isDone ?? false) : false);
    setDueInDays(editing.kind === "priority" && editing.item?.dueInDays != null ? String(editing.item.dueInDays) : "");
    setTone(editing.kind === "priority" ? (editing.item?.tone ?? "weeklyoff") : "weeklyoff");
    setKind(editing.kind === "field" ? (editing.item?.kind ?? "TEXT") : "TEXT");
    setOptions(editing.kind === "field" ? (editing.item?.options ?? []) : []);
    setOption("");
    setRequired(editing.kind === "field" ? (editing.item?.required ?? false) : false);
    setTypeId(editing.kind === "field" && editing.item?.typeId ? String(editing.item.typeId) : "all");
    setErrors({});
  }, [editing]);

  const addOption = () => {
    const o = option.trim();
    if (!o) return;
    if (!options.includes(o)) setOptions([...options, o]);
    setOption("");
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const id = editing.item?.id ?? null;
    start(async () => {
      setErrors({});
      const res =
        editing.kind === "stage"
          ? await saveStage(id, { name, isDone, isActive })
          : editing.kind === "type"
            ? await saveTaskType(id, { name, isActive })
            : editing.kind === "priority"
              ? await savePriority(id, { name, dueInDays: dueInDays === "" ? null : Number(dueInDays), tone, isActive })
              : await saveTaskField(id, { label: name, kind, options: kind === "SELECT" ? options : [], required, typeId: typeId === "all" ? null : Number(typeId), isActive });
      if (!res.ok) {
        const key = res.field === "label" ? "name" : res.field && ["name", "dueInDays", "tone", "kind", "options", "typeId"].includes(res.field) ? res.field : "form";
        return setErrors({ [key]: res.error });
      }
      toast.success(res.message);
      onClose();
      router.refresh();
    });
  };

  const k = editing?.kind;
  return (
    <Sheet open={!!editing} onOpenChange={(o) => !o && !pending && onClose()}>
      <DrawerContent size="form">
        {editing && (
          <>
            <SheetHeader className={drawerHeader}>
              <SheetTitle className={drawerTitle}>{TITLES[editing.kind][editing.item ? 1 : 0]}</SheetTitle>
              <SheetDescription className={drawerDescription}>Changes apply to every task straight away.</SheetDescription>
            </SheetHeader>
            <form id="task-setup-form" onSubmit={save} noValidate className={cn(drawerBody, "space-y-5")}>
              <div className="space-y-1.5">
                <Label htmlFor="setup-name">{k === "field" ? "Label" : "Name"}</Label>
                <Input
                  id="setup-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={k === "stage" ? 40 : k === "priority" ? 30 : 60}
                  placeholder={k === "stage" ? "e.g. Waiting for client" : k === "type" ? "e.g. Client work" : k === "priority" ? "e.g. Urgent" : "e.g. Client name"}
                  aria-invalid={!!errors.name}
                />
                <FieldError message={errors.name} />
              </div>

              {k === "stage" && <SwitchRow label="Done stage" hint="Moving a task here finishes it and tells the person who gave it." checked={isDone} onChange={setIsDone} />}

              {k === "priority" && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="setup-due">Default due date (days after the task is given)</Label>
                    <Input id="setup-due" type="number" inputMode="numeric" min={0} max={365} value={dueInDays} onChange={(e) => setDueInDays(e.target.value)} placeholder="No default" className="tabular-nums sm:w-40" aria-invalid={!!errors.dueInDays} />
                    {errors.dueInDays ? <FieldError message={errors.dueInDays} /> : <p className="text-caption text-ink-3">0 means due the same day. Leave empty for no default.</p>}
                  </div>
                  <fieldset className="space-y-2">
                    <legend className="text-label font-medium text-ink">Colour</legend>
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
                      {TASK_TONES.map((t) => (
                        <button
                          key={t}
                          type="button"
                          role="radio"
                          aria-checked={tone === t}
                          aria-label={TONE_LABEL[t]}
                          onClick={() => setTone(t)}
                          className={cn("rounded-full p-1 outline-none focus-visible:ring-2 focus-visible:ring-brand", tone === t ? "ring-2 ring-ink" : "ring-1 ring-line")}
                        >
                          <PriorityChip priority={{ name: name.trim() || TONE_LABEL[t], tone: t }} />
                        </button>
                      ))}
                    </div>
                  </fieldset>
                </>
              )}

              {k === "field" && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="setup-kind">Kind</Label>
                      <Select value={kind} onValueChange={(v) => setKind(v as FieldKind)}>
                        <SelectTrigger id="setup-kind" className="w-full" aria-invalid={!!errors.kind}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FIELD_KINDS.map((x) => (
                            <SelectItem key={x} value={x}>
                              {FIELD_KIND_LABEL[x]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FieldError message={errors.kind} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="setup-type">Shown on</Label>
                      <Select value={typeId} onValueChange={setTypeId}>
                        <SelectTrigger id="setup-type" className="w-full" aria-invalid={!!errors.typeId}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">Every task</SelectItem>
                          {types.map((t) => (
                            <SelectItem key={t.id} value={String(t.id)}>
                              {t.name} tasks{!t.isActive && " (off)"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FieldError message={errors.typeId} />
                    </div>
                  </div>
                  {kind === "SELECT" && (
                    <fieldset className="space-y-2 rounded-lg border border-line p-3.5">
                      <legend className="px-1 text-body font-medium">Choices</legend>
                      {options.length > 0 && (
                        <ul className="flex flex-wrap gap-1.5">
                          {options.map((o) => (
                            <li key={o} className="flex items-center gap-1 rounded-full border border-line bg-glass py-0.5 pr-0.5 pl-3 text-body text-ink">
                              {o}
                              <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${o}`} onClick={() => setOptions(options.filter((x) => x !== o))}>
                                <X />
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="flex gap-2">
                        <Input
                          aria-label="New choice"
                          value={option}
                          maxLength={60}
                          onChange={(e) => setOption(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addOption();
                            }
                          }}
                          placeholder="e.g. Website"
                        />
                        <Button type="button" variant="outline" onClick={addOption}>
                          <Plus /> Add
                        </Button>
                      </div>
                      <FieldError message={errors.options} />
                    </fieldset>
                  )}
                  <SwitchRow label="Required" hint={kind === "CHECKBOX" ? "The box must be ticked to save the task." : "A task can't be saved without an answer."} checked={required} onChange={setRequired} />
                </>
              )}

              <SwitchRow label="In use" hint="Turned-off items can't be picked for new tasks but stay on old ones." checked={isActive} onChange={setIsActive} />

              {errors.form && (
                <p role="alert" className="flex gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
                  <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {errors.form}
                </p>
              )}
            </form>
            <SheetFooter className={drawerFooter}>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" form="task-setup-form" disabled={pending} aria-busy={pending || undefined}>
                {pending && <Loader2 className="animate-spin" />}
                {editing.item ? "Save" : "Add"}
              </Button>
            </SheetFooter>
          </>
        )}
      </DrawerContent>
    </Sheet>
  );
}
