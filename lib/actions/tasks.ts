"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { notifyUsers, type Message } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { actionUser, Forbidden, hasPermission, type SessionUser } from "@/lib/session";
import { assignContext, ensureTaskDefaults, type AssignContext } from "@/lib/tasks/queries";
import { giveRecurringTasks } from "@/lib/tasks/recurring";
import { canAssignTo, canChangeComment, managesTask, nextOccurrence, taskRights } from "@/lib/tasks/rules";
import { dbToYmd, formatDate, istDate, ymdToDb } from "@/lib/time";
import {
  checkFieldValues,
  commentSchema,
  fieldSchema,
  fieldsForType,
  parseOptions,
  parseValues,
  prioritySchema,
  recurrenceSchema,
  SETUP_KINDS,
  stageSchema,
  taskSchema,
  typeSchema,
  type FieldInput,
  type FieldKind,
  type FieldValues,
  type PriorityInput,
  type RecurrenceInput,
  type SetupKind,
  type StageInput,
  type TaskFieldDef,
  type TaskInput,
  type TypeInput,
} from "@/lib/validations/tasks";

export type TaskResult = { ok: true; message: string; id?: number } | { ok: false; error: string; field?: string };

const fail = (error: string, field?: string): TaskResult => ({ ok: false, error, field });
const done = (message: string, id?: number): TaskResult => {
  revalidatePath("/tasks");
  return { ok: true, message, id };
};

async function guarded(name: string, fn: () => Promise<TaskResult>): Promise<TaskResult> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    if (err instanceof z.ZodError) return fail(err.issues[0]?.message ?? "Check the details and try again.");
    console.error(`${name} failed`, err);
    return fail("Something went wrong. Try again.");
  }
}

const zodFail = (error: z.ZodError): TaskResult => fail(error.issues[0]!.message, String(error.issues[0]!.path[0] ?? ""));
const idSchema = z.number().int().positive();
const notify = (userIds: (number | null | undefined)[], message: Message) =>
  notifyUsers(userIds.filter((u): u is number => typeof u === "number"), { ...message, title: message.title.slice(0, 200) }).catch((e) => console.error("task notify failed", e));
const asJson = (values: FieldValues) => (Object.keys(values).length ? (values as Prisma.InputJsonObject) : Prisma.DbNull);

/** Active custom fields as the checks need them. */
async function activeFields(): Promise<TaskFieldDef[]> {
  const rows = await prisma.taskField.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] });
  return rows.map((f) => ({ id: f.id, label: f.label, kind: f.kind as FieldKind, options: parseOptions(f.options), required: f.required, typeId: f.typeId }));
}

/** Checks the type, priority and custom answers shared by tasks and recurring tasks. */
async function checkCommon(
  v: { typeId: number | null; priorityId: number | null; values: Record<string, unknown> },
  keep: { typeId?: number | null; priorityId?: number | null; values?: FieldValues } = {},
): Promise<{ ok: true; values: FieldValues } | { ok: false; result: TaskResult }> {
  if (v.typeId !== null) {
    const type = await prisma.taskType.findUnique({ where: { id: v.typeId } });
    if (!type || (!type.isActive && keep.typeId !== v.typeId)) return { ok: false, result: fail("Pick a task type that is in use.", "typeId") };
  }
  if (v.priorityId !== null) {
    const priority = await prisma.taskPriority.findUnique({ where: { id: v.priorityId } });
    if (!priority || (!priority.isActive && keep.priorityId !== v.priorityId)) return { ok: false, result: fail("Pick a priority that is in use.", "priorityId") };
  }
  const all = await activeFields();
  const shown = fieldsForType(all, v.typeId);
  const checked = checkFieldValues(shown, v.values);
  if (!checked.ok) return { ok: false, result: fail(checked.error, `values.${checked.fieldId}`) };
  // Answers to fields that were turned off stay, so old tasks keep their details.
  const activeIds = new Set(all.map((f) => String(f.id)));
  const kept = Object.fromEntries(Object.entries(keep.values ?? {}).filter(([k]) => !activeIds.has(k)));
  return { ok: true, values: { ...kept, ...checked.values } };
}

const taskLink = (id: number) => `/tasks?id=${id}`;

async function loadTask(id: number) {
  return prisma.task.findFirst({
    where: { id, deletedAt: null },
    include: { stage: true, type: true, priority: true, assignee: { select: { id: true, fullName: true, userId: true } } },
  });
}

// ---- Tasks ---------------------------------------------------------------------------

