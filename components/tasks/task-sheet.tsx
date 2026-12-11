"use client";

import { CircleAlert, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { DrawerContent, drawerBody, drawerDescription, drawerFooter, drawerHeader, drawerTitle } from "@/components/requests/drawer";
import { EmployeeCombobox, type EntryEmployee } from "@/components/requests/employee-combobox";
import { Button } from "@/components/ui/button";
import { showMoment } from "@/components/moments/moment-host";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { saveTask } from "@/lib/actions/tasks";
import { taskGivenMoment } from "@/lib/moments";
import type { TaskRow, TaskSetup } from "@/lib/tasks/queries";
import { addDays, istDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { fieldsForType } from "@/lib/validations/tasks";
import { FieldError, FieldInputs, toDraft, type DraftValues } from "./field-inputs";

const NONE = "none";
type Errors = Partial<Record<string, string>>;

/** New task, or edit one: title, description, type and its fields, priority, who does it, due date, stage. */
export function TaskSheet({
  open,
  onOpenChange,
  task,
  setup,
  people,
  meId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  task: TaskRow | null;
  setup: TaskSetup;
  people: EntryEmployee[];
  meId: number | null;
  onSaved?: (id: number) => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [typeId, setTypeId] = useState(NONE);
  const [priorityId, setPriorityId] = useState(NONE);
  const [assigneeId, setAssigneeId] = useState<number | null>(null);
  const [dueDate, setDueDate] = useState("");
  const [stageId, setStageId] = useState("");
  const [values, setValues] = useState<DraftValues>({});
  const [errors, setErrors] = useState<Errors>({});

  const types = setup.types.filter((t) => t.isActive || t.id === task?.type?.id);
  const priorities = setup.priorities.filter((p) => p.isActive || p.id === task?.priority?.id);
  const stages = setup.stages.filter((s) => s.isActive || s.id === task?.stage.id);
  const firstOpen = setup.stages.find((s) => s.isActive && !s.isDone) ?? setup.stages.find((s) => s.isActive);
  const activeTypes = setup.types.filter((t) => t.isActive);

  useEffect(() => {
    if (!open) return;
    setTitle(task?.title ?? "");
    setDescription(task?.description ?? "");
    setTypeId(task ? (task.type ? String(task.type.id) : NONE) : activeTypes.length === 1 ? String(activeTypes[0]!.id) : NONE);
    setPriorityId(task?.priority ? String(task.priority.id) : NONE);
    setAssigneeId(task ? task.assignee.id : (meId ?? (people.length === 1 ? people[0]!.id : null)));
    setDueDate(task?.dueDate ?? "");
    setStageId(task ? String(task.stage.id) : firstOpen ? String(firstOpen.id) : "");
    setValues(task ? toDraft(task.values) : {});
    setErrors({});
    // Only when the sheet opens or switches task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id]);

  const shownFields = fieldsForType(setup.fields, typeId === NONE ? null : Number(typeId));
  // The person being edited may no longer be someone this user can pick: keep them in the list.
  const pickPeople = task && !people.some((p) => p.id === task.assignee.id) ? [{ id: task.assignee.id, name: task.assignee.name, code: task.assignee.code }, ...people] : people;

  const pickPriority = (v: string) => {
    setPriorityId(v);
    const p = setup.priorities.find((x) => String(x.id) === v);
    // A priority sets the default due date (new tasks, or when none is set yet).
    if (p && p.dueInDays !== null && (!task || !dueDate)) setDueDate(addDays(istDate(), p.dueInDays));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Errors = {};
    if (title.trim().length < 3) next.title = "Give the task a title of at least 3 characters";
    if (!assigneeId) next.assigneeId = "Pick who does it";
    for (const f of shownFields) {
      const v = values[f.id];
      if (f.required && (v === undefined || v === "" || v === false)) next[`values.${f.id}`] = f.kind === "CHECKBOX" ? `Tick "${f.label}"` : `Fill in ${f.label}`;
    }
    setErrors(next);
    if (Object.keys(next).length) return;
    start(async () => {
      const res = await saveTask(task?.id ?? null, {
        title,
        description,
        typeId: typeId === NONE ? null : Number(typeId),
        priorityId: priorityId === NONE ? null : Number(priorityId),
        stageId: stageId ? Number(stageId) : null,
        assigneeId: assigneeId!,
        dueDate: dueDate || null,
        values,
      });
      if (!res.ok) {
        const known = ["title", "description", "typeId", "priorityId", "assigneeId", "dueDate", "stageId"].includes(res.field ?? "") || shownFields.some((f) => res.field === `values.${f.id}`);
        return setErrors({ [known ? res.field! : "form"]: res.error });
      }
      // A new task for someone else gets a moment; edits and tasks for yourself a plain toast.
      const given = !task && assigneeId !== meId ? pickPeople.find((p) => p.id === assigneeId) : null;
      if (given) showMoment(taskGivenMoment(given.name.split(" ")[0] ?? given.name));
      else toast.success(res.message);
      onOpenChange(false);
      if (res.id) onSaved?.(res.id);
      router.refresh();
    });
  };

  return (
    <Sheet open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DrawerContent size="form">
        <SheetHeader className={drawerHeader}>
          <SheetTitle className={drawerTitle}>{task ? "Edit task" : "New task"}</SheetTitle>
          <SheetDescription className={drawerDescription}>{task ? `Given by ${task.createdBy.name}` : "The person you pick gets a notification."}</SheetDescription>
        </SheetHeader>
        <form id="task-form" onSubmit={submit} noValidate className={cn(drawerBody, "space-y-5")}>
          <div className="space-y-1.5">
            <Label htmlFor="task-title">Title</Label>
            <Input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Send the November stock report" aria-invalid={!!errors.title} />
            <FieldError message={errors.title} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="task-description">
              Description <span className="font-normal text-ink-3">(optional)</span>
            </Label>
            <Textarea id="task-description" rows={3} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What needs doing, and anything that helps" aria-invalid={!!errors.description} />
            <FieldError message={errors.description} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="task-assignee">Who does it</Label>
            <EmployeeCombobox id="task-assignee" employees={pickPeople} value={assigneeId} onChange={setAssigneeId} invalid={!!errors.assigneeId} />
            <FieldError message={errors.assigneeId} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="task-priority">Priority</Label>
              <Select value={priorityId} onValueChange={pickPriority}>
                <SelectTrigger id="task-priority" className="w-full" aria-invalid={!!errors.priorityId}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No priority</SelectItem>
                  {priorities.map((p) => (
                    <SelectItem key={p.id} value={String(p.id)}>
                      {p.name}
                      {p.dueInDays !== null && <span className="text-ink-3 tabular-nums"> · due in {p.dueInDays === 0 ? "0 days (today)" : `${p.dueInDays} day${p.dueInDays === 1 ? "" : "s"}`}</span>}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={errors.priorityId} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-due">
                Due date <span className="font-normal text-ink-3">(optional)</span>
              </Label>
              <Input id="task-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="tabular-nums" aria-invalid={!!errors.dueDate} />
              <FieldError message={errors.dueDate} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="task-type">Task type</Label>
              <Select value={typeId} onValueChange={setTypeId}>
                <SelectTrigger id="task-type" className="w-full" aria-invalid={!!errors.typeId}>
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
            <div className="space-y-1.5">
              <Label htmlFor="task-stage">Stage</Label>
              <Select value={stageId} onValueChange={setStageId}>
                <SelectTrigger id="task-stage" className="w-full" aria-invalid={!!errors.stageId}>
                  <SelectValue placeholder="Pick a stage" />
                </SelectTrigger>
                <SelectContent>
                  {stages.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={errors.stageId} />
            </div>
          </div>

          {shownFields.length > 0 && (
            <fieldset className="space-y-4 rounded-lg border border-line p-4">
              <legend className="px-1 text-body font-medium text-ink">Details</legend>
              <FieldInputs fields={shownFields} values={values} onChange={setValues} errors={errors} idPrefix="task" />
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
          <Button type="submit" form="task-form" className="max-md:h-12 max-md:flex-1" disabled={pending} aria-busy={pending || undefined}>
            {pending && <Loader2 className="animate-spin" />}
            {task ? "Save" : "Give task"}
          </Button>
        </SheetFooter>
      </DrawerContent>
    </Sheet>
  );
}
