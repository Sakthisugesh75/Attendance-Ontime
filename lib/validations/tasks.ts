import { z } from "zod";

/**
 * Tasks: shared by the forms (client) and the actions (server).
 * Admins set up stages (To do → Done), task types with their own extra fields, and priorities
 * that set a default due date. See prisma/schema.prisma (Task*) for the stored shape.
 */

// ---- Priority tones (status palette, DESIGN.md §2.4) ---------------------------------

export const TASK_TONES = ["absent", "late", "halfday", "leave", "holiday", "weeklyoff", "pending", "present"] as const;
export type TaskTone = (typeof TASK_TONES)[number];

/** Full class names so Tailwind keeps them. Pending is the dashed one. */
export const TONE_CHIP: Record<TaskTone, string> = {
  absent: "bg-st-absent-tint text-st-absent-fg",
  late: "bg-st-late-tint text-st-late-fg",
  halfday: "bg-st-halfday-tint text-st-halfday-fg",
  leave: "bg-st-leave-tint text-st-leave-fg",
  holiday: "bg-st-holiday-tint text-st-holiday-fg",
  weeklyoff: "bg-st-weeklyoff-tint text-st-weeklyoff-fg",
  pending: "bg-st-pending-tint text-st-pending-fg outline outline-1 -outline-offset-1 outline-dashed outline-st-pending",
  present: "bg-st-present-tint text-st-present-fg",
};
export const TONE_LABEL: Record<TaskTone, string> = {
  absent: "Red",
  late: "Amber",
  halfday: "Orange",
  leave: "Teal",
  holiday: "Blue",
  weeklyoff: "Grey",
  pending: "Purple (dashed)",
  present: "Green",
};
export const toneOf = (tone: string): TaskTone => ((TASK_TONES as readonly string[]).includes(tone) ? (tone as TaskTone) : "weeklyoff");

// ---- Custom fields -------------------------------------------------------------------

export const FIELD_KINDS = ["TEXT", "NUMBER", "DATE", "SELECT", "CHECKBOX"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
export const FIELD_KIND_LABEL: Record<FieldKind, string> = { TEXT: "Text", NUMBER: "Number", DATE: "Date", SELECT: "Dropdown", CHECKBOX: "Tick box" };

export interface TaskFieldDef {
  id: number;
  label: string;
  kind: FieldKind;
  options: string[];
  required: boolean;
  typeId: number | null;
  isActive?: boolean;
}

export type FieldValue = string | number | boolean;
export type FieldValues = Record<string, FieldValue>;

/** The active fields a task of this type shows: fields for every task first, then the type's own. */
export function fieldsForType<F extends TaskFieldDef>(fields: F[], typeId: number | null): F[] {
  const on = fields.filter((f) => f.isActive !== false);
  return [...on.filter((f) => f.typeId === null), ...(typeId ? on.filter((f) => f.typeId === typeId) : [])];
}

/** Reads a stored options column defensively. */
export function parseOptions(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((o): o is string => typeof o === "string") : [];
}

/** Reads a stored values column defensively (only strings, numbers, booleans). */
export function parseValues(raw: unknown): FieldValues {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: FieldValues = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = v;
  }
  return out;
}

export const isYmd = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

const TEXT_MAX = 500;

/**
 * Checks custom field answers against the fields shown for the task. Empty answers are left
 * out (an unticked box counts as empty); required ones must be there; unknown ids are dropped.
 */
