"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { writeAudit } from "@/lib/audit";
import { teamDay } from "@/lib/daily-reports";
import { notifyUsers } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { actionUser, canReachEmployee, Forbidden, scopeEmployeeIds } from "@/lib/session";
import { addDays, dbToYmd, formatDate, istDate, ymdToDb } from "@/lib/time";
import { formForEmployee } from "@/lib/report-forms";
import { adminReportSchema, checkReportContent, checkReportDate, keepSections, MAX_BACK_DAYS, reportActionSchema, reportSchema, reviewSchema, totalHours } from "@/lib/validations/daily-reports";
import { checkAnswers, parseAnswers } from "@/lib/validations/report-forms";

export type ReportResult = { ok: true; id: number; message: string } | { ok: false; error: string; field?: string };
export type SimpleResult = { ok: true; message: string } | { ok: false; error: string };

const fail = (error: string, field?: string) => ({ ok: false as const, error, field });

function revalidate() {
  revalidatePath("/daily-reports");
  revalidatePath("/dashboard");
  // The sidebar's "waiting for review" count lives in the shared layout.
  revalidatePath("/", "layout");
}

// ---- Employee: send / edit --------------------------------------------------

/**
 * Creates or updates the signed-in employee's report for one day (today or up to
 * MAX_BACK_DAYS back). The employee always comes from the session. A reviewed report is final.
 */
export async function saveDailyReport(input: unknown): Promise<ReportResult> {
  try {
    const actor = await actionUser();
    if (!actor.employeeId) return fail("Your sign-in isn't linked to an employee record.");
    const parsed = reportSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));

    // The report form for this person decides which sections count and the extra fields.
    const reportForm = await formForEmployee(actor.employeeId);
    const v = keepSections(parsed.data, reportForm.sections);
    const content = checkReportContent(v, reportForm.sections);
    if (content) return fail(content.message, content.field);
    const checked = checkAnswers(reportForm.fields, v.answers);
    if (!checked.ok) return fail(checked.message, `answer:${checked.fieldId}`);

    const employee = await prisma.employee.findUnique({ where: { id: actor.employeeId }, select: { joiningDate: true } });
    const dateError = checkReportDate(v.date, istDate(), employee ? dbToYmd(employee.joiningDate) : null);
    if (dateError) return fail(dateError, "date");

    const key = { employeeId_date: { employeeId: actor.employeeId, date: ymdToDb(v.date) } };
    const data = {
      tasks: v.tasks as unknown as Prisma.InputJsonValue,
      summary: v.summary,
      tomorrowPlan: v.tomorrowPlan,
      blockers: v.blockers,
      answers: checked.answers.length ? (checked.answers as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    };
    const after = { date: v.date, tasks: v.tasks.length, hours: totalHours(v.tasks), blockers: !!v.blockers };

    const saved = await prisma.$transaction(async (tx) => {
      const existing = await tx.dailyReport.findUnique({ where: key });
      if (existing?.reviewedAt) throw new Forbidden("This report has been reviewed and can't be changed any more.");
      if (existing) {
        // Guarded on reviewedAt so a review landing in between wins.
        const res = await tx.dailyReport.updateMany({ where: { id: existing.id, reviewedAt: null }, data });
        if (res.count !== 1) throw new Forbidden("This report was reviewed in the meantime. Refresh the page.");
        await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "DailyReport", entityId: existing.id, before: { tasks: parseCount(existing.tasks), blockers: !!existing.blockers }, after }, tx);
        return { id: existing.id, created: false };
      }
      const r = await tx.dailyReport.create({ data: { ...data, employeeId: actor.employeeId!, date: ymdToDb(v.date) } });
      await writeAudit({ actorId: actor.id, action: "CREATE", entity: "DailyReport", entityId: r.id, after }, tx);
      return { id: r.id, created: true };
    });

    revalidate();
    return { ok: true, id: saved.id, message: saved.created ? "Report sent" : "Report updated" };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    // Two tabs creating the same day at once: the unique key catches the second.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return fail("This day's report was just sent from somewhere else. Refresh the page.");
    console.error("saveDailyReport failed", err);
    return fail("Could not send the report. Try again.");
  }
}

const parseCount = (tasks: Prisma.JsonValue) => (Array.isArray(tasks) ? tasks.length : 0);

// ---- Reviewer ---------------------------------------------------------------