/** Creates a task (id null) or saves changes to one: details, custom answers, assignee, due date, stage. */
export async function saveTask(id: number | null, input: TaskInput): Promise<TaskResult> {
  return guarded("saveTask", async () => {
    const actor = await actionUser();
    if (id !== null) idSchema.parse(id);
    await ensureTaskDefaults();
    const parsed = taskSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const v = parsed.data;
    const ctx = await assignContext(actor);
    const existing = id ? await loadTask(id) : null;
    if (id && !existing) return fail("This task no longer exists.");
    if (existing && !taskRights(actor, existing, ctx).edit) return fail("You can't change this task.");

    const reassigning = !existing || existing.assigneeId !== v.assigneeId;
    if (reassigning && !canAssignTo(ctx.assignable, v.assigneeId, ctx.activeIds)) return fail("You can't give tasks to this person.", "assigneeId");
    const assignee = await prisma.employee.findFirst({ where: { id: v.assigneeId, deletedAt: null }, select: { id: true, fullName: true, userId: true } });
    if (!assignee) return fail("Pick who does it.", "assigneeId");

    const common = await checkCommon(v, { typeId: existing?.typeId, priorityId: existing?.priorityId, values: parseValues(existing?.values) });
    if (!common.ok) return common.result;

    // Stage: the one picked (must be in use, unless it's the task's current one), else the first open stage.
    const stage = v.stageId
      ? await prisma.taskStage.findUnique({ where: { id: v.stageId } })
      : existing
        ? existing.stage
        : await prisma.taskStage.findFirst({ where: { isActive: true, isDone: false }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] });
    if (!stage || (!stage.isActive && stage.id !== existing?.stageId)) return fail("Pick a stage that is in use.", "stageId");

    const data = {
      title: v.title,
      description: v.description,
      typeId: v.typeId,
      priorityId: v.priorityId,
      stageId: stage.id,
      assigneeId: assignee.id,
      dueDate: v.dueDate ? ymdToDb(v.dueDate) : null,
      values: asJson(common.values),
    };

    if (!existing) {
      const task = await prisma.$transaction(async (tx) => {
        const t = await tx.task.create({ data: { ...data, createdById: actor.id, createdByName: actor.name, completedAt: stage.isDone ? new Date() : null } });
        await tx.taskActivity.create({ data: { taskId: t.id, kind: "CREATED", actorId: actor.id, actorName: actor.name, meta: { to: assignee.fullName } } });
        await writeAudit({ actorId: actor.id, action: "TASK_ASSIGN", entity: "Task", entityId: t.id, after: { title: v.title, assignee: assignee.fullName, due: v.dueDate, stage: stage.name } }, tx);
        return t;
      });
      if (assignee.userId !== actor.id) {
        await notify([assignee.userId], {
          title: `New task: ${v.title}`,
          body: `${actor.name} gave you this task.${v.dueDate ? ` Due ${formatDate(v.dueDate)}.` : ""}`,
          link: taskLink(task.id),
        });
      }
      return done(assignee.userId === actor.id ? "Task added" : `Task given to ${assignee.fullName}`, task.id);
    }

    // What changed, for the task's history.
    const before = {
      title: existing.title,
      description: existing.description,
      typeId: existing.typeId,
      priorityId: existing.priorityId,
      dueDate: existing.dueDate ? dbToYmd(existing.dueDate) : null,
      values: parseValues(existing.values),
    };
    const after = { title: v.title, description: v.description, typeId: v.typeId, priorityId: v.priorityId, dueDate: v.dueDate, values: common.values };
    const changed: string[] = [];
    if (before.title !== after.title) changed.push("title");
    if ((before.description ?? "") !== (after.description ?? "")) changed.push("description");
    if (before.typeId !== after.typeId) changed.push("type");
    if (before.priorityId !== after.priorityId) changed.push("priority");
    if (before.dueDate !== after.dueDate) changed.push("due date");
    if (JSON.stringify(sortKeys(before.values)) !== JSON.stringify(sortKeys(after.values))) changed.push("details");
    const stageMoved = existing.stageId !== stage.id;
    const nowDone = stage.isDone;
    const completedAt = stageMoved ? (nowDone ? new Date() : null) : existing.completedAt;

    if (!changed.length && !stageMoved && !reassigning) return done("Nothing to save", existing.id);

    await prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id: existing.id }, data: { ...data, completedAt } });
      if (changed.length) await tx.taskActivity.create({ data: { taskId: existing.id, kind: "EDIT", actorId: actor.id, actorName: actor.name, meta: { fields: changed } } });
      if (reassigning) await tx.taskActivity.create({ data: { taskId: existing.id, kind: "ASSIGNEE", actorId: actor.id, actorName: actor.name, meta: { from: existing.assignee.fullName, to: assignee.fullName } } });
      if (stageMoved) await tx.taskActivity.create({ data: { taskId: existing.id, kind: "STAGE", actorId: actor.id, actorName: actor.name, meta: { from: existing.stage.name, to: stage.name } } });
      if (changed.length) await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "Task", entityId: existing.id, before, after: { ...after, changed } }, tx);
      if (reassigning) await writeAudit({ actorId: actor.id, action: "TASK_ASSIGN", entity: "Task", entityId: existing.id, before: { assignee: existing.assignee.fullName }, after: { assignee: assignee.fullName } }, tx);
      if (stageMoved) await writeAudit({ actorId: actor.id, action: "TASK_STAGE", entity: "Task", entityId: existing.id, before: { stage: existing.stage.name }, after: { stage: stage.name } }, tx);
    });

    if (reassigning && assignee.userId !== actor.id) {
      await notify([assignee.userId], {
        title: `New task: ${v.title}`,
        body: `${actor.name} gave you this task (it was with ${existing.assignee.fullName}).${v.dueDate ? ` Due ${formatDate(v.dueDate)}.` : ""}`,
        link: taskLink(existing.id),
      });
    }
    if (stageMoved && nowDone && existing.createdById && existing.createdById !== actor.id) {
      await notify([existing.createdById], { title: `Task done: ${v.title}`, body: `${actor.name} moved it to ${stage.name}.`, link: taskLink(existing.id) });
    }
    return done("Task saved", existing.id);
  });
}

