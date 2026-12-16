/**
 * Pure task rules (no server imports) so they can be unit-tested and used by the page,
 * the actions and the recurring job alike.
 */
import { can, type Permission } from "@/lib/access/permissions";
import { teamIds } from "@/lib/access/team";
import { addDays, weekdayOf } from "@/lib/time";
import type { Frequency } from "@/lib/validations/tasks";

export interface TaskActor {
  id: number;
  employeeId: number | null;
  isSuperAdmin: boolean;
  permissions: Permission[];
}

/** An employee as the assign rules see them. */
export interface StaffLink {
  id: number;
  managerId: number | null;
  /** Still working here (not exited) */
  active: boolean;
}

/**
 * Who `actor` may give a task to. null = any active employee; otherwise the employee ids.
 * - yourself, always (with an employee record);
 * - tasks.assign.all: anyone in reach (`reach` from scopeEmployeeIds; null = everyone);
 * - tasks.assign.team: anyone reporting to you, directly or through others;
 * - tasks.manage alone does not allow assigning. Super Admins can do everything.
 * Only active employees can be given tasks (yourself included).
 * `staff` holds every employee who isn't deleted, so a reporting line through someone who has
 * left still counts.
 */
export function assignableIds(actor: Omit<TaskActor, "id">, reach: number[] | null, staff: StaffLink[]): number[] | null {
  if (actor.isSuperAdmin) return null;
  const active = new Set(staff.filter((s) => s.active).map((s) => s.id));
  const ids = new Set<number>();
  if (actor.employeeId) ids.add(actor.employeeId);
  if (can(actor, "tasks.assign.all")) {
    if (reach === null) return null;
    for (const id of reach) ids.add(id);
  }
  if (can(actor, "tasks.assign.team") && actor.employeeId) {
    for (const id of teamIds(staff, actor.employeeId)) ids.add(id);
  }
  return [...ids].filter((id) => active.has(id));
}

/** True when `employeeId` is in an assignable list (null = anyone active; `activeIds` checks that). */
export function canAssignTo(assignable: number[] | null, employeeId: number, activeIds?: Set<number>): boolean {
  if (assignable === null) return activeIds ? activeIds.has(employeeId) : true;
  return assignable.includes(employeeId);
}

/** Can give tasks to someone other than themselves. */
export function assignsOthers(assignable: number[] | null, employeeId: number | null): boolean {
  return assignable === null || assignable.some((id) => id !== employeeId);
}

export interface TaskRights {
  /** See the task */
  view: boolean;
  /** Move it between stages and comment */
  work: boolean;
  /** Edit, reassign and delete */
  edit: boolean;
}

/**
 * What `actor` may do with one task:
 * - the assignee: see it, move it and comment;
 * - the creator, anyone allowed to give tasks to the assignee (other than "yourself"), and
 *   tasks.manage for assignees in reach: also edit, reassign and delete.
 */
export function taskRights(
  actor: TaskActor,
  task: { assigneeId: number; createdById: number | null },
  ctx: { assignable: number[] | null; reach: number[] | null },
): TaskRights {
  const isAssignee = !!actor.employeeId && task.assigneeId === actor.employeeId;
  const isCreator = task.createdById !== null && task.createdById === actor.id;
  const manages = can(actor, "tasks.manage") && (ctx.reach === null || ctx.reach.includes(task.assigneeId));
  const assigns = !isAssignee && canAssignTo(ctx.assignable, task.assigneeId);
  const edit = actor.isSuperAdmin || isCreator || manages || assigns;
  return { view: edit || isAssignee, work: edit || isAssignee, edit };
}

/**
 * Task admin: Super Admins, and tasks.manage for assignees in reach. They may restore or
 * permanently delete deleted tasks, and edit or delete anyone's comments.
 */
export function managesTask(actor: Pick<TaskActor, "isSuperAdmin" | "permissions">, task: { assigneeId: number }, ctx: { reach: number[] | null }): boolean {
  return actor.isSuperAdmin || (can(actor, "tasks.manage") && (ctx.reach === null || ctx.reach.includes(task.assigneeId)));
}