/** Marks a report as read, with an optional comment, and tells the employee. */
export async function reviewDailyReport(input: unknown): Promise<SimpleResult> {
  try {
    const actor = await actionUser("dailyreports.review");
    const parsed = reviewSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const { id, comment } = parsed.data;

    const r = await prisma.dailyReport.findUnique({ where: { id }, include: { employee: { select: { userId: true } } } });
    if (!r || !(await canReachEmployee(actor, r.employeeId))) return fail("That report isn't in your reach.");
    if (r.employee.userId === actor.id && !actor.isSuperAdmin) return fail("You can't review your own report.");
    if (r.reviewedAt) return fail("This report has already been reviewed.");

    await prisma.$transaction(async (tx) => {
      const res = await tx.dailyReport.updateMany({ where: { id, reviewedAt: null }, data: { reviewedById: actor.id, reviewedAt: new Date(), reviewComment: comment || null } });
      if (res.count !== 1) throw new Forbidden("This report was reviewed in the meantime. Refresh the page.");
      await writeAudit({ actorId: actor.id, action: "REVIEW", entity: "DailyReport", entityId: id, after: { reviewed: true, comment: comment || null } }, tx);
    });

    if (r.employee.userId) {
      const day = formatDate(dbToYmd(r.date));
      await notifyUsers([r.employee.userId], {
        title: `Your daily report for ${day} was reviewed`,
        body: comment ? `${actor.name}: ${comment}` : `${actor.name} has read your report.`,
        link: `/daily-reports?view=mine&date=${dbToYmd(r.date)}`,
      }).catch((e) => console.error("notify failed", e));
    }

    revalidate();
    return { ok: true, message: "Marked as reviewed" };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("reviewDailyReport failed", err);
    return fail("Could not save the review. Try again.");
  }
}

// ---- Reviewer: reopen, edit for the employee, delete --------------------------

/** A report the reviewer may manage: in reach, and not their own (Super Admins excepted). */
async function managedReport(id: number) {
  const actor = await actionUser("dailyreports.review");
  const r = await prisma.dailyReport.findUnique({ where: { id }, include: { employee: { select: { userId: true, fullName: true } } } });
  if (!r || !(await canReachEmployee(actor, r.employeeId))) throw new Forbidden("That report isn't in your reach.");
  if (r.employee.userId === actor.id && !actor.isSuperAdmin) throw new Forbidden("This is your own report. Someone else has to change it.");
  return { actor, r };
}

/** The stored content of a report, for the audit log. */
const contentOf = (r: { date: Date; tasks: Prisma.JsonValue; summary: string; tomorrowPlan: string; blockers: string; answers: Prisma.JsonValue; reviewedAt: Date | null; reviewComment: string | null }) => ({
  date: dbToYmd(r.date),
  tasks: r.tasks,
  summary: r.summary,
  tomorrowPlan: r.tomorrowPlan,
  blockers: r.blockers,
  answers: r.answers,
  reviewed: !!r.reviewedAt,
  reviewComment: r.reviewComment,
});

/** Takes the review off a report, so it waits for review again and the employee can change it (within the usual days). */
export async function reopenDailyReport(input: unknown): Promise<SimpleResult> {
  try {
    const parsed = reportActionSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const { actor, r } = await managedReport(parsed.data.id);
    if (!r.reviewedAt) return fail("This report isn't reviewed yet.");
    await prisma.$transaction(async (tx) => {
      await tx.dailyReport.update({ where: { id: r.id }, data: { reviewedById: null, reviewedAt: null, reviewComment: null } });
      await writeAudit(
        { actorId: actor.id, action: "REOPEN", entity: "DailyReport", entityId: r.id, before: { employee: r.employee.fullName, date: dbToYmd(r.date), reviewedById: r.reviewedById, reviewedAt: r.reviewedAt, reviewComment: r.reviewComment }, after: { reviewed: false }, reason: parsed.data.reason || null },
        tx,
      );
    });
    if (r.employee.userId && r.employee.userId !== actor.id) {
      const day = dbToYmd(r.date);
      const editable = !checkReportDate(day, istDate());
      await notifyUsers([r.employee.userId], {
        title: `Your daily report for ${formatDate(day)} was reopened`,
        body: editable ? `${actor.name} reopened it. You can change it and send it again.` : `${actor.name} reopened it for another look.`,
        link: `/daily-reports?view=mine&date=${day}`,
      }).catch((e) => console.error("notify failed", e));
    }
    revalidate();
    return { ok: true, message: "Report reopened. It's waiting for review again." };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("reopenDailyReport failed", err);
    return fail("Could not reopen the report. Try again.");
  }
}

