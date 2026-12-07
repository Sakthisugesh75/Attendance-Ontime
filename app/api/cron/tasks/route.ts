import { NextResponse, type NextRequest } from "next/server";
import { verifyCron } from "@/lib/cron";
import { ensureTaskDefaults } from "@/lib/tasks/queries";
import { giveRecurringTasks } from "@/lib/tasks/recurring";
import { istDate } from "@/lib/time";

/**
 * Recurring tasks (schedule early morning IST, e.g. 6:00 AM): gives every recurring task due
 * today, tells the assignee, and moves each one on to its next day. Safe to run more than once
 * a day: a recurrence is only given once per day.
 */
export async function GET(req: NextRequest) {
  const denied = verifyCron(req);
  if (denied) return denied;

  await ensureTaskDefaults();
  const result = await giveRecurringTasks(istDate());
  return NextResponse.json(result);
}

export const POST = GET;