function sortKeys(o: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
}

/** Moves a task to another stage (the assignee, or anyone who can edit it). */
export async function moveTask(id: number, stageId: number): Promise<TaskResult> {
  return guarded("moveTask", async () => {
    const actor = await actionUser();
    idSchema.parse(id);
    idSchema.parse(stageId);
    const task = await loadTask(id);
    if (!task) return fail("This task no longer exists.");
    const ctx = await assignContext(actor);
    if (!taskRights(actor, task, ctx).work) return fail("You can't move this task.");
    const stage = await prisma.taskStage.findUnique({ where: { id: stageId } });
    if (!stage || !stage.isActive) return fail("Pick a stage that is in use.");
    if (stage.id === task.stageId) return done(`Already in ${stage.name}`, id);

    const moved = await prisma.$transaction(async (tx) => {
      // Only from the stage we read (two people moving it at once).
      const r = await tx.task.updateMany({ where: { id, stageId: task.stageId, deletedAt: null }, data: { stageId: stage.id, completedAt: stage.isDone ? new Date() : null } });
      if (r.count === 0) return false;
      await tx.taskActivity.create({ data: { taskId: id, kind: "STAGE", actorId: actor.id, actorName: actor.name, meta: { from: task.stage.name, to: stage.name } } });
      await writeAudit({ actorId: actor.id, action: "TASK_STAGE", entity: "Task", entityId: id, before: { stage: task.stage.name }, after: { stage: stage.name } }, tx);
      return true;
    });
    if (!moved) return fail("Someone moved this task a moment ago. Refresh to see it.");
    if (stage.isDone && !task.stage.isDone && task.createdById && task.createdById !== actor.id) {
      await notify([task.createdById], { title: `Task done: ${task.title}`, body: `${actor.name} moved it to ${stage.name}.`, link: taskLink(id) });
    }
    return done(`Moved to ${stage.name}`, id);
  });
}

/** Adds a comment (the assignee, or anyone who can edit the task). */
export async function commentTask(id: number, body: string): Promise<TaskResult> {
  return guarded("commentTask", async () => {
    const actor = await actionUser();
    idSchema.parse(id);
    const parsed = commentSchema.safeParse(body);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, "comment");
    const text = parsed.data;
    const task = await loadTask(id);
    if (!task) return fail("This task no longer exists.");
    const ctx = await assignContext(actor);
    if (!taskRights(actor, task, ctx).work) return fail("You can't comment on this task.");
    await prisma.$transaction(async (tx) => {
      await tx.taskActivity.create({ data: { taskId: id, kind: "COMMENT", actorId: actor.id, actorName: actor.name, body: text } });
      await writeAudit({ actorId: actor.id, action: "TASK_COMMENT", entity: "Task", entityId: id, after: { comment: text.slice(0, 300) } }, tx);
    });
    const fromAssignee = !!actor.employeeId && actor.employeeId === task.assigneeId;
    // The assignee's comments go to whoever gave the task; anyone else's go to the assignee.
    const to = fromAssignee ? task.createdById : task.assignee.userId;
    if (to && to !== actor.id) {
      await notify([to], { title: `Comment on: ${task.title}`, body: `${actor.name}: ${text}`, link: taskLink(id) });
    }
    return done("Comment added", id);
  });
}

