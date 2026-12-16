import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasPermission, scopeEmployeeIds, type SessionUser } from "@/lib/session";
import { addDays, dbToYmd, istDate, istMidnight } from "@/lib/time";
import { parseOptions, parseValues, toneOf, type FieldKind, type TaskFieldDef, type TaskListParams } from "@/lib/validations/tasks";
import { assignableIds, assignsOthers, canChangeComment, compareTasks, dueState, managesTask, taskRights, weekRange, type StaffLink } from "./rules";

// ---- Defaults ------------------------------------------------------------------------

const DEFAULT_STAGES = [
  { name: "To do", sortOrder: 1, isDone: false },
  { name: "In progress", sortOrder: 2, isDone: false },
  { name: "Review", sortOrder: 3, isDone: false },
  { name: "Done", sortOrder: 4, isDone: true },
];
const DEFAULT_PRIORITIES = [
  { name: "Low", sortOrder: 1, dueInDays: 7, tone: "weeklyoff" },
  { name: "Medium", sortOrder: 2, dueInDays: 3, tone: "holiday" },
  { name: "High", sortOrder: 3, dueInDays: 1, tone: "late" },
  { name: "Urgent", sortOrder: 4, dueInDays: 0, tone: "absent" },
];

/** First use: To do → In progress → Review → Done, Low…Urgent and a General type. Safe to call on every request. */
/** Set once the defaults are known to exist, so page views after the first skip the three counts. */
let defaultsReady = false;

export async function ensureTaskDefaults() {
  if (defaultsReady) return;
  const [stages, priorities, types] = await Promise.all([prisma.taskStage.count(), prisma.taskPriority.count(), prisma.taskType.count()]);
  if (stages && priorities && types) {
    defaultsReady = true;
    return;
  }
  // skipDuplicates: two first requests at once must not fail on the unique names.
  await Promise.all([
    stages ? null : prisma.taskStage.createMany({ data: DEFAULT_STAGES, skipDuplicates: true }),
    priorities ? null : prisma.taskPriority.createMany({ data: DEFAULT_PRIORITIES, skipDuplicates: true }),
    types ? null : prisma.taskType.createMany({ data: [{ name: "General", sortOrder: 1 }], skipDuplicates: true }),
  ]);
}

// ---- Setup ---------------------------------------------------------------------------

/** Stages, types, priorities and fields, in their order (turned-off ones included, marked). */
export async function taskSetup() {
  const [stages, types, priorities, fields] = await Promise.all([
    prisma.taskStage.findMany({ orderBy: [{ sortOrder: "asc" }, { id: "asc" }], include: { _count: { select: { tasks: { where: { deletedAt: null } } } } } }),
    prisma.taskType.findMany({ orderBy: [{ sortOrder: "asc" }, { id: "asc" }], include: { _count: { select: { tasks: { where: { deletedAt: null } } } } } }),
    prisma.taskPriority.findMany({ orderBy: [{ sortOrder: "asc" }, { id: "asc" }], include: { _count: { select: { tasks: { where: { deletedAt: null } } } } } }),
    prisma.taskField.findMany({ orderBy: [{ sortOrder: "asc" }, { id: "asc" }], include: { type: { select: { name: true } } } }),
  ]);
  return {
    stages: stages.map((s) => ({ id: s.id, name: s.name, isDone: s.isDone, isActive: s.isActive, tasks: s._count.tasks })),
    types: types.map((t) => ({ id: t.id, name: t.name, isActive: t.isActive, tasks: t._count.tasks })),
    priorities: priorities.map((p) => ({ id: p.id, name: p.name, dueInDays: p.dueInDays, tone: toneOf(p.tone), isActive: p.isActive, tasks: p._count.tasks })),
    fields: fields.map(
      (f): TaskFieldDef & { isActive: boolean; typeName: string | null } => ({
        id: f.id,
        label: f.label,
        kind: f.kind as FieldKind,
        options: parseOptions(f.options),
        required: f.required,
        typeId: f.typeId,
        isActive: f.isActive,
        typeName: f.type?.name ?? null,
      }),
    ),
  };
}
export type TaskSetup = Awaited<ReturnType<typeof taskSetup>>;

// ---- Who may give tasks to whom --------------------------------------------------------

/** Every employee who isn't deleted, with their manager and whether they still work here. */
export async function staffLinks(): Promise<(StaffLink & { name: string; code: string; userId: number | null })[]> {
  const rows = await prisma.employee.findMany({
    where: { deletedAt: null },
    select: { id: true, managerId: true, status: true, fullName: true, code: true, userId: true },
    orderBy: { fullName: "asc" },
  });
  return rows.map((e) => ({ id: e.id, managerId: e.managerId, active: e.status !== "EXITED", name: e.fullName, code: e.code, userId: e.userId }));
}

/**
 * The user's task reach: `assignable` (null = any active employee), `reach` (their permission
 * scope) and the people they may pick as assignee (themselves first).
 */
