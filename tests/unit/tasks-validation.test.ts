import { describe, expect, it } from "vitest";
import {
  checkFieldValues,
  commentSchema,
  fieldSchema,
  fieldsForType,
  fieldValueText,
  parseValues,
  recurrenceSchema,
  taskSchema,
  type TaskFieldDef,
} from "@/lib/validations/tasks";

const fields: TaskFieldDef[] = [
  { id: 1, label: "Client", kind: "TEXT", options: [], required: true, typeId: null },
  { id: 2, label: "Hours", kind: "NUMBER", options: [], required: false, typeId: 7 },
  { id: 3, label: "Visit on", kind: "DATE", options: [], required: false, typeId: 7 },
  { id: 4, label: "Channel", kind: "SELECT", options: ["Website", "App"], required: false, typeId: 7 },
  { id: 5, label: "Invoice sent", kind: "CHECKBOX", options: [], required: false, typeId: 7 },
  { id: 6, label: "Old", kind: "TEXT", options: [], required: true, typeId: null, isActive: false },
];

describe("custom fields", () => {
  it("shows fields for every task first, then the type's own; turned-off ones never", () => {
    expect(fieldsForType(fields, null).map((f) => f.id)).toEqual([1]);
    expect(fieldsForType(fields, 7).map((f) => f.id)).toEqual([1, 2, 3, 4, 5]);
    expect(fieldsForType(fields, 8).map((f) => f.id)).toEqual([1]);
  });

  it("requires required fields", () => {
    expect(checkFieldValues(fieldsForType(fields, 7), {})).toMatchObject({ ok: false, fieldId: 1 });
    expect(checkFieldValues(fieldsForType(fields, 7), { 1: "   " })).toMatchObject({ ok: false, fieldId: 1 });
  });

  it("types each answer by kind, drops empties and unknown ids", () => {
    const r = checkFieldValues(fieldsForType(fields, 7), { 1: " Acme ", 2: "3.5", 3: "2026-12-05", 4: "App", 5: true, 99: "x", 6: "hidden" });
    expect(r).toEqual({ ok: true, values: { 1: "Acme", 2: 3.5, 3: "2026-12-05", 4: "App", 5: true } });
    const empty = checkFieldValues(fieldsForType(fields, 7), { 1: "Acme", 2: "", 4: "", 5: false });
    expect(empty).toEqual({ ok: true, values: { 1: "Acme" } });
  });

  it("refuses wrong values", () => {
    const shown = fieldsForType(fields, 7);
    expect(checkFieldValues(shown, { 1: "Acme", 2: "three" })).toMatchObject({ ok: false, fieldId: 2 });
    expect(checkFieldValues(shown, { 1: "Acme", 3: "2026-02-30" })).toMatchObject({ ok: false, fieldId: 3 });
    expect(checkFieldValues(shown, { 1: "Acme", 3: "05-12-2026" })).toMatchObject({ ok: false, fieldId: 3 });
    expect(checkFieldValues(shown, { 1: "Acme", 4: "Phone" })).toMatchObject({ ok: false, fieldId: 4 });
    expect(checkFieldValues(shown, { 1: "Acme", 5: "yes" })).toMatchObject({ ok: false, fieldId: 5 });
    expect(checkFieldValues(shown, { 1: "x".repeat(501) })).toMatchObject({ ok: false, fieldId: 1 });
    expect(checkFieldValues(shown, { 1: 42 })).toMatchObject({ ok: false, fieldId: 1 });
  });

  it("a required tick box must be ticked", () => {
    const box: TaskFieldDef[] = [{ id: 9, label: "Checked the stock", kind: "CHECKBOX", options: [], required: true, typeId: null }];
    expect(checkFieldValues(box, { 9: false })).toMatchObject({ ok: false, fieldId: 9 });
    expect(checkFieldValues(box, { 9: true })).toEqual({ ok: true, values: { 9: true } });
  });

  it("reads stored answers defensively and shows them as text", () => {
    expect(parseValues({ 1: "a", 2: 3, 3: true, 4: { x: 1 }, 5: null })).toEqual({ 1: "a", 2: 3, 3: true });
    expect(parseValues(["a"])).toEqual({});
    expect(fieldValueText("DATE", "2026-12-05")).toBe("05 Dec 2026");
    expect(fieldValueText("CHECKBOX", true)).toBe("Yes");
    expect(fieldValueText("NUMBER", 125000)).toBe("1,25,000");
  });

  it("a dropdown field needs two different choices", () => {
    expect(fieldSchema.safeParse({ label: "Channel", kind: "SELECT", options: ["App", "App"], required: false, typeId: null, isActive: true }).success).toBe(false);
    const ok = fieldSchema.safeParse({ label: "Channel", kind: "SELECT", options: ["App", "Web", "App"], required: false, typeId: "", isActive: true });
    expect(ok.success && ok.data).toMatchObject({ options: ["App", "Web"], typeId: null });
    const text = fieldSchema.safeParse({ label: "Notes", kind: "TEXT", options: ["x"], required: false, typeId: 3, isActive: true });
    expect(text.success && text.data.options).toEqual([]);
  });
});

