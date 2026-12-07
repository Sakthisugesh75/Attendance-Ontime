/**
 * The recurring-task run without any database code, so it can be tested with a fake date and
 * fake storage. lib/tasks/recurring.ts plugs in Prisma and notifications.
 */
import { addDays, formatDate } from "@/lib/time";
import type { FieldValues, Frequency } from "@/lib/validations/tasks";
import { nextOccurrence } from "./rules";

export interface DueRecurrence {
  id: number;
  title: string;
  description: string | null;
  typeId: number | null;
  priorityId: number | null;
  assigneeId: number;
  frequency: Frequency;
  weekday: number | null;
  dayOfMonth: number | null;
  dueInDays: number | null;
  values: FieldValues;
  /** The day it was due to be given (YYYY-MM-DD) */
  nextOn: string;
  createdById: number | null;
  createdByName: string;
  assignee: { name: string; userId: number | null; left: boolean };
}

export interface GiveInput {
  /** Business date the task is given on */
  onDate: string;
  dueDate: string | null;
  stageId: number;
  /** The recurrence's next day after this one */
  nextOn: string;
}

export interface RecurringDeps {
  /** Active recurrences with nextOn on or before `today` (only `ids` when given). */
  dueRecurrences(today: string, ids?: number[]): Promise<DueRecurrence[]>;
  /** Where new tasks start: the first active stage that isn't a done stage. */
  firstStageId(): Promise<number | null>;
  /**
   * Moves the recurrence on to `input.nextOn` (only if it still reads `r.nextOn`, so two runs
   * can't both give it) and creates the task. Returns the task id, or null when another run
   * already did.
   */
  give(r: DueRecurrence, input: GiveInput): Promise<number | null>;
  /** Turns the recurrence off because the assignee has left. */
  pause(r: DueRecurrence): Promise<void>;
  notify(userIds: number[], message: { title: string; body: string; link?: string }): Promise<void>;
}

export interface RecurringRunResult {
  date: string;
  created: { recurrenceId: number; taskId: number; assigneeId: number }[];
  paused: number[];
  skipped: number[];
}

/**
 * Gives every recurring task that is due on `today` (IST). A recurrence that fell behind (the
 * job didn't run for a few days) gives one task, not one per missed day, and moves on to its
 * next day after today. Recurrences whose assignee has left are paused and their creator told.
 */
export async function runRecurringTasks(today: string, deps: RecurringDeps, opts: { ids?: number[] } = {}): Promise<RecurringRunResult> {
  const result: RecurringRunResult = { date: today, created: [], paused: [], skipped: [] };
  const due = await deps.dueRecurrences(today, opts.ids);
  if (!due.length) return result;
  const stageId = await deps.firstStageId();
  if (!stageId) throw new Error("No active task stage to start tasks in.");

  for (const r of due) {
    if (r.assignee.left) {
      await deps.pause(r);
      result.paused.push(r.id);
      if (r.createdById) {
        await deps.notify([r.createdById], {
          title: `Recurring task paused: ${r.title}`.slice(0, 200),
          body: `${r.assignee.name} has left, so this recurring task was paused. Give it to someone else to start it again.`,
          link: "/tasks?view=recurring",
        });
      }
      continue;
    }
    const input: GiveInput = {
      onDate: today,
      dueDate: r.dueInDays === null ? null : addDays(today, r.dueInDays),
      stageId,
      nextOn: nextOccurrence(today, r),
    };
    const taskId = await deps.give(r, input);
    if (taskId === null) {
      result.skipped.push(r.id);
      continue;
    }
    result.created.push({ recurrenceId: r.id, taskId, assigneeId: r.assigneeId });
    if (r.assignee.userId && r.assignee.userId !== r.createdById) {
      await deps.notify([r.assignee.userId], {
        title: `New task: ${r.title}`.slice(0, 200),
        body: `${r.createdByName} gave you this task (it repeats).${input.dueDate ? ` Due ${formatDate(input.dueDate)}.` : ""}`,
        link: `/tasks?id=${taskId}`,
      });
    }
  }
  return result;
}