/** Removes a task (kept in the database, hidden everywhere). */
export async function deleteTask(id: number): Promise<TaskResult> {
  return guarded("deleteTask", async () => {
    const actor = await actionUser();
    idSchema.parse(id);
    const task = await loadTask(id);
    if (!task) return fail("This task no longer exists.");
    const ctx = await assignContext(actor);
    if (!taskRights(actor, task, ctx).edit) return fail("You can't delete this task.");
    await prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id }, data: { deletedAt: new Date() } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "Task", entityId: id, before: { title: task.title, assignee: task.assignee.fullName, stage: task.stage.name } }, tx);
    });
    return done("Task deleted");
  });
}

// ---- Deleted tasks and comments (task admins) -------------------------------------------

/** A deleted task the actor manages (Super Admin, or tasks.manage with the assignee in reach). */
async function deletedTask(actor: SessionUser, id: number) {
  idSchema.parse(id);
  const task = await prisma.task.findFirst({ where: { id, deletedAt: { not: null } }, include: { stage: true, assignee: { select: { fullName: true, deletedAt: true } } } });
  if (!task) throw new Forbidden("This task isn't in the deleted list any more. Refresh to see it.");
  const ctx = await assignContext(actor);
  if (!managesTask(actor, task, ctx)) throw new Forbidden("You can't manage this task.");
  return task;
}

/** Brings a deleted task back, as it was. */
export async function restoreTask(id: number): Promise<TaskResult> {
  return guarded("restoreTask", async () => {
    const actor = await actionUser();
    const task = await deletedTask(actor, id);
    await prisma.$transaction(async (tx) => {
      const r = await tx.task.updateMany({ where: { id, deletedAt: { not: null } }, data: { deletedAt: null } });
      if (!r.count) throw new Forbidden("This task was restored a moment ago. Refresh to see it.");
      await tx.taskActivity.create({ data: { taskId: id, kind: "EDIT", actorId: actor.id, actorName: actor.name, meta: { fields: ["restored it"] } } });
      await writeAudit({ actorId: actor.id, action: "RESTORE", entity: "Task", entityId: id, before: { deletedAt: task.deletedAt }, after: { title: task.title, assignee: task.assignee.fullName, stage: task.stage.name } }, tx);
    });
    return done(`"${task.title}" is back${task.assignee.deletedAt ? `. ${task.assignee.fullName} has left, so give it to someone else.` : ""}`, id);
  });
}

/** Removes a deleted task for good, with its comments and history (the audit log keeps a copy). */
export async function purgeTask(id: number, reason = ""): Promise<TaskResult> {
  return guarded("purgeTask", async () => {
    const actor = await actionUser();
    const why = z.string().trim().max(500, "Keep the reason under 500 characters").parse(reason);
    const task = await deletedTask(actor, id);
    const comments = await prisma.taskActivity.findMany({ where: { taskId: id, kind: "COMMENT" }, select: { actorName: true, body: true, createdAt: true } });
    await prisma.$transaction(async (tx) => {
      await tx.task.delete({ where: { id } });
      await writeAudit(
        {
          actorId: actor.id,
          action: "PURGE",
          entity: "Task",
          entityId: id,
          before: {
            title: task.title,
            description: task.description,
            assignee: task.assignee.fullName,
            stage: task.stage.name,
            createdBy: task.createdByName,
            dueDate: task.dueDate ? dbToYmd(task.dueDate) : null,
            values: parseValues(task.values),
            comments: comments.map((c) => ({ by: c.actorName, at: c.createdAt, body: c.body })),
          },
          reason: why || null,
        },
        tx,
      );
    });
    return done(`"${task.title}" deleted for good`);
  });
}

/** A comment the actor may change: their own, or any on a task they manage. */
async function ownComment(actor: SessionUser, activityId: number) {
  idSchema.parse(activityId);
  const a = await prisma.taskActivity.findUnique({ where: { id: activityId }, include: { task: { select: { id: true, title: true, assigneeId: true, createdById: true, deletedAt: true } } } });
  if (!a || a.kind !== "COMMENT" || a.task.deletedAt) throw new Forbidden("This comment no longer exists. Refresh to see the task.");
  const ctx = await assignContext(actor);
  if (!canChangeComment(actor, a, managesTask(actor, a.task, ctx))) throw new Forbidden("Only the person who wrote it, or a task admin, can change this comment.");
  return a;
}

export async function editTaskComment(activityId: number, body: string): Promise<TaskResult> {
  return guarded("editTaskComment", async () => {
    const actor = await actionUser();
    const parsed = commentSchema.safeParse(body);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, "comment");
    const a = await ownComment(actor, activityId);
    if (a.body === parsed.data) return done("Nothing to save", a.taskId);
    const meta = { ...((a.meta ?? {}) as Record<string, unknown>), editedAt: new Date().toISOString(), editedBy: actor.name };
    await prisma.$transaction(async (tx) => {
      await tx.taskActivity.update({ where: { id: a.id }, data: { body: parsed.data, meta } });
      await writeAudit({ actorId: actor.id, action: "TASK_COMMENT_EDIT", entity: "Task", entityId: a.taskId, before: { commentId: a.id, by: a.actorName, comment: a.body }, after: { comment: parsed.data } }, tx);
    });
    return done("Comment saved", a.taskId);
  });
}