describe("task form", () => {
  const base = { title: "Send the stock report", assigneeId: 3 };
  it("needs a 3–200 character title and someone to do it", () => {
    expect(taskSchema.safeParse({ ...base, title: "ab" }).success).toBe(false);
    expect(taskSchema.safeParse({ ...base, title: "x".repeat(201) }).success).toBe(false);
    expect(taskSchema.safeParse({ title: "Send it" }).success).toBe(false);
    const r = taskSchema.safeParse({ ...base, description: "", typeId: "", priorityId: null, dueDate: "" });
    expect(r.success && r.data).toMatchObject({ description: null, typeId: null, priorityId: null, dueDate: null, values: {} });
  });

  it("caps the description at 5,000 characters and checks the due date", () => {
    expect(taskSchema.safeParse({ ...base, description: "x".repeat(5001) }).success).toBe(false);
    expect(taskSchema.safeParse({ ...base, dueDate: "2026-13-01" }).success).toBe(false);
    expect(taskSchema.safeParse({ ...base, dueDate: "2026-12-31" }).success).toBe(true);
  });

  it("comments are 1–2,000 characters", () => {
    expect(commentSchema.safeParse("   ").success).toBe(false);
    expect(commentSchema.safeParse("Done, sent to accounts").success).toBe(true);
    expect(commentSchema.safeParse("x".repeat(2001)).success).toBe(false);
  });
});

describe("recurring form", () => {
  const base = { title: "Weekly stock check", assigneeId: 3, dueInDays: "", startOn: "2026-12-07" };
  it("weekly needs a weekday, monthly a day of the month", () => {
    expect(recurrenceSchema.safeParse({ ...base, frequency: "WEEKLY" }).success).toBe(false);
    expect(recurrenceSchema.safeParse({ ...base, frequency: "MONTHLY" }).success).toBe(false);
    const w = recurrenceSchema.safeParse({ ...base, frequency: "WEEKLY", weekday: 0, dayOfMonth: 5 });
    expect(w.success && w.data).toMatchObject({ weekday: 0, dayOfMonth: null, dueInDays: null });
    const m = recurrenceSchema.safeParse({ ...base, frequency: "MONTHLY", dayOfMonth: 31, weekday: 2, dueInDays: 2 });
    expect(m.success && m.data).toMatchObject({ weekday: null, dayOfMonth: 31, dueInDays: 2 });
  });
  it("checks the start date and how often", () => {
    expect(recurrenceSchema.safeParse({ ...base, frequency: "HOURLY" }).success).toBe(false);
    expect(recurrenceSchema.safeParse({ ...base, frequency: "DAILY", startOn: "tomorrow" }).success).toBe(false);
    expect(recurrenceSchema.safeParse({ ...base, frequency: "DAILY", dayOfMonth: 40 }).success).toBe(false);
  });
});
