"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { monthView } from "@/lib/attendance/service";
import { prisma } from "@/lib/prisma";
import { actionUser } from "@/lib/session";
import { addDays, dbToYmd, formatTime, istDate, istMinutes, ymdToDb } from "@/lib/time";
import { MAX_BACK_DAYS } from "@/lib/validations/daily-reports";

export interface PopupNotice {
  id: number;
  title: string;
  body: string;
  link: string | null;
  /** "06:42 PM" */
  when: string;
}

/**
 * Built-in nudges, worked out from attendance (no notification row; snoozes live in the browser):
 * - not-in: 30+ minutes into today's shift, no punch, and nothing explains it (leave, WFH, holiday…)
 * - late: punched in late today
 * - still-in: still punched in 30+ minutes after the shift ended
 * - missed-out: an earlier day this week has a punch-in, no punch-out and no punch-fix request
 * - report: today's report is due (punched out, or the shift is over)
 * - missed-report: an earlier working day this week has no report (`count` = how many)
 */
export type Nudge =
  | { kind: "not-in"; date: string; minutesIn: number }
  | { kind: "late"; date: string; minutes: number; at: string }
  | { kind: "still-in"; date: string; minutesOver: number }
  | { kind: "missed-out"; date: string }
  | { kind: "report"; date: string; punchedOut: boolean }
  | { kind: "missed-report"; date: string; count: number };

export interface PendingPopups {
  notices: PopupNotice[];
  /** Most important first */
  nudges: Nudge[];
}

const STILL_IN_GRACE_MIN = 30;
const NOT_IN_AFTER_MIN = 30;

/** A day someone should write a report for: they punched in, or worked it from home / on duty. */
const reportDay = (d: { record: { punchInAt: Date | null } | null; status: string | null }) => !!d.record?.punchInAt || d.status === "WFH" || d.status === "ON_DUTY";

/** What should pop up for the signed-in user right now. Polled by the reminder pop-up. */
export async function pendingPopups(): Promise<PendingPopups> {
  const user = await actionUser();
  const now = new Date();
  const rows = await prisma.notification.findMany({
    where: { userId: user.id, popup: true, readAt: null, OR: [{ popupAfter: null }, { popupAfter: { lte: now } }] },
    orderBy: { createdAt: "asc" },
    take: 5,
  });
  const notices = rows.map((n) => ({ id: n.id, title: n.title, body: n.body, link: n.link, when: formatTime(n.createdAt) }));

  // NUDGES=off switches the built-in nudges off (HR's own reminders still pop up).
  const nudgesOn = process.env.NUDGES !== "off";
  return { notices, nudges: nudgesOn && user.employeeId ? await nudgesFor(user.employeeId, user.writesReports, now) : [] };
}

async function nudgesFor(employeeId: number, writesReports: boolean, now: Date): Promise<Nudge[]> {
  const today = istDate(now);
  const from = addDays(today, -MAX_BACK_DAYS);
  const dates = Array.from({ length: MAX_BACK_DAYS + 1 }, (_, i) => addDays(from, i));
  const [days, reports, fixes, excusedToday] = await Promise.all([
    monthView(employeeId, dates),
    writesReports ? prisma.dailyReport.findMany({ where: { employeeId, date: { gte: ymdToDb(from) } }, select: { date: true } }) : [],
    prisma.attendanceRequest.findMany({
      where: { employeeId, type: "REGULARIZATION", status: { in: ["PENDING", "APPROVED"] }, toDate: { gte: ymdToDb(from) } },
      select: { fromDate: true, toDate: true },
    }),
    // A half-day leave or a permission may explain a late start today.
    prisma.attendanceRequest.count({
      where: { employeeId, type: { in: ["LEAVE", "PERMISSION"] }, status: "APPROVED", fromDate: { lte: ymdToDb(today) }, toDate: { gte: ymdToDb(today) } },
    }),
  ]);
  const reported = new Set(reports.map((r) => dbToYmd(r.date)));
  const fixAsked = (d: string) => fixes.some((f) => dbToYmd(f.fromDate) <= d && dbToYmd(f.toDate) >= d);
  const todayView = days.find((d) => d.date === today);
  const earlier = days.filter((d) => d.date < today).reverse(); // latest first
  const out: Nudge[] = [];

  // Forgot to punch out on an earlier day (and hasn't asked for a fix yet).
  const missedOut = earlier.find((d) => d.record?.punchInAt && !d.record.punchOutAt && !d.record.statusOverride && !fixAsked(d.date));
  if (missedOut) out.push({ kind: "missed-out", date: missedOut.date });

  const rec = todayView?.record;
  const nowMin = istMinutes(now, today);
  // status null = no leave / WFH / on duty / holiday / weekly off for today, and no punch yet.
  if (todayView && !rec?.punchInAt && todayView.status === null && !excusedToday && todayView.timing && !todayView.holiday && !todayView.weeklyOff) {
    const minutesIn = nowMin - todayView.timing.start;
    if (minutesIn >= NOT_IN_AFTER_MIN && nowMin < todayView.timing.end) out.push({ kind: "not-in", date: today, minutesIn });
  }
  if (rec?.punchInAt && !rec.punchOutAt && todayView?.timing && nowMin - todayView.timing.end >= STILL_IN_GRACE_MIN) {
    out.push({ kind: "still-in", date: today, minutesOver: nowMin - todayView.timing.end });
  }
  if (rec?.punchInAt && rec.lateMinutes > 0) out.push({ kind: "late", date: today, minutes: rec.lateMinutes, at: formatTime(rec.punchInAt) });

  if (writesReports) {
    const missedReports = earlier.filter((d) => reportDay(d) && !reported.has(d.date));
    if (missedReports.length) out.push({ kind: "missed-report", date: missedReports[0]!.date, count: missedReports.length });
    const shiftOver = !!todayView?.timing && nowMin >= todayView.timing.end;
    if (todayView && reportDay(todayView) && !reported.has(today) && (rec?.punchOutAt || shiftOver)) out.push({ kind: "report", date: today, punchedOut: !!rec?.punchOutAt });
  }
  return out;
}

const idSchema = z.number().int().positive();

/** Opened from the pop-up: counts as read, so it won't pop up again. */
export async function openPopup(id: number) {
  const user = await actionUser();
  await prisma.notification.updateMany({ where: { id: idSchema.parse(id), userId: user.id }, data: { readAt: new Date(), popup: false } });
  revalidatePath("/", "layout");
}

/** "Remind me later" (minutes) or "Dismiss" (no minutes): it stays unread in the bell. */
export async function dismissPopup(id: number, snoozeMinutes?: number) {
  const user = await actionUser();
  const minutes = snoozeMinutes === undefined ? null : z.number().int().min(5).max(240).parse(snoozeMinutes);
  await prisma.notification.updateMany({
    where: { id: idSchema.parse(id), userId: user.id },
    data: minutes ? { popupAfter: new Date(Date.now() + minutes * 60_000) } : { popup: false },
  });
}