/** A reviewer changes someone's report for them (any day, reviewed or not). The review stays as it is. */
export async function editDailyReportFor(input: unknown): Promise<SimpleResult> {
  try {
    const parsed = adminReportSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    const { actor, r } = await managedReport(v.id);
    // Answers keep the labels and types they were sent with; only their values change.
    const given = new Map(v.answers.map((a) => [a.id, a.value]));
    const answers = parseAnswers(r.answers).map((a) => {
      if (!given.has(a.id)) return a;
      const raw = given.get(a.id) ?? null;
      const value =
        raw === null || raw === ""
          ? null
          : a.type === "number"
            ? Number.isFinite(Number(raw))
              ? Number(raw)
              : null
            : a.type === "yesno"
              ? raw === true || raw === "true"
              : String(raw);
      return { ...a, value };
    });
    const data = {
      tasks: v.tasks as unknown as Prisma.InputJsonValue,
      summary: v.summary,
      tomorrowPlan: v.tomorrowPlan,
      blockers: v.blockers,
      answers: answers.length ? (answers as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    };
    await prisma.$transaction(async (tx) => {
      await tx.dailyReport.update({ where: { id: r.id }, data });
      await writeAudit(
        {
          actorId: actor.id,
          action: "UPDATE",
          entity: "DailyReport",
          entityId: r.id,
          before: { employee: r.employee.fullName, ...contentOf(r) },
          after: { date: dbToYmd(r.date), tasks: v.tasks, summary: v.summary, tomorrowPlan: v.tomorrowPlan, blockers: v.blockers, answers, onBehalfOf: r.employee.fullName },
          reason: v.reason || null,
        },
        tx,
      );
    });
    revalidate();
    return { ok: true, message: `${r.employee.fullName}'s report saved` };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("editDailyReportFor failed", err);
    return fail("Could not save the report. Try again.");
  }
}

/** Deletes a report for good (its content is kept in the audit log). */
export async function deleteDailyReport(input: unknown): Promise<SimpleResult> {
  try {
    const parsed = reportActionSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message);
    const { actor, r } = await managedReport(parsed.data.id);
    await prisma.$transaction(async (tx) => {
      await tx.dailyReport.delete({ where: { id: r.id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "DailyReport", entityId: r.id, before: { employee: r.employee.fullName, ...contentOf(r) }, reason: parsed.data.reason || null }, tx);
    });
    revalidate();
    return { ok: true, message: `${r.employee.fullName}'s report for ${formatDate(dbToYmd(r.date))} deleted` };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") return fail("This report was already deleted. Refresh the page.");
    console.error("deleteDailyReport failed", err);
    return fail("Could not delete the report. Try again.");
  }
}

/** In-app + email reminder to everyone in reach who was expected on `date` and hasn't reported. */
export async function remindMissing(date: string): Promise<SimpleResult & { sent?: number }> {
  try {
    const actor = await actionUser("dailyreports.review");
    const today = istDate();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || date < addDays(today, -MAX_BACK_DAYS)) {
      return fail(`Reminders can only go out for the last ${MAX_BACK_DAYS} days.`);
    }
    const day = await teamDay(date, await scopeEmployeeIds(actor));
    const ids = day.missing.filter((m) => m.hasLogin).map((m) => m.id);
    if (!ids.length) return fail("Nobody to remind: everyone missing has no sign-in.");
    const users = await prisma.employee.findMany({ where: { id: { in: ids }, userId: { not: null } }, select: { userId: true } });
    const userIds = users.map((u) => u.userId!).filter((id) => id !== actor.id);
    if (!userIds.length) return fail("Nobody else to remind.");

    await notifyUsers(userIds, {
      title: date === today ? "Reminder: send today's report" : `Reminder: your daily report for ${formatDate(date)}`,
      body: "Note what you worked on, tomorrow's plan and anything blocking you. It takes a minute.",
      link: date === today ? "/daily-reports?view=mine" : `/daily-reports?view=mine&date=${date}`,
      popup: true,
    });
    await writeAudit({ actorId: actor.id, action: "REMIND", entity: "DailyReport", entityId: null, after: { date, employees: ids.length } });
    return { ok: true, message: `Reminder sent to ${userIds.length} ${userIds.length === 1 ? "person" : "people"}`, sent: userIds.length };
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    console.error("remindMissing failed", err);
    return fail("Could not send the reminders. Try again.");
  }
}
