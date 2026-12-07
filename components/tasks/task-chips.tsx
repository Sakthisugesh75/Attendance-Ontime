import { CalendarClock, CircleAlert, CircleCheck, CircleDashed, Flag } from "lucide-react";
import type { DueState } from "@/lib/tasks/rules";
import { formatDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { TONE_CHIP, type TaskTone } from "@/lib/validations/tasks";

const chip = "inline-flex h-[22px] items-center gap-1 rounded-full pr-2 pl-1.5 text-xs font-semibold whitespace-nowrap";

/** Priority: flag + name on its tone from the status palette. */
export function PriorityChip({ priority, className }: { priority: { name: string; tone: TaskTone } | null; className?: string }) {
  if (!priority) return null;
  return (
    <span className={cn(chip, TONE_CHIP[priority.tone], className)}>
      <Flag aria-hidden className="size-3.5 shrink-0" />
      {priority.name}
    </span>
  );
}

/** Stage: neutral while open, the Present palette with a check once it's a done stage. */
export function StageChip({ stage, className }: { stage: { name: string; isDone: boolean }; className?: string }) {
  const Icon = stage.isDone ? CircleCheck : CircleDashed;
  return (
    <span className={cn(chip, stage.isDone ? "bg-st-present-tint text-st-present-fg" : "bg-sunken text-ink-2", className)}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {stage.name}
    </span>
  );
}

/** Due date with the word that matters: "Overdue" (absent tone), "Due today" (late tone). */
export function DueText({ dueDate, due, className }: { dueDate: string | null; due: DueState; className?: string }) {
  if (!dueDate) return <span className={cn("text-ink-3", className)}>No due date</span>;
  if (due === "overdue")
    return (
      <span className={cn("inline-flex items-center gap-1 font-medium text-st-absent-fg tabular-nums", className)}>
        <CircleAlert aria-hidden className="size-3.5 shrink-0" />
        Overdue · {formatDate(dueDate)}
      </span>
    );
  if (due === "today")
    return (
      <span className={cn("inline-flex items-center gap-1 font-medium text-st-late-fg tabular-nums", className)}>
        <CalendarClock aria-hidden className="size-3.5 shrink-0" />
        Due today
      </span>
    );
  return <span className={cn("tabular-nums", className)}>{formatDate(dueDate)}</span>;
}
