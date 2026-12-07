"use client";

import { CircleAlert, Loader2, Pause, Pencil, Play, Plus, Repeat, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/layout/page-header";
import * as T from "@/components/reports/table-styles";
import { DrawerContent, drawerBody, drawerDescription, drawerFooter, drawerHeader, drawerTitle } from "@/components/requests/drawer";
import { EmployeeCombobox, type EntryEmployee } from "@/components/requests/employee-combobox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { deleteRecurrence, saveRecurrence, setRecurrenceActive, type TaskResult } from "@/lib/actions/tasks";
import type { RecurrenceRow, TaskSetup } from "@/lib/tasks/queries";
import { ordinal, repeatLabel } from "@/lib/tasks/rules";
import { formatDate, istDate, WEEKDAYS } from "@/lib/time";
import { cn } from "@/lib/utils";
import { fieldsForType, type Frequency } from "@/lib/validations/tasks";
import { FieldError, FieldInputs, toDraft, type DraftValues } from "./field-inputs";
import { PriorityChip } from "./task-chips";

const dueLabel = (n: number | null) => (n === null ? "No due date" : n === 0 ? "Due the same day" : `Due in ${n} day${n === 1 ? "" : "s"}`);

/** Recurring tasks: list, add, edit, pause / restart, delete. */
export function RecurringPanel({ rows, setup, people, meId }: { rows: RecurrenceRow[]; setup: TaskSetup; people: EntryEmployee[]; meId: number | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<RecurrenceRow | null>(null);
  const [open, setOpen] = useState(false);
  const canAdd = people.length > 0;
  const edit = (r: RecurrenceRow | null) => {
    setEditing(r);
    setOpen(true);
  };
  const run = (fn: () => Promise<TaskResult>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.message);
      router.refresh();
    });

  return (
    <section className={T.tablePanel} aria-busy={pending || undefined}>
      <div className={cn(T.toolbar, "justify-between")}>
        <p className="text-body text-ink-2">Each one is given early in the morning on its day, and the person gets a notification.</p>
        {canAdd && (
          <Button variant="outline" size="sm" onClick={() => edit(null)}>
            <Plus /> New recurring task
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <EmptyState
          icon={Repeat}
          art="clipboard"
          title="No recurring tasks"
          action={
            canAdd && (
              <Button variant="outline" onClick={() => edit(null)}>
                <Plus /> New recurring task
              </Button>
            )
          }
        >
          For work that comes back, like a weekly stock check or the month-end report.
        </EmptyState>
      ) : (
        <>
          <Table className="hidden md:table">
            <TableHeader>
              <TableRow className={T.headRow}>
                <TableHead className={T.th}>Task</TableHead>
                <TableHead className={T.th}>Who does it</TableHead>
                <TableHead className={T.th}>Repeats</TableHead>
                <TableHead className={cn(T.th, "text-right")}>Next one</TableHead>
                <TableHead className={cn(T.th, "w-36")}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} className={cn(T.row, !r.isActive && "[&_td]:text-ink-3")}>
                  <TableCell className={cn(T.td, "max-w-80")}>
                    <span className="block truncate font-medium text-ink">{r.title}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-caption text-ink-3">
                      <PriorityChip priority={r.priority} />
                      {[r.type?.name, dueLabel(r.dueInDays)].filter(Boolean).join(" · ")}
                    </span>
                  </TableCell>
                  <TableCell className={T.td}>
                    <span className="block">{r.assignee.name}</span>
                    <span className="block text-caption text-ink-3 tabular-nums">
                      {r.assignee.code}
                      {r.assignee.left && " · has left"}
                    </span>
                  </TableCell>
                  <TableCell className={T.td}>{repeatLabel(r)}</TableCell>
                  <TableCell className={cn(T.td, T.num, "whitespace-nowrap")}>{r.isActive ? formatDate(r.nextOn) : <span className="inline-flex items-center gap-1"><Pause aria-hidden className="size-3.5" /> Paused</span>}</TableCell>
                  <TableCell className={cn(T.td, "py-2 text-right whitespace-nowrap")}>{r.canEdit && <RowActions r={r} pending={pending} onEdit={() => edit(r)} run={run} />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <ul className="divide-y divide-line md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="space-y-1.5 px-4 py-3">
                <p className="text-body font-medium break-words text-ink">{r.title}</p>
                <p className="text-caption text-ink-3 tabular-nums">
                  {r.assignee.name} · {repeatLabel(r)} · {r.isActive ? `next ${formatDate(r.nextOn)}` : "paused"}
                </p>
                {r.canEdit && (
                  <div className="-ml-2">
                    <RowActions r={r} pending={pending} onEdit={() => edit(r)} run={run} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <RecurrenceSheet open={open} onOpenChange={setOpen} item={editing} setup={setup} people={people} meId={meId} />
    </section>
  );
}

function RowActions({ r, pending, onEdit, run }: { r: RecurrenceRow; pending: boolean; onEdit: () => void; run: (fn: () => Promise<TaskResult>) => void }) {
  return (
    <>
      <Button variant="ghost" size="icon" aria-label={`Edit ${r.title}`} onClick={onEdit}>
        <Pencil />
      </Button>
      <Button variant="ghost" size="icon" aria-label={r.isActive ? `Pause ${r.title}` : `Restart ${r.title}`} disabled={pending} onClick={() => run(() => setRecurrenceActive(r.id, !r.isActive))}>
        {r.isActive ? <Pause /> : <Play />}
      </Button>
      <Button variant="ghost" size="icon" className="text-danger" aria-label={`Delete ${r.title}`} disabled={pending} onClick={() => run(() => deleteRecurrence(r.id))}>
        <Trash2 />
      </Button>
    </>
  );
}

const NONE = "none";

function RecurrenceSheet({
  open,
  onOpenChange,
  item,
  setup,
  people,
  meId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  item: RecurrenceRow | null;
  setup: TaskSetup;
  people: EntryEmployee[];
  meId: number | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [typeId, setTypeId] = useState(NONE);
  const [priorityId, setPriorityId] = useState(NONE);
  const [assigneeId, setAssigneeId] = useState<number | null>(null);
  const [frequency, setFrequency] = useState<Frequency>("WEEKLY");
  const [weekday, setWeekday] = useState("1");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [dueInDays, setDueInDays] = useState("");
  const [startOn, setStartOn] = useState(istDate());
  const [values, setValues] = useState<DraftValues>({});
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const activeTypes = setup.types.filter((t) => t.isActive);

  useEffect(() => {
    if (!open) return;
    const today = istDate();
    setTitle(item?.title ?? "");
    setDescription(item?.description ?? "");
    setTypeId(item ? (item.type ? String(item.type.id) : NONE) : activeTypes.length === 1 ? String(activeTypes[0]!.id) : NONE);
    setPriorityId(item?.priority ? String(item.priority.id) : NONE);
    setAssigneeId(item ? item.assignee.id : (people.find((p) => p.id !== meId)?.id ?? meId));
    setFrequency(item?.frequency ?? "WEEKLY");
    setWeekday(String(item?.weekday ?? 1));
    setDayOfMonth(String(item?.dayOfMonth ?? 1));
    setDueInDays(item?.dueInDays != null ? String(item.dueInDays) : "");
    setStartOn(item && item.nextOn >= today ? item.nextOn : today);
    setValues(item ? toDraft(item.values) : {});
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id]);

  const types = setup.types.filter((t) => t.isActive || t.id === item?.type?.id);
  const priorities = setup.priorities.filter((p) => p.isActive || p.id === item?.priority?.id);
  const shownFields = fieldsForType(setup.fields, typeId === NONE ? null : Number(typeId));
  const pickPeople = item && !people.some((p) => p.id === item.assignee.id) ? [{ id: item.assignee.id, name: item.assignee.name, code: item.assignee.code }, ...people] : people;

  const pickPriority = (v: string) => {
    setPriorityId(v);
    const p = setup.priorities.find((x) => String(x.id) === v);
    if (p && p.dueInDays !== null && dueInDays === "") setDueInDays(String(p.dueInDays));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Partial<Record<string, string>> = {};
    if (title.trim().length < 3) next.title = "Give the task a title of at least 3 characters";
    if (!assigneeId) next.assigneeId = "Pick who does it";
    if (!startOn) next.startOn = "Pick a start date";
    setErrors(next);
    if (Object.keys(next).length) return;
    start(async () => {
      const res = await saveRecurrence(item?.id ?? null, {
        title,
        description,
        typeId: typeId === NONE ? null : Number(typeId),
        priorityId: priorityId === NONE ? null : Number(priorityId),
        assigneeId: assigneeId!,
        frequency,
        weekday: Number(weekday),
        dayOfMonth: Number(dayOfMonth),
        dueInDays: dueInDays === "" ? null : Number(dueInDays),
        startOn,
        values,
      });
      if (!res.ok) {
        const known = ["title", "description", "typeId", "priorityId", "assigneeId", "weekday", "dayOfMonth", "dueInDays", "startOn"].includes(res.field ?? "") || shownFields.some((f) => res.field === `values.${f.id}`);
        return setErrors({ [known ? res.field! : "form"]: res.error });
      }
      toast.success(res.message);
      onOpenChange(false);
      router.refresh();
    });
  };

  return (
    <Sheet open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DrawerContent size="form">
        <SheetHeader className={drawerHeader}>
          <SheetTitle className={drawerTitle}>{item ? "Edit recurring task" : "New recurring task"}</SheetTitle>
          <SheetDescription className={drawerDescription}>A new task is given on each day it repeats.</SheetDescription>
        </SheetHeader>
        <form id="recurrence-form" onSubmit={submit} noValidate className={cn(drawerBody, "space-y-5")}>
          <div className="space-y-1.5">
            <Label htmlFor="rec-title">Title</Label>
            <Input id="rec-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Weekly stock check" aria-invalid={!!errors.title} />
            <FieldError message={errors.title} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rec-description">
              Description <span className="font-normal text-ink-3">(optional)</span>
            </Label>
            <Textarea id="rec-description" rows={3} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} aria-invalid={!!errors.description} />
            <FieldError message={errors.description} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rec-assignee">Who does it</Label>
            <EmployeeCombobox id="rec-assignee" employees={pickPeople} value={assigneeId} onChange={setAssigneeId} invalid={!!errors.assigneeId} />
            <FieldError message={errors.assigneeId} />
          </div>

          <fieldset className="space-y-4 rounded-lg border border-line p-4">
            <legend className="px-1 text-body font-medium text-ink">When</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rec-frequency">Repeats</Label>
                <Select value={frequency} onValueChange={(v) => setFrequency(v as Frequency)}>
                  <SelectTrigger id="rec-frequency" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DAILY">Every day</SelectItem>
                    <SelectItem value="WEEKLY">Every week</SelectItem>
                    <SelectItem value="MONTHLY">Every month</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {frequency === "WEEKLY" && (
                <div className="space-y-1.5">
                  <Label htmlFor="rec-weekday">On</Label>
                  <Select value={weekday} onValueChange={setWeekday}>
                    <SelectTrigger id="rec-weekday" className="w-full" aria-invalid={!!errors.weekday}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                        <SelectItem key={d} value={String(d)}>
                          {WEEKDAYS[d]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldError message={errors.weekday} />
                </div>
              )}
              {frequency === "MONTHLY" && (
                <div className="space-y-1.5">
                  <Label htmlFor="rec-day">On the</Label>
                  <Select value={dayOfMonth} onValueChange={setDayOfMonth}>
                    <SelectTrigger id="rec-day" className="w-full tabular-nums" aria-invalid={!!errors.dayOfMonth}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                        <SelectItem key={d} value={String(d)} className="tabular-nums">
                          {ordinal(d)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errors.dayOfMonth ? <FieldError message={errors.dayOfMonth} /> : Number(dayOfMonth) > 28 && <p className="text-caption text-ink-3">Shorter months use their last day.</p>}
                </div>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rec-start">{item ? "Next one on or after" : "Starts on"}</Label>
                <Input id="rec-start" type="date" min={istDate()} value={startOn} onChange={(e) => setStartOn(e.target.value)} className="tabular-nums" aria-invalid={!!errors.startOn} />
                <FieldError message={errors.startOn} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rec-due">Due after (days)</Label>
                <Input id="rec-due" type="number" inputMode="numeric" min={0} max={365} value={dueInDays} onChange={(e) => setDueInDays(e.target.value)} placeholder="No due date" className="tabular-nums" aria-invalid={!!errors.dueInDays} />
                {errors.dueInDays ? <FieldError message={errors.dueInDays} /> : <p className="text-caption text-ink-3">0 means due the same day.</p>}
              </div>
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="rec-priority">Priority</Label>
              <Select value={priorityId} onValueChange={pickPriority}>
                <SelectTrigger id="rec-priority" className="w-full" aria-invalid={!!errors.priorityId}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No priority</SelectItem>
                  {priorities.map((p) => (
                    <SelectItem key={p.id} value={String(p.id)}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={errors.priorityId} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rec-type">Task type</Label>
              <Select value={typeId} onValueChange={setTypeId}>
                <SelectTrigger id="rec-type" className="w-full" aria-invalid={!!errors.typeId}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No type</SelectItem>
                  {types.map((t) => (
                    <SelectItem key={t.id} value={String(t.id)}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={errors.typeId} />
            </div>
          </div>

          {shownFields.length > 0 && (
            <fieldset className="space-y-4 rounded-lg border border-line p-4">
              <legend className="px-1 text-body font-medium text-ink">Details</legend>
              <FieldInputs fields={shownFields} values={values} onChange={setValues} errors={errors} idPrefix="rec" />
            </fieldset>
          )}

          {errors.form && (
            <p role="alert" className="flex gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {errors.form}
            </p>
          )}
        </form>
        <SheetFooter className={drawerFooter}>
          <Button type="button" variant="outline" className="max-md:h-12 max-md:flex-1" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="recurrence-form" className="max-md:h-12 max-md:flex-1" disabled={pending} aria-busy={pending || undefined}>
            {pending && <Loader2 className="animate-spin" />}
            {item ? "Save" : "Add recurring task"}
          </Button>
        </SheetFooter>
      </DrawerContent>
    </Sheet>
  );
}
