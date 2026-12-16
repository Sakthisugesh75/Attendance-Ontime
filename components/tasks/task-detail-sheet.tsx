"use client";

import { CircleAlert, Loader2, MessageSquare, Pencil, Repeat, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { DrawerContent, drawerBody, drawerDescription, drawerFooter, drawerHeader, drawerTitle } from "@/components/requests/drawer";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { showMoment } from "@/components/moments/moment-host";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { commentTask, deleteTask, deleteTaskComment, editTaskComment, moveTask } from "@/lib/actions/tasks";
import { taskStageMoment, type Moment } from "@/lib/moments";
import type { TaskDetail, TaskRow, TaskSetup } from "@/lib/tasks/queries";
import { formatDate, formatTime, istDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { fieldValueText } from "@/lib/validations/tasks";
import { DueText, PriorityChip, StageChip } from "./task-chips";

export type TaskActivityRow = TaskDetail["activity"][number];

const when = (iso: string) => `${formatDate(istDate(new Date(iso)))}, ${formatTime(iso)}`;
const str = (v: unknown) => (typeof v === "string" ? v : "");

function activityText(a: TaskActivityRow): string {
  const m = a.meta ?? {};
  switch (a.kind) {
    case "CREATED":
      return m.recurring ? `Given to ${str(m.to)} as a recurring task from ${a.actorName}` : `${a.actorName} gave it to ${str(m.to)}`;
    case "STAGE":
      return `${a.actorName} moved it from ${str(m.from)} to ${str(m.to)}`;
    case "ASSIGNEE":
      return `${a.actorName} gave it to ${str(m.to)} (was with ${str(m.from)})`;
    case "EDIT": {
      const fields = Array.isArray(m.fields) ? m.fields.filter((f): f is string => typeof f === "string") : [];
      return `${a.actorName} changed the ${fields.length ? fields.join(", ") : "details"}`;
    }
    default:
      return a.actorName;
  }
}

/** One task: details, answers, stage changer, comments and history; edit and delete when allowed. */
export function TaskDetailSheet({
  task,
  activity,
  setup,
  onClose,
  onEdit,
}: {
  task: TaskRow | null;
  /** null while it loads */
  activity: TaskActivityRow[] | null;
  setup: TaskSetup;
  onClose: () => void;
  onEdit: (t: TaskRow) => void;
}) {
  const router = useRouter();
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [deletingComment, setDeletingComment] = useState<TaskActivityRow | null>(null);

  useEffect(() => {
    setComment("");
    setError("");
    setEditingId(null);
    setDeletingComment(null);
  }, [task?.id]);

  if (!task) return <Sheet open={false} />;

  const stages = setup.stages.filter((s) => s.isActive || s.id === task.stage.id);
  const answers = setup.fields.map((f) => ({ f, text: fieldValueText(f.kind, task.values[f.id]) })).filter((x) => x.text);

  /** `moment`: shown instead of the toast (moving the task to another stage). */
  const run = (fn: () => ReturnType<typeof moveTask>, after?: () => void, moment?: Moment) =>
    start(async () => {
      setError("");
      const res = await fn();
      if (!res.ok) return setError(res.error);
      if (moment) showMoment(moment);
      else toast.success(res.message);
      after?.();
      router.refresh();
    });

  const facts: [string, React.ReactNode][] = [
    ["Who does it", task.assignee.name],
    ["Given by", task.createdBy.name],
    ["Due", <DueText key="due" dueDate={task.dueDate} due={task.due} />],
    ["Type", task.type?.name ?? <span className="text-ink-3">No type</span>],
    ["Given on", <span key="c" className="tabular-nums">{when(task.createdAt)}</span>],
    ...(task.completedAt ? ([["Finished", <span key="f" className="tabular-nums">{when(task.completedAt)}</span>]] as [string, React.ReactNode][]) : []),
  ];

  return (
    <Sheet open onOpenChange={(o) => !o && !pending && onClose()}>
      <DrawerContent>
        <SheetHeader className={drawerHeader}>
          <SheetTitle className={cn(drawerTitle, "break-words")}>{task.title}</SheetTitle>
          <SheetDescription className={drawerDescription}>
            {task.assignee.name} · {task.dueDate ? `due ${formatDate(task.dueDate)}` : "no due date"}
          </SheetDescription>
        </SheetHeader>
        <div className={cn(drawerBody, "space-y-6")}>
          <div className="flex flex-wrap items-center gap-2">
            <StageChip stage={task.stage} />
            <PriorityChip priority={task.priority} />
            {task.recurring && (
              <span className="inline-flex h-[22px] items-center gap-1 rounded-full bg-sunken pr-2 pl-1.5 text-xs font-semibold text-ink-2">
                <Repeat aria-hidden className="size-3.5" /> Repeats
              </span>
            )}
          </div>

          {task.rights.work && (
            <div className="space-y-1.5">
              <Label htmlFor="task-move">Stage</Label>
              <Select value={String(task.stage.id)} onValueChange={(v) => {
                const to = setup.stages.find((s) => s.id === Number(v));
                run(() => moveTask(task.id, Number(v)), undefined, to ? taskStageMoment(to.name, to.isDone) : undefined);
              }} disabled={pending}>
                <SelectTrigger id="task-move" className="w-full sm:w-64" aria-busy={pending || undefined}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {stages.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)} disabled={!s.isActive}>
                      {s.name}
                      {s.isDone && <span className="text-ink-3"> · finishes the task</span>}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {task.description && <p className="text-body break-words whitespace-pre-line text-ink-2">{task.description}</p>}

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-body">
            {facts.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-ink-3">{k}</dt>
                <dd className="min-w-0 text-ink">{v}</dd>
              </div>
            ))}
            {answers.map(({ f, text }) => (
              <div key={f.id} className="contents">
                <dt className="text-ink-3">{f.label}</dt>
                <dd className="min-w-0 break-words text-ink tabular-nums">{text}</dd>
              </div>
            ))}
          </dl>

          <section aria-labelledby="task-activity" className="space-y-3">
            <h3 id="task-activity" className="text-body font-semibold text-ink">
              Comments and history
            </h3>
            {activity === null ? (
              <div className="space-y-2" aria-busy>
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            ) : (
              <ol className="space-y-3 border-l border-line pl-4">
                {activity.map((a) =>
                  a.kind === "COMMENT" ? (
                    <li key={a.id} className="relative">
                      <MessageSquare aria-hidden className="absolute top-0.5 -left-[23px] size-3.5 bg-raised text-ink-3" />
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-caption text-ink-3 tabular-nums">
                          <span className="font-medium text-ink">{a.actorName}</span> · {when(a.at)}
                          {a.edited && " · edited"}
                        </p>
                        {a.canChange && editingId !== a.id && (
                          <span className="-mt-1.5 flex shrink-0">
                            <Button variant="ghost" size="icon-sm" aria-label={`Edit the comment from ${a.actorName}`} disabled={pending} onClick={() => (setEditingId(a.id), setDraft(a.body ?? ""))}>
                              <Pencil />
                            </Button>
                            <Button variant="ghost" size="icon-sm" className="text-danger" aria-label={`Delete the comment from ${a.actorName}`} disabled={pending} onClick={() => setDeletingComment(a)}>
                              <Trash2 />
                            </Button>
                          </span>
                        )}
                      </div>
                      {editingId === a.id ? (
                        <div className="mt-1 space-y-2">
                          <Label htmlFor={`comment-edit-${a.id}`} className="sr-only">
                            Edit comment
                          </Label>
                          <Textarea id={`comment-edit-${a.id}`} rows={3} maxLength={2000} value={draft} onChange={(e) => setDraft(e.target.value)} />
                          <div className="flex gap-2">
                            <Button variant="ghost" size="sm" disabled={pending} onClick={() => setEditingId(null)}>
                              Cancel
                            </Button>
                            <Button variant="outline" size="sm" disabled={pending || !draft.trim()} aria-busy={pending || undefined} onClick={() => run(() => editTaskComment(a.id, draft), () => setEditingId(null))}>
                              {pending && <Loader2 className="animate-spin" />}
                              Save comment
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <p className="mt-1 rounded-lg bg-glass px-3 py-2 text-body break-words whitespace-pre-line text-ink">{a.body}</p>
                      )}
                    </li>
                  ) : (
                    <li key={a.id} className="relative">
                      <span aria-hidden className="absolute top-1.5 -left-[21px] size-2.5 rounded-full bg-ink" />
                      <p className="text-body text-ink-2">{activityText(a)}</p>
                      <p className="text-caption text-ink-3 tabular-nums">{when(a.at)}</p>
                    </li>
                  ),
                )}
              </ol>
            )}

            {task.rights.work && (
              <div className="space-y-2">
                <Label htmlFor="task-comment" className="sr-only">
                  Add a comment
                </Label>
                <Textarea id="task-comment" rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment or an update" />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pending || !comment.trim()}
                  onClick={() => run(() => commentTask(task.id, comment), () => setComment(""))}
                >
                  {pending ? <Loader2 className="animate-spin" /> : <MessageSquare />}
                  Add comment
                </Button>
              </div>
            )}
          </section>

          {error && (
            <p role="alert" className="flex gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
          )}
        </div>
        {task.rights.edit && (
          <SheetFooter className={drawerFooter}>
            <Button variant="outline" className="text-danger max-md:h-12 max-md:flex-1" disabled={pending} onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Delete
            </Button>
            <Button className="max-md:h-12 max-md:flex-1" disabled={pending} onClick={() => onEdit(task)}>
              <Pencil /> Edit
            </Button>
          </SheetFooter>
        )}
      </DrawerContent>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this task?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{task.title}&rdquo; disappears for everyone, including {task.assignee.name}. A task admin can bring it back from the Deleted tab.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              className="bg-danger text-on-brand hover:bg-danger/90"
              onClick={(e) => {
                e.preventDefault();
                run(
                  () => deleteTask(task.id),
                  () => {
                    setConfirmDelete(false);
                    onClose();
                  },
                );
              }}
            >
              {pending && <Loader2 className="animate-spin" />}
              Delete task
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deletingComment} onOpenChange={(o) => !o && !pending && setDeletingComment(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this comment?</AlertDialogTitle>
            <AlertDialogDescription>The comment from {deletingComment?.actorName} is removed for everyone. The audit log keeps a copy.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              className="bg-danger text-on-brand hover:bg-danger/90"
              onClick={(e) => {
                e.preventDefault();
                if (!deletingComment) return;
                run(
                  () => deleteTaskComment(deletingComment.id),
                  () => setDeletingComment(null),
                );
              }}
            >
              {pending && <Loader2 className="animate-spin" />}
              Delete comment
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  );
}
