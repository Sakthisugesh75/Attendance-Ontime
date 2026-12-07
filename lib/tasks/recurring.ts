import "server-only";
import type { Prisma } from "@prisma/client";
import { writeAudit } from "@/lib/audit";
import { notifyUsers } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { dbToYmd, ymdToDb } from "@/lib/time";
import { parseValues } from "@/lib/validations/tasks";
import { runRecurringTasks, type DueRecurrence, type RecurringDeps } from "./recurring-core";

/** The recurring run backed by the database and the notification service. */
export const prismaRecurringDeps: RecurringDeps = {
  async dueRecurrences(today, ids) {
    const rows = await prisma.taskRecurrence.findMany({
      where: { isActive: true, nextOn: { lte: ymdToDb(today) }, ...(ids && { id: { in: ids } }) },
      include: { assignee: { select: { fullName: true, userId: true, status: true, deletedAt: true } } },
      orderBy: { id: "asc" },
    });
    return rows.map(
      (r): DueRecurrence => ({
        id: r.id,
        title: r.title,
        description: r.description,
        typeId: r.typeId,
        priorityId: r.priorityId,
        assigneeId: r.assigneeId,
        frequency: r.frequency,
        weekday: r.weekday,
        dayOfMonth: r.dayOfMonth,
        dueInDays: r.dueInDays,
        values: parseValues(r.values),
        nextOn: dbToYmd(r.nextOn),
        createdById: r.createdById,
        createdByName: r.createdByName,
        assignee: { name: r.assignee.fullName, userId: r.assignee.userId, left: r.assignee.status === "EXITED" || !!r.assignee.deletedAt },
      }),
    );
  },

  async firstStageId() {
    const stage =
      (await prisma.taskStage.findFirst({ where: { isActive: true, isDone: false }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] })) ??
      (await prisma.taskStage.findFirst({ where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }));
    return stage?.id ?? null;
  },

  async give(r, input) {
    return prisma.$transaction(async (tx) => {
      const claimed = await tx.taskRecurrence.updateMany({ where: { id: r.id, isActive: true, nextOn: ymdToDb(r.nextOn) }, data: { nextOn: ymdToDb(input.nextOn) } });
      if (claimed.count === 0) return null;
      const task = await tx.task.create({
        data: {
          title: r.title,
          description: r.description,
          typeId: r.typeId,
          priorityId: r.priorityId,
          stageId: input.stageId,
          assigneeId: r.assigneeId,
          createdById: r.createdById,
          createdByName: r.createdByName,
          dueDate: input.dueDate ? ymdToDb(input.dueDate) : null,
          values: Object.keys(r.values).length ? (r.values as Prisma.InputJsonObject) : undefined,
          recurrenceId: r.id,
        },
      });
      await tx.taskActivity.create({
        data: { taskId: task.id, kind: "CREATED", actorId: r.createdById, actorName: r.createdByName, meta: { to: r.assignee.name, recurring: true } },
      });
      await writeAudit(
        { actorId: null, action: "TASK_ASSIGN", entity: "Task", entityId: task.id, after: { title: r.title, assignee: r.assignee.name, recurrenceId: r.id, due: input.dueDate }, ip: null },
        tx,
      );
      return task.id;
    });
  },

  async pause(r) {
    await prisma.$transaction(async (tx) => {
      await tx.taskRecurrence.update({ where: { id: r.id }, data: { isActive: false } });
      await writeAudit({ actorId: null, action: "UPDATE", entity: "TaskRecurrence", entityId: r.id, before: { isActive: true }, after: { isActive: false }, reason: `${r.assignee.name} has left`, ip: null }, tx);
    });
  },

  async notify(userIds, message) {
    await notifyUsers(userIds, message).catch((e) => console.error("task notify failed", e));
  },
};

/** Gives the recurring tasks due on `today` (see runRecurringTasks). */
export const giveRecurringTasks = (today: string, opts: { ids?: number[] } = {}) => runRecurringTasks(today, prismaRecurringDeps, opts);