export async function deleteTaskComment(activityId: number): Promise<TaskResult> {
  return guarded("deleteTaskComment", async () => {
    const actor = await actionUser();
    const a = await ownComment(actor, activityId);
    await prisma.$transaction(async (tx) => {
      await tx.taskActivity.delete({ where: { id: a.id } });
      await writeAudit({ actorId: actor.id, action: "TASK_COMMENT_DELETE", entity: "Task", entityId: a.taskId, before: { commentId: a.id, by: a.actorName, at: a.createdAt, comment: a.body } }, tx);
    });
    return done("Comment deleted", a.taskId);
  });
}

// ---- Setup (tasks.manage) --------------------------------------------------------------

async function manager(): Promise<SessionUser> {
  return actionUser("tasks.manage");
}

/** Keeps at least one stage in use, and at least one of those a done stage. */
async function stageRulesHold(changeId: number | null, next: { isDone: boolean; isActive: boolean } | null): Promise<string | null> {
  const stages = await prisma.taskStage.findMany();
  const after = stages.map((s) => (s.id === changeId ? (next ? { ...s, ...next } : null) : s)).filter((s): s is (typeof stages)[number] => !!s);
  if (changeId === null && next) after.push({ ...stages[0]!, id: -1, ...next });
  const active = after.filter((s) => s.isActive);
  if (!active.some((s) => !s.isDone)) return "Keep at least one stage that isn't a done stage, so tasks have somewhere to start.";
  if (!active.some((s) => s.isDone)) return "Keep at least one done stage, so tasks can be finished.";
  return null;
}

export async function saveStage(id: number | null, input: StageInput): Promise<TaskResult> {
  return guarded("saveStage", async () => {
    const actor = await manager();
    if (id !== null) idSchema.parse(id);
    const parsed = stageSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const v = parsed.data;
    const clash = await prisma.taskStage.findFirst({ where: { name: v.name, ...(id && { id: { not: id } }) } });
    if (clash) return fail("A stage with this name already exists.", "name");
    const existing = id ? await prisma.taskStage.findUnique({ where: { id } }) : null;
    if (id && !existing) return fail("This stage no longer exists.");
    const broken = await stageRulesHold(id, v);
    if (broken) return fail(broken);
    await prisma.$transaction(async (tx) => {
      let stageId: number;
      if (existing) {
        await tx.taskStage.update({ where: { id: existing.id }, data: v });
        stageId = existing.id;
        // Becoming (or no longer being) a done stage finishes (or reopens) the tasks in it.
        if (existing.isDone !== v.isDone) await tx.task.updateMany({ where: { stageId, deletedAt: null }, data: { completedAt: v.isDone ? new Date() : null } });
      } else {
        const last = await tx.taskStage.aggregate({ _max: { sortOrder: true } });
        stageId = (await tx.taskStage.create({ data: { ...v, sortOrder: (last._max.sortOrder ?? 0) + 1 } })).id;
      }
      await writeAudit({ actorId: actor.id, action: existing ? "UPDATE" : "CREATE", entity: "TaskStage", entityId: stageId, before: existing ? { name: existing.name, isDone: existing.isDone, isActive: existing.isActive } : undefined, after: v }, tx);
    });
    return done(existing ? "Stage saved" : "Stage added");
  });
}