export function checkFieldValues(fields: TaskFieldDef[], raw: Record<string, unknown> | null | undefined): { ok: true; values: FieldValues } | { ok: false; fieldId: number; error: string } {
  const values: FieldValues = {};
  const input = raw ?? {};
  for (const f of fields) {
    const v = input[String(f.id)];
    const empty = v === undefined || v === null || v === false || (typeof v === "string" && v.trim() === "");
    if (empty) {
      if (f.required) return { ok: false, fieldId: f.id, error: f.kind === "CHECKBOX" ? `Tick "${f.label}"` : `Fill in ${f.label}` };
      continue;
    }
    const bad = (error: string) => ({ ok: false as const, fieldId: f.id, error });
    switch (f.kind) {
      case "TEXT": {
        if (typeof v !== "string") return bad(`${f.label} should be text`);
        const t = v.trim();
        if (t.length > TEXT_MAX) return bad(`Keep ${f.label} under ${TEXT_MAX} characters`);
        values[f.id] = t;
        break;
      }
      case "NUMBER": {
        const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : NaN;
        if (!Number.isFinite(n) || Math.abs(n) > 1e12) return bad(`${f.label} should be a number`);
        values[f.id] = n;
        break;
      }
      case "DATE": {
        if (typeof v !== "string" || !isYmd(v)) return bad(`Pick a date for ${f.label}`);
        values[f.id] = v;
        break;
      }
      case "SELECT": {
        if (typeof v !== "string" || !f.options.includes(v)) return bad(`Pick one of the choices for ${f.label}`);
        values[f.id] = v;
        break;
      }
      case "CHECKBOX": {
        if (v !== true) return bad(`${f.label} should be ticked or not`);
        values[f.id] = true;
        break;
      }
    }
  }
  return { ok: true, values };
}