export async function assignContext(user: SessionUser) {
  const [reach, staff] = await Promise.all([scopeEmployeeIds(user), staffLinks()]);
  const assignable = assignableIds(user, reach, staff);
  const activeIds = new Set(staff.filter((s) => s.active).map((s) => s.id));
  const pickable = staff.filter((s) => s.active && (assignable === null || assignable.includes(s.id)));
  const people = [...pickable.filter((s) => s.id === user.employeeId), ...pickable.filter((s) => s.id !== user.employeeId)].map((s) => ({
    id: s.id,
    name: s.id === user.employeeId ? `${s.name} (you)` : s.name,
    code: s.code,
  }));
  return { reach, assignable, activeIds, people, assignsOthers: assignsOthers(assignable, user.employeeId) };
}
export type AssignContext = Awaited<ReturnType<typeof assignContext>>;

// ---- Task lists ----------------------------------------------------------------------

const taskInclude = {
  type: { select: { id: true, name: true } },
  priority: { select: { id: true, name: true, tone: true } },
  stage: { select: { id: true, name: true, isDone: true } },
  assignee: { select: { id: true, fullName: true, code: true } },
} satisfies Prisma.TaskInclude;
type TaskRecord = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

function toRow(t: TaskRecord, user: SessionUser, ctx: Pick<AssignContext, "assignable" | "reach">, today: string) {
  const done = t.stage.isDone;
  const dueDate = t.dueDate ? dbToYmd(t.dueDate) : null;
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    type: t.type,
    priority: t.priority ? { id: t.priority.id, name: t.priority.name, tone: toneOf(t.priority.tone) } : null,
    stage: t.stage,
    assignee: { id: t.assignee.id, name: t.assignee.fullName, code: t.assignee.code },
    createdBy: { id: t.createdById, name: t.createdByName },
    dueDate,
    due: dueState(dueDate, today, done),
    completedAt: t.completedAt?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
    values: parseValues(t.values),
    recurring: t.recurrenceId !== null,
    rights: taskRights(user, t, ctx),
  };
}
export type TaskRow = ReturnType<typeof toRow>;

/** Which tasks a tab shows (before filters). null = the tab doesn't apply. */
function viewWhere(user: SessionUser, ctx: Pick<AssignContext, "assignable" | "reach">, view: "mine" | "given" | "team"): Prisma.TaskWhereInput | null {
  const me = user.employeeId;
  if (view === "mine") return me ? { assigneeId: me } : null;
  if (view === "given") return { createdById: user.id, ...(me && { assigneeId: { not: me } }) };
  // Team: people they can give tasks to; with tasks.manage, everyone in reach.
  const lists: (number[] | null)[] = [];
  if (assignsOthers(ctx.assignable, me)) lists.push(ctx.assignable);
  if (hasPermission(user, "tasks.manage")) lists.push(ctx.reach);
  if (!lists.length) return null;
  const notMe: Prisma.TaskWhereInput = me ? { assigneeId: { not: me } } : {};
  if (lists.some((l) => l === null)) return notMe;
  const ids = [...new Set(lists.flatMap((l) => l!))].filter((id) => id !== me);
  return { AND: [{ assigneeId: { in: ids } }, notMe] };
}

const RECENT_DONE_DAYS = 14;

function filterWhere(params: TaskListParams, today: string): Prisma.TaskWhereInput[] {
  const and: Prisma.TaskWhereInput[] = [];
  if (params.stage === undefined) and.push({ OR: [{ stage: { isDone: false } }, { completedAt: { gte: istMidnight(addDays(today, -RECENT_DONE_DAYS)) } }] });
  else if (params.stage !== "all") and.push({ stageId: params.stage });
  if (params.priority) and.push({ priorityId: params.priority });
  if (params.type) and.push({ typeId: params.type });
  if (params.due === "overdue") and.push({ dueDate: { lt: new Date(`${today}T00:00:00Z`) }, stage: { isDone: false } });
  if (params.due === "today") and.push({ dueDate: new Date(`${today}T00:00:00Z`) });
  if (params.due === "week") {
    const w = weekRange(today);
    and.push({ dueDate: { gte: new Date(`${w.from}T00:00:00Z`), lte: new Date(`${w.to}T00:00:00Z`) } });
  }
  if (params.q) and.push({ title: { contains: params.q } });
  return and;
}

export const TASK_LIST_LIMIT = 500;

export async function listTasks(user: SessionUser, ctx: AssignContext, view: "mine" | "given" | "team", params: TaskListParams) {
  const scope = viewWhere(user, ctx, view);
  if (!scope) return [];
  const today = istDate();
  const rows = await prisma.task.findMany({
    where: { AND: [{ deletedAt: null }, scope, ...filterWhere(params, today)] },
    include: taskInclude,
    orderBy: [{ dueDate: "asc" }, { id: "desc" }],
    take: TASK_LIST_LIMIT,
  });
  return rows
    .map((t) => toRow(t, user, ctx, today))
    .sort((a, b) => compareTasks({ ...a, done: a.stage.isDone }, { ...b, done: b.stage.isDone }, today));
}

