import { z } from "zod";

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");
const hhmm = z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm"), z.literal("")]);
const reason = z.string().trim().min(3, "Give a reason (at least 3 characters)").max(500);

/** Statuses HR can set a day to (the rest are computed or about employment dates). */
export const OVERRIDE_STATUSES = ["PRESENT", "LATE", "HALF_DAY", "ABSENT", "LEAVE", "WFH", "ON_DUTY", "PERMISSION", "HOLIDAY", "WEEKLY_OFF"] as const;
export type OverrideStatus = (typeof OVERRIDE_STATUSES)[number];

/** Edit one employee-day from the muster (shared by the sheet form and the server action). */
export const musterEditSchema = z
  .object({
    employeeId: z.number().int().positive(),
    date: ymd,
    punchIn: hhmm,
    punchOut: hhmm,
    status: z.union([z.literal("AUTO"), z.enum(OVERRIDE_STATUSES)]),
    /** With status LEAVE: the leave type it comes out of (the day is recorded as an approved leave) */
    leaveTypeId: z.number().int().positive().nullable().optional(),
    leaveHalf: z.enum(["NONE", "FIRST", "SECOND"]).optional(),
    remarks: z.string().trim().max(500),
    /** Branch office each punch counts at (null = none; left out = keep what is stored) */
    punchInBranchId: z.number().int().positive().nullable().optional(),
    punchOutBranchId: z.number().int().positive().nullable().optional(),
    /** Wipe the stored punch locations / selfies (e.g. captured by mistake) */
    clearLocation: z.boolean().optional(),
    clearSelfies: z.boolean().optional(),
    reason,
  })
  .superRefine((v, ctx) => {
    if (v.status === "LEAVE" && !v.leaveTypeId) ctx.addIssue({ code: "custom", path: ["leaveTypeId"], message: "Pick the leave type it comes out of" });
    if (v.punchOut && !v.punchIn) ctx.addIssue({ code: "custom", path: ["punchIn"], message: "Add the punch-in time too" });
    if (v.punchIn && v.punchOut && v.punchOut <= v.punchIn) ctx.addIssue({ code: "custom", path: ["punchOut"], message: "Punch-out must be after punch-in" });
  });
export type MusterEditInput = z.input<typeof musterEditSchema>;

/** Delete one employee-day's record: the day is worked out again as if nobody had punched. */
export const musterDeleteSchema = z.object({
  employeeId: z.number().int().positive(),
  date: ymd,
  reason: z.string().trim().max(500).optional(),
});
export type MusterDeleteInput = z.input<typeof musterDeleteSchema>;

export const BULK_ACTIONS =["PRESENT_SHIFT", ...OVERRIDE_STATUSES] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

/** Mark many employees for one date. */
export const bulkMarkSchema = z
  .object({
    date: ymd,
    scope: z.enum(["ALL", "SELECTED"]),
    employeeIds: z.array(z.number().int().positive()).max(1000),
    action: z.enum(BULK_ACTIONS),
    /** With action LEAVE: the leave type each person's day comes out of */
    leaveTypeId: z.number().int().positive().nullable().optional(),
    reason,
  })
  .superRefine((v, ctx) => {
    if (v.action === "LEAVE" && !v.leaveTypeId) ctx.addIssue({ code: "custom", path: ["leaveTypeId"], message: "Pick the leave type it comes out of" });
    if (v.scope === "SELECTED" && v.employeeIds.length === 0) ctx.addIssue({ code: "custom", path: ["employeeIds"], message: "Pick at least one employee" });
  });
export type BulkMarkInput = z.input<typeof bulkMarkSchema>;

/** Muster page URL params */
export const musterParams = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().catch(undefined),
  dept: z.coerce.number<number>().int().positive().optional().catch(undefined),
  branch: z.coerce.number<number>().int().positive().optional().catch(undefined),
  q: z.string().trim().max(100).catch(""),
});