/** One answer as text: "Yes", "27 Nov 2026", "1,200". */
export function fieldValueText(kind: FieldKind, value: FieldValue | undefined): string {
  if (value === undefined || value === "") return "";
  if (kind === "CHECKBOX") return value === true ? "Yes" : "";
  if (kind === "NUMBER" && typeof value === "number") return value.toLocaleString("en-IN");
  if (kind === "DATE" && typeof value === "string" && isYmd(value)) {
    const [y, m, d] = value.split("-");
    return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1]} ${y}`;
  }
  return String(value);
}

// ---- Task forms ------------------------------------------------------------------------

/** "", undefined and null all mean "none". */
const blankToNull = (v: unknown) => (v === "" || v === undefined ? null : v);
const optionalId = (msg: string) => z.preprocess(blankToNull, z.coerce.number({ invalid_type_error: msg }).int(msg).positive(msg).nullable()) as z.ZodType<number | null, z.ZodTypeDef, number | string | null | undefined>;
const optionalYmd = z.preprocess(blankToNull, z.string({ invalid_type_error: "Pick a valid date" }).refine(isYmd, "Pick a valid date").nullable()) as z.ZodType<string | null, z.ZodTypeDef, string | null | undefined>;
/** Days after the task is given (0–365), or none. */
const optionalDays = z.preprocess(
  blankToNull,
  z.coerce.number({ invalid_type_error: "Enter a number of days" }).int("Use whole days").min(0, "Use 0 or more days").max(365, "Use at most 365 days").nullable(),
) as z.ZodType<number | null, z.ZodTypeDef, number | string | null | undefined>;
const title = z
  .string({ required_error: "Give the task a title" })
  .trim()
  .min(3, "Give the task a title of at least 3 characters")
  .max(200, "Keep the title under 200 characters");
const description = z
  .string()
  .trim()
  .max(5000, "Keep the description under 5,000 characters")
  .nullish()
  .transform((v) => v || null);
const values = z.record(z.unknown()).nullish().transform((v) => v ?? {});

export const taskSchema = z.object({
  title,
  description,
  typeId: optionalId("Pick a task type"),
  priorityId: optionalId("Pick a priority"),
  stageId: optionalId("Pick a stage"),
  assigneeId: z.coerce.number({ required_error: "Pick who does it", invalid_type_error: "Pick who does it" }).int().positive("Pick who does it"),
  dueDate: optionalYmd,
  values,
});
export type TaskInput = z.input<typeof taskSchema>;

export const commentSchema = z
  .string({ required_error: "Write a comment" })
  .trim()
  .min(1, "Write a comment")
  .max(2000, "Keep the comment under 2,000 characters");

// ---- Setup forms (tasks.manage) ------------------------------------------------------

export const stageSchema = z.object({
  name: z.string({ required_error: "Enter a name" }).trim().min(2, "Enter a name").max(40, "Keep the name under 40 characters"),
  isDone: z.boolean(),
  isActive: z.boolean(),
});
export type StageInput = z.input<typeof stageSchema>;

export const typeSchema = z.object({
  name: z.string({ required_error: "Enter a name" }).trim().min(2, "Enter a name").max(60, "Keep the name under 60 characters"),
  isActive: z.boolean(),
});
export type TypeInput = z.input<typeof typeSchema>;

export const prioritySchema = z.object({
  name: z.string({ required_error: "Enter a name" }).trim().min(2, "Enter a name").max(30, "Keep the name under 30 characters"),
  dueInDays: optionalDays,
  tone: z.enum(TASK_TONES, { required_error: "Pick a colour", invalid_type_error: "Pick a colour" }),
  isActive: z.boolean(),
});
export type PriorityInput = z.input<typeof prioritySchema>;

export const fieldSchema = z
  .object({
    label: z.string({ required_error: "Enter a label" }).trim().min(2, "Enter a label").max(60, "Keep the label under 60 characters"),
    kind: z.enum(FIELD_KINDS, { required_error: "Pick a kind", invalid_type_error: "Pick a kind" }),
    options: z.array(z.string().trim().min(1).max(60, "Keep each choice under 60 characters")).max(30, "Use at most 30 choices").default([]),
    required: z.boolean(),
    typeId: optionalId("Pick a task type"),
    isActive: z.boolean(),
  })
  .transform((v) => ({ ...v, options: v.kind === "SELECT" ? [...new Set(v.options)] : [] }))
  .refine((v) => v.kind !== "SELECT" || v.options.length >= 2, { message: "A dropdown needs at least 2 different choices", path: ["options"] });
export type FieldInput = z.input<typeof fieldSchema>;

export const SETUP_KINDS = ["stage", "type", "priority", "field"] as const;
export type SetupKind = (typeof SETUP_KINDS)[number];

// ---- Recurring tasks -----------------------------------------------------------------

export const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY"] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const recurrenceSchema = z
  .object({
    title,
    description,
    typeId: optionalId("Pick a task type"),
    priorityId: optionalId("Pick a priority"),
    assigneeId: z.coerce.number({ required_error: "Pick who does it", invalid_type_error: "Pick who does it" }).int().positive("Pick who does it"),
    frequency: z.enum(FREQUENCIES, { required_error: "Pick how often", invalid_type_error: "Pick how often" }),
    weekday: z.coerce.number().int().min(0).max(6).nullish(),
    dayOfMonth: z.coerce.number().int().min(1).max(31).nullish(),
    dueInDays: optionalDays,
    startOn: z.string({ required_error: "Pick a start date" }).refine(isYmd, "Pick a start date"),
    values,
  })
  .superRefine((v, ctx) => {
    if (v.frequency === "WEEKLY" && (v.weekday === null || v.weekday === undefined)) ctx.addIssue({ code: "custom", message: "Pick a day of the week", path: ["weekday"] });
    if (v.frequency === "MONTHLY" && !v.dayOfMonth) ctx.addIssue({ code: "custom", message: "Pick a day of the month", path: ["dayOfMonth"] });
  })
  .transform((v) => ({
    ...v,
    weekday: v.frequency === "WEEKLY" ? (v.weekday ?? 1) : null,
    dayOfMonth: v.frequency === "MONTHLY" ? (v.dayOfMonth ?? 1) : null,
  }));
export type RecurrenceInput = z.input<typeof recurrenceSchema>;

// ---- List params ---------------------------------------------------------------------

export const TASK_VIEWS = ["mine", "given", "team", "recurring", "setup"] as const;
export type TaskView = (typeof TASK_VIEWS)[number];

const idParam = z.coerce.number().int().positive().optional().catch(undefined);

export const taskListParams = z.object({
  view: z.enum(TASK_VIEWS).catch("mine"),
  /** undefined = open tasks plus those finished in the last 14 days; "all"; or a stage id */
  stage: z.union([z.literal("all"), z.coerce.number().int().positive()]).optional().catch(undefined),
  priority: idParam,
  type: idParam,
  due: z.enum(["overdue", "today", "week"]).optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
  layout: z.enum(["list", "board"]).catch("list"),
});
export type TaskListParams = z.infer<typeof taskListParams>;