export async function deleteStage(id: number): Promise<TaskResult> {
  return guarded("deleteStage", async () => {
    const actor = await manager();
    idSchema.parse(id);
    const s = await prisma.taskStage.findUnique({ where: { id }, include: { _count: { select: { tasks: true } } } });
    if (!s) return fail("This stage no longer exists.");
    if (s._count.tasks) return fail(`${s.name} has tasks. Turn it off instead so their history stays.`);
    const broken = await stageRulesHold(id, null);
    if (broken) return fail(broken);
    await prisma.$transaction(async (tx) => {
      await tx.taskStage.delete({ where: { id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "TaskStage", entityId: id, before: { name: s.name } }, tx);
    });
    return done(`${s.name} deleted`);
  });
}

export async function saveTaskType(id: number | null, input: TypeInput): Promise<TaskResult> {
  return guarded("saveTaskType", async () => {
    const actor = await manager();
    if (id !== null) idSchema.parse(id);
    const parsed = typeSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const v = parsed.data;
    const clash = await prisma.taskType.findFirst({ where: { name: v.name, ...(id && { id: { not: id } }) } });
    if (clash) return fail("A task type with this name already exists.", "name");
    const existing = id ? await prisma.taskType.findUnique({ where: { id } }) : null;
    if (id && !existing) return fail("This task type no longer exists.");
    await prisma.$transaction(async (tx) => {
      const last = existing ? null : await tx.taskType.aggregate({ _max: { sortOrder: true } });
      const t = existing ? await tx.taskType.update({ where: { id: existing.id }, data: v }) : await tx.taskType.create({ data: { ...v, sortOrder: (last?._max.sortOrder ?? 0) + 1 } });
      await writeAudit({ actorId: actor.id, action: existing ? "UPDATE" : "CREATE", entity: "TaskType", entityId: t.id, before: existing ? { name: existing.name, isActive: existing.isActive } : undefined, after: v }, tx);
    });
    return done(existing ? "Task type saved" : "Task type added");
  });
}

export async function deleteTaskType(id: number): Promise<TaskResult> {
  return guarded("deleteTaskType", async () => {
    const actor = await manager();
    idSchema.parse(id);
    const t = await prisma.taskType.findUnique({ where: { id }, include: { _count: { select: { tasks: true, recurring: true, fields: true } } } });
    if (!t) return fail("This task type no longer exists.");
    if (t._count.tasks || t._count.recurring) return fail(`${t.name} is used by tasks. Turn it off instead so their history stays.`);
    await prisma.$transaction(async (tx) => {
      await tx.taskType.delete({ where: { id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "TaskType", entityId: id, before: { name: t.name, fields: t._count.fields } }, tx);
    });
    return done(`${t.name} deleted`);
  });
}

export async function savePriority(id: number | null, input: PriorityInput): Promise<TaskResult> {
  return guarded("savePriority", async () => {
    const actor = await manager();
    if (id !== null) idSchema.parse(id);
    const parsed = prioritySchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const v = parsed.data;
    const clash = await prisma.taskPriority.findFirst({ where: { name: v.name, ...(id && { id: { not: id } }) } });
    if (clash) return fail("A priority with this name already exists.", "name");
    const existing = id ? await prisma.taskPriority.findUnique({ where: { id } }) : null;
    if (id && !existing) return fail("This priority no longer exists.");
    await prisma.$transaction(async (tx) => {
      const last = existing ? null : await tx.taskPriority.aggregate({ _max: { sortOrder: true } });
      const p = existing
        ? await tx.taskPriority.update({ where: { id: existing.id }, data: v })
        : await tx.taskPriority.create({ data: { ...v, sortOrder: (last?._max.sortOrder ?? 0) + 1 } });
      await writeAudit(
        { actorId: actor.id, action: existing ? "UPDATE" : "CREATE", entity: "TaskPriority", entityId: p.id, before: existing ? { name: existing.name, dueInDays: existing.dueInDays, tone: existing.tone, isActive: existing.isActive } : undefined, after: v },
        tx,
      );
    });
    return done(existing ? "Priority saved" : "Priority added");
  });
}

export async function deletePriority(id: number): Promise<TaskResult> {
  return guarded("deletePriority", async () => {
    const actor = await manager();
    idSchema.parse(id);
    const p = await prisma.taskPriority.findUnique({ where: { id }, include: { _count: { select: { tasks: true, recurring: true } } } });
    if (!p) return fail("This priority no longer exists.");
    if (p._count.tasks || p._count.recurring) return fail(`${p.name} is used by tasks. Turn it off instead so their history stays.`);
    await prisma.$transaction(async (tx) => {
      await tx.taskPriority.delete({ where: { id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "TaskPriority", entityId: id, before: { name: p.name } }, tx);
    });
    return done(`${p.name} deleted`);
  });
}

/** How many tasks and recurring tasks have an answer for a field. */
async function fieldAnswers(fieldId: number): Promise<number> {
  const path = `$."${fieldId}"`;
  const [tasks, repeats] = await Promise.all([
    prisma.$queryRaw<{ n: bigint | number }[]>`SELECT COUNT(*) AS n FROM \`Task\` WHERE \`values\` IS NOT NULL AND JSON_CONTAINS_PATH(\`values\`, 'one', ${path})`,
    prisma.$queryRaw<{ n: bigint | number }[]>`SELECT COUNT(*) AS n FROM \`TaskRecurrence\` WHERE \`values\` IS NOT NULL AND JSON_CONTAINS_PATH(\`values\`, 'one', ${path})`,
  ]);
  return Number(tasks[0]?.n ?? 0) + Number(repeats[0]?.n ?? 0);
}

export async function saveTaskField(id: number | null, input: FieldInput): Promise<TaskResult> {
  return guarded("saveTaskField", async () => {
    const actor = await manager();
    if (id !== null) idSchema.parse(id);
    const parsed = fieldSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const v = parsed.data;
    const existing = id ? await prisma.taskField.findUnique({ where: { id } }) : null;
    if (id && !existing) return fail("This field no longer exists.");
    if (v.typeId !== null && !(await prisma.taskType.findUnique({ where: { id: v.typeId } }))) return fail("Pick a task type.", "typeId");
    if (existing && existing.kind !== v.kind && (await fieldAnswers(existing.id)) > 0) {
      return fail("Tasks already have answers in this field, so its kind can't change. Add a new field instead.", "kind");
    }
    const data = { label: v.label, kind: v.kind, options: v.kind === "SELECT" ? v.options : Prisma.DbNull, required: v.required, typeId: v.typeId, isActive: v.isActive };
    await prisma.$transaction(async (tx) => {
      const last = existing ? null : await tx.taskField.aggregate({ _max: { sortOrder: true } });
      const f = existing ? await tx.taskField.update({ where: { id: existing.id }, data }) : await tx.taskField.create({ data: { ...data, sortOrder: (last?._max.sortOrder ?? 0) + 1 } });
      await writeAudit(
        { actorId: actor.id, action: existing ? "UPDATE" : "CREATE", entity: "TaskField", entityId: f.id, before: existing ? { label: existing.label, kind: existing.kind, required: existing.required, typeId: existing.typeId, isActive: existing.isActive } : undefined, after: v },
        tx,
      );
    });
    return done(existing ? "Field saved" : "Field added");
  });
}

export async function deleteTaskField(id: number): Promise<TaskResult> {
  return guarded("deleteTaskField", async () => {
    const actor = await manager();
    idSchema.parse(id);
    const f = await prisma.taskField.findUnique({ where: { id } });
    if (!f) return fail("This field no longer exists.");
    if ((await fieldAnswers(id)) > 0) return fail(`Tasks have answers in ${f.label}. Turn it off instead so they keep them.`);
    await prisma.$transaction(async (tx) => {
      await tx.taskField.delete({ where: { id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "TaskField", entityId: id, before: { label: f.label, kind: f.kind } }, tx);
    });
    return done(`${f.label} deleted`);
  });
}

/** Saves a new order for stages, types, priorities or fields (ids top to bottom). */
export async function reorderTaskSetup(kind: SetupKind, ids: number[]): Promise<TaskResult> {
  return guarded("reorderTaskSetup", async () => {
    const actor = await manager();
    z.enum(SETUP_KINDS).parse(kind);
    const list = z.array(idSchema).min(1).max(500).parse(ids);
    await prisma.$transaction(async (tx) => {
      for (const [i, id] of list.entries()) {
        const data = { sortOrder: i + 1 };
        const where = { id };
        if (kind === "stage") await tx.taskStage.updateMany({ where, data });
        else if (kind === "type") await tx.taskType.updateMany({ where, data });
        else if (kind === "priority") await tx.taskPriority.updateMany({ where, data });
        else await tx.taskField.updateMany({ where, data });
      }
      const entity = { stage: "TaskStage", type: "TaskType", priority: "TaskPriority", field: "TaskField" }[kind];
      await writeAudit({ actorId: actor.id, action: "UPDATE", entity, entityId: null, after: { order: list } }, tx);
    });
    return done("Order saved");
  });
}

// ---- Recurring tasks -------------------------------------------------------------------

async function recurrenceFor(actor: SessionUser, id: number, ctx: AssignContext) {
  const r = await prisma.taskRecurrence.findUnique({ where: { id }, include: { assignee: { select: { fullName: true, status: true, deletedAt: true } } } });
  if (!r) return { error: "This recurring task no longer exists." } as const;
  if (!taskRights(actor, r, ctx).edit) return { error: "You can't change this recurring task." } as const;
  return { r } as const;
}

/** Creates or edits a recurring task. When it falls due today, today's task is given straight away. */
export async function saveRecurrence(id: number | null, input: RecurrenceInput): Promise<TaskResult> {
  return guarded("saveRecurrence", async () => {
    const actor = await actionUser();
    if (id !== null) idSchema.parse(id);
    await ensureTaskDefaults();
    const parsed = recurrenceSchema.safeParse(input);
    if (!parsed.success) return zodFail(parsed.error);
    const v = parsed.data;
    const ctx = await assignContext(actor);
    if (!ctx.assignsOthers && !hasPermission(actor, "tasks.manage")) throw new Forbidden();
    const found = id ? await recurrenceFor(actor, id, ctx) : null;
    if (found && "error" in found) return fail(found.error!);
    const existing = found?.r ?? null;

    if ((!existing || existing.assigneeId !== v.assigneeId) && !canAssignTo(ctx.assignable, v.assigneeId, ctx.activeIds)) return fail("You can't give tasks to this person.", "assigneeId");
    const assignee = await prisma.employee.findFirst({ where: { id: v.assigneeId, deletedAt: null }, select: { fullName: true, status: true } });
    if (!assignee || assignee.status === "EXITED") return fail("Pick someone who still works here.", "assigneeId");
    const common = await checkCommon(v, { typeId: existing?.typeId, priorityId: existing?.priorityId, values: parseValues(existing?.values) });
    if (!common.ok) return common.result;

    const today = istDate();
    if (v.startOn < today) return fail("Pick today or a later day.", "startOn");
    const nextOn = nextOccurrence(v.startOn, v, true);
    const data = {
      title: v.title,
      description: v.description,
      typeId: v.typeId,
      priorityId: v.priorityId,
      assigneeId: v.assigneeId,
      frequency: v.frequency,
      weekday: v.weekday,
      dayOfMonth: v.dayOfMonth,
      dueInDays: v.dueInDays,
      values: asJson(common.values),
      nextOn: ymdToDb(nextOn),
    };
    const saved = await prisma.$transaction(async (tx) => {
      const r = existing
        ? await tx.taskRecurrence.update({ where: { id: existing.id }, data })
        : await tx.taskRecurrence.create({ data: { ...data, createdById: actor.id, createdByName: actor.name } });
      await writeAudit(
        {
          actorId: actor.id,
          action: existing ? "UPDATE" : "CREATE",
          entity: "TaskRecurrence",
          entityId: r.id,
          before: existing ? { title: existing.title, assigneeId: existing.assigneeId, frequency: existing.frequency, nextOn: dbToYmd(existing.nextOn) } : undefined,
          after: { ...v, assignee: assignee.fullName, nextOn },
        },
        tx,
      );
      return r;
    });
    let given = false;
    if (saved.isActive && nextOn === today) given = (await giveRecurringTasks(today, { ids: [saved.id] })).created.length > 0;
    const label = existing ? "Recurring task saved" : "Recurring task added";
    if (!saved.isActive) return done(`${label} (paused)`, saved.id);
    return done(given ? `${label}. Today's task was given` : `${label} · next one on ${formatDate(nextOn)}`, saved.id);
  });
}

/** Pauses or restarts a recurring task. */
export async function setRecurrenceActive(id: number, active: boolean): Promise<TaskResult> {
  return guarded("setRecurrenceActive", async () => {
    const actor = await actionUser();
    idSchema.parse(id);
    z.boolean().parse(active);
    const ctx = await assignContext(actor);
    const found = await recurrenceFor(actor, id, ctx);
    if ("error" in found) return fail(found.error!);
    const r = found.r;
    if (r.isActive === active) return done(active ? "Already running" : "Already paused");
    if (active && (r.assignee.status === "EXITED" || r.assignee.deletedAt)) return fail(`${r.assignee.fullName} has left. Edit it and give it to someone else first.`);
    const today = istDate();
    // Restarting after a pause: the next day on or after today, no catching up.
    const nextOn = active && dbToYmd(r.nextOn) < today ? nextOccurrence(today, { frequency: r.frequency, weekday: r.weekday, dayOfMonth: r.dayOfMonth }, true) : dbToYmd(r.nextOn);
    await prisma.$transaction(async (tx) => {
      await tx.taskRecurrence.update({ where: { id }, data: { isActive: active, nextOn: ymdToDb(nextOn) } });
      await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "TaskRecurrence", entityId: id, before: { isActive: r.isActive }, after: { isActive: active, nextOn } }, tx);
    });
    let given = false;
    if (active && nextOn === today) given = (await giveRecurringTasks(today, { ids: [id] })).created.length > 0;
    return done(active ? (given ? "Restarted. Today's task was given" : `Restarted · next one on ${formatDate(nextOn)}`) : "Paused");
  });
}

/** Deletes a recurring task. Tasks it already gave stay. */
export async function deleteRecurrence(id: number): Promise<TaskResult> {
  return guarded("deleteRecurrence", async () => {
    const actor = await actionUser();
    idSchema.parse(id);
    const ctx = await assignContext(actor);
    const found = await recurrenceFor(actor, id, ctx);
    if ("error" in found) return fail(found.error!);
    const r = found.r;
    await prisma.$transaction(async (tx) => {
      await tx.taskRecurrence.delete({ where: { id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "TaskRecurrence", entityId: id, before: { title: r.title, assignee: r.assignee.fullName, frequency: r.frequency } }, tx);
    });
    return done("Recurring task deleted");
  });
}