/** Open (not finished) tasks per tab, for the tab badges. */
export async function tabCounts(user: SessionUser, ctx: AssignContext, views: ("mine" | "given" | "team")[]) {
  const out: Partial<Record<"mine" | "given" | "team", number>> = {};
  await Promise.all(
    views.map(async (v) => {
      const scope = viewWhere(user, ctx, v);
      out[v] = scope ? await prisma.task.count({ where: { AND: [{ deletedAt: null, stage: { isDone: false } }, scope] } }) : 0;
    }),
  );
  return out;
}

/** True when the user has given tasks to others (so "Given by me" shows even without assign rights). */
export async function hasGivenTasks(user: SessionUser): Promise<boolean> {
  return (await prisma.task.count({ where: { deletedAt: null, createdById: user.id, ...(user.employeeId && { assigneeId: { not: user.employeeId } }) } })) > 0;
}

// ---- One task -----------------------------------------------------------------------

/** A task with its comments and history, or null when it's gone or not theirs to see. */
export async function taskDetail(user: SessionUser, ctx: AssignContext, id: number) {
  const t = await prisma.task.findFirst({
    where: { id, deletedAt: null },
    include: { ...taskInclude, activity: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 300 }, recurrence: { select: { id: true, title: true } } },
  });
  if (!t) return null;
  const row = toRow(t, user, ctx, istDate());
  if (!row.rights.view) return null;
  const manages = managesTask(user, t, ctx);
  return {
    ...row,
    activity: t.activity.map((a) => {
      const meta = (a.meta ?? null) as Record<string, unknown> | null;
      return {
        id: a.id,
        kind: a.kind,
        actorName: a.actorName,
        body: a.body,
        meta,
        at: a.createdAt.toISOString(),
        /** A comment changed after it was written */
        edited: a.kind === "COMMENT" && !!meta?.editedAt,
        /** The viewer may edit or delete this comment */
        canChange: canChangeComment(user, a, manages),
      };
    }),
  };
}
export type TaskDetail = NonNullable<Awaited<ReturnType<typeof taskDetail>>>;

/** Deleted tasks a task admin can bring back or remove for good (newest deletion first). */
export async function listDeletedTasks(user: SessionUser, ctx: AssignContext, q?: string) {
  if (!user.isSuperAdmin && !hasPermission(user, "tasks.manage")) return [];
  const rows = await prisma.task.findMany({
    where: { deletedAt: { not: null }, ...(ctx.reach !== null && !user.isSuperAdmin && { assigneeId: { in: ctx.reach } }), ...(q && { title: { contains: q } }) },
    include: taskInclude,
    orderBy: { deletedAt: "desc" },
    take: TASK_LIST_LIMIT,
  });
  // Who deleted each one, from the audit log.
  const logs = rows.length
    ? await prisma.auditLog.findMany({
        where: { entity: "Task", action: "DELETE", entityId: { in: rows.map((r) => String(r.id)) } },
        orderBy: { createdAt: "desc" },
        select: { entityId: true, actor: { select: { name: true, email: true, employee: { select: { fullName: true } } } } },
      })
    : [];
  const by = new Map<string, string>();
  for (const l of logs) if (l.entityId && !by.has(l.entityId)) by.set(l.entityId, l.actor?.employee?.fullName || l.actor?.name || l.actor?.email || "Someone");
  return rows.map((t) => ({
    id: t.id,
    title: t.title,
    stage: t.stage,
    assignee: { id: t.assignee.id, name: t.assignee.fullName, code: t.assignee.code },
    createdByName: t.createdByName,
    deletedAt: t.deletedAt!.toISOString(),
    deletedBy: by.get(String(t.id)) ?? null,
  }));
}
export type DeletedTaskRow = Awaited<ReturnType<typeof listDeletedTasks>>[number];

// ---- Recurring ----------------------------------------------------------------------

export async function listRecurrences(user: SessionUser, ctx: AssignContext) {
  const manages = hasPermission(user, "tasks.manage");
  const ors: Prisma.TaskRecurrenceWhereInput[] = [{ createdById: user.id }];
  if (manages) ors.push(ctx.reach === null ? { id: { gt: 0 } } : { assigneeId: { in: ctx.reach } });
  const rows = await prisma.taskRecurrence.findMany({
    where: { OR: ors },
    include: {
      type: { select: { id: true, name: true } },
      priority: { select: { id: true, name: true, tone: true } },
      assignee: { select: { id: true, fullName: true, code: true, status: true } },
    },
    orderBy: [{ isActive: "desc" }, { nextOn: "asc" }, { id: "asc" }],
    take: 500,
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    type: r.type,
    priority: r.priority ? { id: r.priority.id, name: r.priority.name, tone: toneOf(r.priority.tone) } : null,
    assignee: { id: r.assignee.id, name: r.assignee.fullName, code: r.assignee.code, left: r.assignee.status === "EXITED" },
    frequency: r.frequency,
    weekday: r.weekday,
    dayOfMonth: r.dayOfMonth,
    dueInDays: r.dueInDays,
    values: parseValues(r.values),
    nextOn: dbToYmd(r.nextOn),
    isActive: r.isActive,
    createdByName: r.createdByName,
    canEdit: taskRights(user, r, ctx).edit,
  }));
}
export type RecurrenceRow = Awaited<ReturnType<typeof listRecurrences>>[number];
