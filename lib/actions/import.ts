"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { commitImport, createPreview, ImportError, undoImport } from "@/lib/import/service";
import { actionUser, Forbidden, hasPermission, scopeEmployeeIds } from "@/lib/session";
import { commitImportSchema, type CommitImportInput } from "@/lib/validations/import";

export type ImportActionResult = { ok: true; id: number; message: string } | { ok: false; error: string };

const fail = (error: string): ImportActionResult => ({ ok: false, error });

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Says what was saved and, when something was left out, why (e.g. the same file imported twice). */
function importMessage(c: { created: number; updated: number; keptExisting: number; outsideEmployment: number }, newPeople: number): string {
  const days = c.created + c.updated;
  const parts = [`Imported ${plural(days, "day")}${newPeople ? ` and added ${plural(newPeople, "employee")}` : ""}.`];
  if (c.keptExisting) parts.push(`${plural(c.keptExisting, "day was", "days were")} already in the register and kept as they were${days ? "" : " (this file may have been imported before)"}.`);
  if (c.outsideEmployment) parts.push(`${plural(c.outsideEmployment, "day falls", "days fall")} before joining or after leaving, so ${c.outsideEmployment === 1 ? "it was" : "they were"} skipped.`);
  return parts.join(" ");
}

/**
 * An Excel import works on the whole company: it matches anyone, adds employees, holidays and off
 * days. So it needs import.run with a reach of everyone; team or branch-limited people can't use it.
 */
async function importer() {
  const user = await actionUser("import.run");
  if ((await scopeEmployeeIds(user)) !== null) throw new Forbidden("Excel import changes attendance for the whole company, so it needs access to everyone. Ask HR or a Super Admin to run it.");
  return user;
}

function handle(err: unknown, what: string): ImportActionResult {
  if (err instanceof Forbidden || err instanceof ImportError) return fail(err.message);
  console.error(`${what} failed`, err);
  return fail(`Could not ${what}. Nothing was changed. Try again.`);
}

export async function uploadWorkbook(form: FormData): Promise<ImportActionResult> {
  try {
    const user = await importer();
    const file = form.get("file");
    if (!(file instanceof File)) return fail("Choose an Excel file.");
    const id = await createPreview(file, user.id);
    revalidatePath("/import");
    return { ok: true, id, message: "File read. Review it before importing." };
  } catch (err) {
    return handle(err, "read the file");
  }
}

export async function confirmImport(id: number, input: CommitImportInput): Promise<ImportActionResult> {
  try {
    const user = await importer();
    z.number().int().positive().parse(id);
    const parsed = commitImportSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the choices");
    // Your own attendance goes through a request like everyone else's (Super Admins excepted).
    if (!user.isSuperAdmin && user.employeeId && parsed.data.people.some((p) => p.action === "match" && p.employeeId === user.employeeId)) {
      return fail("This file has rows for you. You can't import your own attendance: set your row to Skip, or ask someone else to import it.");
    }
    if (parsed.data.holidays.length && !hasPermission(user, "holidays.manage")) return fail("Adding holidays needs the Holidays permission. Untick the new holidays, or ask HR to add them.");
    const res = await commitImport(id, parsed.data, user.id);
    revalidatePath("/", "layout");
    return { ok: true, id, message: importMessage(res.counts, res.createdEmployeeIds.length) };
  } catch (err) {
    return handle(err, "import the file");
  }
}

export async function revertImport(id: number): Promise<ImportActionResult> {
  try {
    const user = await importer();
    z.number().int().positive().parse(id);
    const res = await undoImport(id, user.id);
    revalidatePath("/", "layout");
    return {
      ok: true,
      id,
      message: res.keptEmployees
        ? `Import undone. ${res.keptEmployees} added employee(s) were kept because they now have other data.`
        : "Import undone. Everything it added was removed.",
    };
  } catch (err) {
    return handle(err, "undo the import");
  }
}