/** A comment can be changed or removed by whoever wrote it, and by a task admin. */
export function canChangeComment(actor: Pick<TaskActor, "id">, comment: { kind: string; actorId: number | null }, manages: boolean): boolean {
  return comment.kind === "COMMENT" && (manages || (comment.actorId !== null && comment.actorId === actor.id));
}

// ---- Due dates ---------------------------------------------------------------------

export type DueState = "overdue" | "today" | "soon" | "later" | "none" | "done";

/** Where a due date stands on `today` (IST). "soon" = within the next 7 days. */
export function dueState(dueDate: string | null, today: string, done: boolean): DueState {
  if (done) return "done";
  if (!dueDate) return "none";
  if (dueDate < today) return "overdue";
  if (dueDate === today) return "today";
  return dueDate <= addDays(today, 7) ? "soon" : "later";
}

/** Overdue first, then by due date (no date last); finished tasks after open ones; newest first on ties. */
export function compareTasks(a: { dueDate: string | null; done: boolean; id: number }, b: { dueDate: string | null; done: boolean; id: number }, today: string): number {
  if (a.done !== b.done) return a.done ? 1 : -1;
  const ao = !a.done && !!a.dueDate && a.dueDate < today;
  const bo = !b.done && !!b.dueDate && b.dueDate < today;
  if (ao !== bo) return ao ? -1 : 1;
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  return b.id - a.id;
}

/** Monday of the week holding `ymd` and the Sunday after it ("this week"). */
export function weekRange(ymd: string): { from: string; to: string } {
  const back = (weekdayOf(ymd) + 6) % 7;
  const from = addDays(ymd, -back);
  return { from, to: addDays(from, 6) };
}

// ---- Recurring -----------------------------------------------------------------------

export interface RepeatRule {
  frequency: Frequency;
  /** WEEKLY: 0 = Sunday … 6 = Saturday */
  weekday?: number | null;
  /** MONTHLY: 1–31; a shorter month uses its last day */
  dayOfMonth?: number | null;
}

const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const ymdOf = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** The rule's day in month `m` (1–12) of year `y`. */
function monthDay(y: number, m: number, dayOfMonth: number): string {
  return ymdOf(y, m, Math.min(dayOfMonth, lastDayOf(y, m)));
}

/**
 * The next day the rule gives a task, strictly after `from` (or on `from` itself when
 * `inclusive`). Dates are "YYYY-MM-DD" business dates.
 */
export function nextOccurrence(from: string, rule: RepeatRule, inclusive = false): string {
  switch (rule.frequency) {
    case "DAILY":
      return inclusive ? from : addDays(from, 1);
    case "WEEKLY": {
      const want = ((rule.weekday ?? 1) % 7 + 7) % 7;
      const start = inclusive ? from : addDays(from, 1);
      return addDays(start, (want - weekdayOf(start) + 7) % 7);
    }
    case "MONTHLY": {
      const day = Math.min(Math.max(rule.dayOfMonth ?? 1, 1), 31);
      let y = Number(from.slice(0, 4));
      let m = Number(from.slice(5, 7));
      for (let i = 0; i < 3; i++) {
        const candidate = monthDay(y, m, day);
        if (candidate > from || (inclusive && candidate === from)) return candidate;
        m += 1;
        if (m > 12) {
          m = 1;
          y += 1;
        }
      }
      return monthDay(y, m, day);
    }
  }
}

/** "Every day", "Every Monday", "Every month on the 31st (or the last day)". */
export function repeatLabel(rule: RepeatRule): string {
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  if (rule.frequency === "DAILY") return "Every day";
  if (rule.frequency === "WEEKLY") return `Every ${DAYS[rule.weekday ?? 1]}`;
  const d = rule.dayOfMonth ?? 1;
  return `Every month on the ${ordinal(d)}${d > 28 ? " (or the last day)" : ""}`;
}

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
}
