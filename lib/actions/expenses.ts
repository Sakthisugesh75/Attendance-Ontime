"use server";

import { randomBytes } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recipientsFor } from "@/lib/access/recipients";
import { writeAudit } from "@/lib/audit";
import { canDecide, canPay } from "@/lib/expenses";
import { notifyUsers } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { actionUser, Forbidden, scopeEmployeeIds, type SessionUser } from "@/lib/session";
import { addDays, formatDate, istDate, ymdToDb } from "@/lib/time";
import { ATTACHMENT_TYPES, sniffAttachment } from "@/lib/validations/requests";
import { categorySchema, claimLimit, claimSchema, decisionSchema, formatRupees, RECEIPT_MAX_BYTES, type CategoryInput } from "@/lib/validations/expenses";

export type ExpenseResult = { ok: true; message: string } | { ok: false; error: string; field?: string };

const STORAGE = path.join(process.cwd(), "storage");
const fail = (error: string, field?: string): ExpenseResult => ({ ok: false, error, field });
const done = (message: string): ExpenseResult => {
  revalidatePath("/expenses");
  return { ok: true, message };
};

async function guarded(name: string, fn: () => Promise<ExpenseResult>): Promise<ExpenseResult> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Forbidden) return fail(err.message);
    if (err instanceof z.ZodError) return fail(err.issues[0]?.message ?? "Check the details and try again.");
    console.error(`${name} failed`, err);
    return fail("Something went wrong. Try again.");
  }
}

const describe = (c: { amount: unknown; category: { name: string }; expenseDate: Date }) =>
  `${formatRupees(Number(c.amount))} · ${c.category.name} · ${formatDate(c.expenseDate.toISOString().slice(0, 10))}`;

/** Employee submits a claim (with a receipt when the category needs one). */
export async function submitClaim(form: FormData): Promise<ExpenseResult> {
  return guarded("submitClaim", async () => {
    const actor = await actionUser();
    if (!actor.employeeId) return fail("Only people with an employee record can claim expenses.");
    const parsed = claimSchema.safeParse({
      categoryId: form.get("categoryId"),
      expenseDate: form.get("expenseDate"),
      amount: form.get("amount"),
      description: form.get("description"),
    });
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    const today = istDate();
    if (v.expenseDate > today) return fail("The expense date can't be in the future.", "expenseDate");
    if (v.expenseDate < addDays(today, -365)) return fail("Claims must be made within a year of the expense.", "expenseDate");

    const [category, me] = await Promise.all([
      prisma.expenseCategory.findFirst({ where: { id: v.categoryId, isActive: true }, include: { limits: true } }),
      prisma.employee.findUniqueOrThrow({ where: { id: actor.employeeId }, include: { manager: { select: { id: true, deletedAt: true, userId: true, user: { select: { isActive: true } } } } } }),
    ]);
    if (!category) return fail("Pick a valid category.", "categoryId");
    const limit = claimLimit(
      { defaultLimit: category.defaultLimit === null ? null : Number(category.defaultLimit), limits: category.limits.map((l) => ({ designationId: l.designationId, maxAmount: Number(l.maxAmount) })) },
      me.designationId,
    );
    if (limit !== null && v.amount > limit) return fail(`${category.name} claims are limited to ${formatRupees(limit)} each.`, "amount");

    const file = form.get("receipt");
    let receipt: { bytes: Uint8Array; kind: string } | null = null;
    if (file instanceof File && file.size > 0) {
      if (file.size > RECEIPT_MAX_BYTES) return fail("The receipt must be 5 MB or smaller.", "receipt");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const kind = sniffAttachment(bytes);
      if (!kind || !ATTACHMENT_TYPES[file.type]) return fail("Attach the receipt as a PDF, JPG or PNG.", "receipt");
      receipt = { bytes, kind };
    } else if (category.receiptRequired) {
      return fail(`${category.name} claims need a receipt.`, "receipt");
    }

    let receiptPath: string | null = null;
    if (receipt) {
      receiptPath = `receipts/${actor.employeeId}-${Date.now()}-${randomBytes(4).toString("hex")}.${receipt.kind}`;
      await mkdir(path.join(STORAGE, "receipts"), { recursive: true });
      await writeFile(path.join(STORAGE, receiptPath), receipt.bytes);
    }

    // A reporting manager who still works here and can sign in approves first; otherwise HR does.
    const managerUser = me.manager && !me.manager.deletedAt && me.manager.userId && me.manager.user?.isActive ? me.manager.userId : null;
    const claim = await prisma.$transaction(async (tx) => {
      const c = await tx.expenseClaim.create({
        data: { employeeId: me.id, categoryId: category.id, expenseDate: ymdToDb(v.expenseDate), amount: v.amount, description: v.description, receiptPath, status: managerUser ? "PENDING_MANAGER" : "PENDING_HR" },
        include: { category: true },
      });
      await writeAudit({ actorId: actor.id, action: "CREATE", entity: "ExpenseClaim", entityId: c.id, after: { amount: v.amount, category: category.name, date: v.expenseDate, receipt: !!receiptPath } }, tx);
      return c;
    });

    const to = managerUser ? [managerUser] : await recipientsFor("expenses.manage", me.id);
    await notifyUsers(
      to.filter((id) => id !== actor.id),
      { title: `Expense claim from ${me.fullName}`, body: `${describe(claim)}\n${v.description}`, link: `/expenses?view=approvals&id=${claim.id}` },
    );
    return done(managerUser ? "Claim sent to your manager" : "Claim sent to HR");
  });
}

/** The employee withdraws a claim nobody has finished deciding. */
export async function cancelClaim(id: number): Promise<ExpenseResult> {
  return guarded("cancelClaim", async () => {
    const actor = await actionUser();
    z.number().int().positive().parse(id);
    const c = await prisma.expenseClaim.findUnique({ where: { id }, include: { category: { select: { name: true } }, employee: { select: { id: true, fullName: true, manager: { select: { userId: true } } } } } });
    if (!c || c.employeeId !== actor.employeeId) return fail("This claim no longer exists.");
    if (c.status !== "PENDING_MANAGER" && c.status !== "PENDING_HR") return fail("Only claims still waiting for approval can be cancelled.");
    const cancelled = await prisma.$transaction(async (tx) => {
      // Only if nobody decided it in the meantime (an approval or payment at the same moment wins).
      const r = await tx.expenseClaim.updateMany({ where: { id, status: c.status }, data: { status: "CANCELLED" } });
      if (!r.count) return false;
      await writeAudit({ actorId: actor.id, action: "CANCEL", entity: "ExpenseClaim", entityId: id, before: { status: c.status } }, tx);
      return true;
    });
    if (!cancelled) return fail("This claim was just decided, so it can't be cancelled now. Refresh to see it.");
    // Tell whoever it was waiting on, so it doesn't sit in their list as a surprise.
    const waitingOn = c.status === "PENDING_MANAGER" && c.employee.manager?.userId ? [c.employee.manager.userId] : await recipientsFor("expenses.manage", c.employee.id);
    await notifyUsers(
      waitingOn.filter((u) => u !== actor.id),
      { title: `Expense claim withdrawn: ${c.employee.fullName}`, body: `${describe(c)}
${c.employee.fullName} withdrew this claim. Nothing to decide.`, link: `/expenses?view=approvals&id=${id}` },
    ).catch((e) => console.error("notify failed", e));
    return done("Claim cancelled");
  });
}

/** Approve or reject at the current step (see canDecide). */
export async function decideClaim(id: number, input: { decision: "APPROVE" | "REJECT"; comment?: string }): Promise<ExpenseResult> {
  return guarded("decideClaim", async () => {
    const actor = await actionUser();
    z.number().int().positive().parse(id);
    const parsed = decisionSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, "comment");
    const { decision, comment } = parsed.data;
    const c = await prisma.expenseClaim.findUnique({ where: { id }, include: { category: true, employee: { select: { id: true, fullName: true, managerId: true, userId: true } } } });
    if (!c) return fail("This claim no longer exists.");
    const reach = await scopeEmployeeIds(actor);
    if (!canDecide(actor, c, reach)) return fail(c.status === "PENDING_MANAGER" || c.status === "PENDING_HR" ? "You can't decide this claim." : "This claim has already been decided.");

    const now = new Date();
    const atManagerStep = c.status === "PENDING_MANAGER";
    const isManager = c.employee.managerId === actor.employeeId;
    // expenses.manage approving at the manager step covers both steps (unless they are the manager, who only does their step).
    const bothSteps = atManagerStep && !isManager;
    const by = { id: actor.id, name: actor.name };
    const data =
      decision === "REJECT"
        ? atManagerStep
          ? { status: "REJECTED" as const, managerById: by.id, managerByName: by.name, managerAt: now, managerComment: comment }
          : { status: "REJECTED" as const, hrById: by.id, hrByName: by.name, hrAt: now, hrComment: comment }
        : atManagerStep && !bothSteps
          ? { status: "PENDING_HR" as const, managerById: by.id, managerByName: by.name, managerAt: now, managerComment: comment || null }
          : {
              status: "APPROVED" as const,
              ...(atManagerStep && { managerById: by.id, managerByName: by.name, managerAt: now, managerComment: "Approved by HR" }),
              hrById: by.id,
              hrByName: by.name,
              hrAt: now,
              hrComment: comment || null,
            };

    // Only the step we read may change (two approvers clicking at once).
    const updated = await prisma.$transaction(async (tx) => {
      const r = await tx.expenseClaim.updateMany({ where: { id, status: c.status }, data });
      if (r.count === 0) return false;
      await writeAudit({ actorId: actor.id, action: decision === "APPROVE" ? "APPROVE" : "REJECT", entity: "ExpenseClaim", entityId: id, before: { status: c.status }, after: { status: data.status }, reason: comment || null }, tx);
      return true;
    });
    if (!updated) return fail("Someone else decided this claim a moment ago. Refresh to see it.");

    const what = describe(c);
    if (c.employee.userId) {
      const title =
        data.status === "REJECTED" ? "Expense claim rejected" : data.status === "PENDING_HR" ? "Expense claim approved by your manager" : "Expense claim approved";
      await notifyUsers([c.employee.userId], {
        title,
        body: `${what}${comment ? `\n${actor.name}: ${comment}` : ""}${data.status === "PENDING_HR" ? "\nIt's now with HR." : data.status === "APPROVED" ? "\nIt will be paid soon." : ""}`,
        link: "/expenses",
      });
    }
    if (data.status === "PENDING_HR") {
      const hr = (await recipientsFor("expenses.manage", c.employee.id)).filter((u) => u !== actor.id && u !== c.employee.userId);
      await notifyUsers(hr, { title: `Expense claim to approve: ${c.employee.fullName}`, body: `${what}\nApproved by ${actor.name}.`, link: `/expenses?view=approvals&id=${id}` });
    }
    return done(decision === "REJECT" ? "Claim rejected" : data.status === "PENDING_HR" ? "Approved and sent to HR" : "Claim approved");
  });
}

/** HR / accounts marks approved claims as paid (one payment reference for the batch). */
export async function markClaimsPaid(ids: number[], paymentRef: string): Promise<ExpenseResult> {
  return guarded("markClaimsPaid", async () => {
    const actor = await actionUser("expenses.manage");
    if (!canPay(actor)) throw new Forbidden();
    const list = z.array(z.number().int().positive()).min(1, "Pick at least one claim").max(500).parse(ids);
    const ref = z.string().trim().max(100, "Keep the reference under 100 characters").parse(paymentRef);
    const reach = await scopeEmployeeIds(actor);
    const claims = await prisma.expenseClaim.findMany({
      where: { id: { in: list }, status: "APPROVED", ...(reach && { employeeId: { in: reach } }), ...(actor.employeeId && { employeeId: { not: actor.employeeId } }) },
      include: { category: true, employee: { select: { userId: true } } },
    });
    if (!claims.length) return fail("None of these claims are waiting for payment.");
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.expenseClaim.updateMany({ where: { id: { in: claims.map((c) => c.id) }, status: "APPROVED" }, data: { status: "PAID", paidById: actor.id, paidByName: actor.name, paidAt: now, paymentRef: ref || null } });
      await writeAudit({ actorId: actor.id, action: "PAY", entity: "ExpenseClaim", entityId: claims.length === 1 ? claims[0]!.id : null, after: { ids: claims.map((c) => c.id), total: claims.reduce((s, c) => s + Number(c.amount), 0), ref } }, tx);
    });
    for (const c of claims) {
      if (c.employee.userId) await notifyUsers([c.employee.userId], { title: "Expense claim paid", body: `${describe(c)}${ref ? `\nPayment reference: ${ref}` : ""}`, link: "/expenses" });
    }
    const total = claims.reduce((s, c) => s + Number(c.amount), 0);
    return done(`${claims.length} claim${claims.length === 1 ? "" : "s"} marked paid · ${formatRupees(total)}`);
  });
}

// ---- Admin: claims on someone's behalf, edit, reopen, un-pay, delete (expenses.manage) ----

const noteSchema = z.string().trim().max(500, "Keep the note under 500 characters");
const claimInclude = { category: true, employee: { select: { id: true, fullName: true, userId: true, managerId: true, manager: { select: { userId: true, deletedAt: true, user: { select: { isActive: true } } } } } } } as const;

/** expenses.manage, the person in reach, and never the admin's own claim (Super Admin excepted). */
async function adminActor() {
  const actor = await actionUser("expenses.manage");
  return { actor, reach: await scopeEmployeeIds(actor) };
}

function assertManageable(actor: SessionUser, reach: number[] | null, employeeId: number) {
  if (reach && !reach.includes(employeeId)) throw new Forbidden("That employee is outside your reach.");
  if (employeeId === actor.employeeId && !actor.isSuperAdmin) throw new Forbidden("You can't change your own claim. Ask another admin.");
}

async function manageableClaim(actor: SessionUser, reach: number[] | null, id: number) {
  z.number().int().positive().parse(id);
  const c = await prisma.expenseClaim.findUnique({ where: { id }, include: claimInclude });
  if (!c) throw new Forbidden("This claim no longer exists.");
  assertManageable(actor, reach, c.employeeId);
  return c;
}

const claimSnapshot = (c: { status: string; categoryId: number; expenseDate: Date; amount: unknown; description: string; receiptPath: string | null }) => ({
  status: c.status,
  categoryId: c.categoryId,
  expenseDate: c.expenseDate.toISOString().slice(0, 10),
  amount: Number(c.amount),
  description: c.description,
  receipt: !!c.receiptPath,
});

/** Reads category, date, amount and description. Admins aren't held to the category's limit, receipt rule or the one-year window. */
function readClaimFields(form: FormData) {
  return claimSchema.safeParse({ categoryId: form.get("categoryId"), expenseDate: form.get("expenseDate"), amount: form.get("amount"), description: form.get("description") });
}

async function readReceipt(form: FormData): Promise<{ ok: true; receipt: { bytes: Uint8Array; kind: string } | null } | { ok: false; error: string }> {
  const file = form.get("receipt");
  if (!(file instanceof File) || file.size === 0) return { ok: true, receipt: null };
  if (file.size > RECEIPT_MAX_BYTES) return { ok: false, error: "The receipt must be 5 MB or smaller." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffAttachment(bytes);
  if (!kind || !ATTACHMENT_TYPES[file.type]) return { ok: false, error: "Attach the receipt as a PDF, JPG or PNG." };
  return { ok: true, receipt: { bytes, kind } };
}

async function storeReceipt(employeeId: number, r: { bytes: Uint8Array; kind: string }) {
  const rel = `receipts/${employeeId}-${Date.now()}-${randomBytes(4).toString("hex")}.${r.kind}`;
  await mkdir(path.join(STORAGE, "receipts"), { recursive: true });
  await writeFile(path.join(STORAGE, rel), r.bytes);
  return rel;
}

const removeFile = (rel: string | null) => (rel ? unlink(path.join(STORAGE, rel)).catch(() => {}) : Promise.resolve());

/**
 * HR enters a claim for an employee (a bill handed over in person). FormData: `employeeId`,
 * `approve` ("1" = approved now, ready to pay; otherwise it waits for HR), the claim fields and an
 * optional `receipt`. The category's limit and receipt rule are not enforced for HR.
 */
export async function createClaimFor(form: FormData): Promise<ExpenseResult> {
  let saved: string | null = null;
  return guarded("createClaimFor", async () => {
    const { actor, reach } = await adminActor();
    const employeeId = z.coerce.number().int().positive({ message: "Pick an employee" }).safeParse(form.get("employeeId"));
    if (!employeeId.success) return fail("Pick an employee.", "employeeId");
    assertManageable(actor, reach, employeeId.data);
    const employee = await prisma.employee.findFirst({ where: { id: employeeId.data, deletedAt: null }, select: { id: true, fullName: true, userId: true } });
    if (!employee) return fail("That employee wasn't found.", "employeeId");
    const parsed = readClaimFields(form);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    if (v.expenseDate > istDate()) return fail("The expense date can't be in the future.", "expenseDate");
    const category = await prisma.expenseCategory.findFirst({ where: { id: v.categoryId, isActive: true } });
    if (!category) return fail("Pick a valid category.", "categoryId");
    const receipt = await readReceipt(form);
    if (!receipt.ok) return fail(receipt.error, "receipt");
    const approve = form.get("approve") === "1";
    const note = noteSchema.parse(String(form.get("note") ?? ""));

    const receiptPath = receipt.receipt ? await storeReceipt(employee.id, receipt.receipt) : null;
    saved = receiptPath;
    const now = new Date();
    const claim = await prisma.$transaction(async (tx) => {
      const c = await tx.expenseClaim.create({
        data: {
          employeeId: employee.id,
          categoryId: category.id,
          expenseDate: ymdToDb(v.expenseDate),
          amount: v.amount,
          description: v.description,
          receiptPath,
          status: approve ? "APPROVED" : "PENDING_HR",
          // Entered by HR: the manager step is skipped and says so.
          managerById: actor.id,
          managerByName: actor.name,
          managerAt: now,
          managerComment: "Entered by HR",
          ...(approve && { hrById: actor.id, hrByName: actor.name, hrAt: now, hrComment: note || null }),
        },
        include: { category: true },
      });
      await writeAudit(
        { actorId: actor.id, action: "CREATE", entity: "ExpenseClaim", entityId: c.id, after: { ...claimSnapshot(c), enteredFor: employee.id, approved: approve }, reason: note || null },
        tx,
      );
      return c;
    });
    saved = null;
    if (employee.userId && employee.userId !== actor.id) {
      await notifyUsers([employee.userId], {
        title: approve ? "HR recorded an approved expense claim for you" : "HR recorded an expense claim for you",
        body: `${describe(claim)}\n${v.description}${approve ? "\nIt will be paid soon." : ""}`,
        link: "/expenses",
      }).catch((e) => console.error("notify failed", e));
    }
    return done(approve ? `Claim recorded and approved for ${employee.fullName}` : `Claim recorded for ${employee.fullName}`);
  }).then(async (res) => {
    await removeFile(saved);
    return res;
  });
}

/**
 * HR changes any field of a claim, in any status: category, date, amount, description, receipt
 * (`receipt` replaces it, `removeReceipt` = "1" drops it). `note` is optional, for the audit log.
 */
export async function editClaim(form: FormData): Promise<ExpenseResult> {
  let saved: string | null = null;
  return guarded("editClaim", async () => {
    const { actor, reach } = await adminActor();
    const c = await manageableClaim(actor, reach, z.coerce.number().int().positive().parse(form.get("id")));
    const parsed = readClaimFields(form);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const v = parsed.data;
    if (v.expenseDate > istDate()) return fail("The expense date can't be in the future.", "expenseDate");
    // The claim may keep a category that has since been turned off.
    const category = await prisma.expenseCategory.findFirst({ where: { id: v.categoryId, ...(v.categoryId !== c.categoryId && { isActive: true }) } });
    if (!category) return fail("Pick a valid category.", "categoryId");
    const receipt = await readReceipt(form);
    if (!receipt.ok) return fail(receipt.error, "receipt");
    const note = noteSchema.parse(String(form.get("note") ?? ""));
    const remove = form.get("removeReceipt") === "1";

    const newPath = receipt.receipt ? await storeReceipt(c.employeeId, receipt.receipt) : null;
    saved = newPath;
    const updated = await prisma.$transaction(async (tx) => {
      // Only if nobody changed it in the meantime.
      const r = await tx.expenseClaim.updateMany({
        where: { id: c.id, updatedAt: c.updatedAt },
        data: { categoryId: category.id, expenseDate: ymdToDb(v.expenseDate), amount: v.amount, description: v.description, receiptPath: newPath ?? (remove ? null : c.receiptPath) },
      });
      if (!r.count) return null;
      const after = await tx.expenseClaim.findUniqueOrThrow({ where: { id: c.id }, include: { category: true } });
      await writeAudit({ actorId: actor.id, action: "UPDATE", entity: "ExpenseClaim", entityId: c.id, before: claimSnapshot(c), after: claimSnapshot(after), reason: note || null }, tx);
      return after;
    });
    if (!updated) return fail("Someone changed this claim a moment ago. Refresh and try again.");
    saved = null;
    if (c.receiptPath && c.receiptPath !== updated.receiptPath) await removeFile(c.receiptPath);
    if (c.employee.userId && c.employee.userId !== actor.id) {
      await notifyUsers([c.employee.userId], { title: `Expense claim changed by ${actor.name}`, body: `${describe(updated)}${note ? `\nNote: ${note}` : ""}`, link: "/expenses" }).catch((e) =>
        console.error("notify failed", e),
      );
    }
    return done("Claim updated");
  }).then(async (res) => {
    await removeFile(saved);
    return res;
  });
}

/**
 * Puts an approved, rejected or cancelled claim back to waiting. A claim the manager had approved
 * goes to HR; otherwise it goes to the reporting manager again (or HR when there is none).
 */
export async function reopenClaim(id: number, note = ""): Promise<ExpenseResult> {
  return guarded("reopenClaim", async () => {
    const { actor, reach } = await adminActor();
    const c = await manageableClaim(actor, reach, id);
    const why = noteSchema.parse(note);
    if (c.status === "PAID") return fail("This claim is paid. Mark it unpaid first.");
    if (c.status !== "APPROVED" && c.status !== "REJECTED" && c.status !== "CANCELLED") return fail("This claim is already waiting for a decision.");
    const managerRejected = c.status === "REJECTED" && !c.hrAt;
    const managerApproved = !!c.managerAt && !managerRejected;
    const m = c.employee.manager;
    const hasManager = !!m && !m.deletedAt && !!m.userId && !!m.user?.isActive;
    const status = managerApproved || !hasManager ? "PENDING_HR" : "PENDING_MANAGER";
    const ok = await prisma.$transaction(async (tx) => {
      const r = await tx.expenseClaim.updateMany({
        where: { id: c.id, status: c.status },
        data: {
          status,
          hrById: null,
          hrByName: null,
          hrAt: null,
          hrComment: null,
          ...(!managerApproved && { managerById: null, managerByName: null, managerAt: null, managerComment: null }),
        },
      });
      if (!r.count) return false;
      await writeAudit({ actorId: actor.id, action: "REOPEN", entity: "ExpenseClaim", entityId: c.id, before: { status: c.status }, after: { status }, reason: why || null }, tx);
      return true;
    });
    if (!ok) return fail("Someone changed this claim a moment ago. Refresh to see it.");
    if (c.employee.userId && c.employee.userId !== actor.id) {
      await notifyUsers([c.employee.userId], { title: `Expense claim reopened by ${actor.name}`, body: `${describe(c)}\nIt's waiting for a decision again.${why ? `\nNote: ${why}` : ""}`, link: "/expenses" }).catch((e) =>
        console.error("notify failed", e),
      );
    }
    return done(status === "PENDING_HR" ? "Claim reopened · waiting for HR" : "Claim reopened · waiting for the manager");
  });
}

/** Takes a payment back: a paid claim returns to approved (to pay). */
export async function unpayClaim(id: number, note = ""): Promise<ExpenseResult> {
  return guarded("unpayClaim", async () => {
    const { actor, reach } = await adminActor();
    const c = await manageableClaim(actor, reach, id);
    const why = noteSchema.parse(note);
    if (c.status !== "PAID") return fail("Only a paid claim can be marked unpaid.");
    const ok = await prisma.$transaction(async (tx) => {
      const r = await tx.expenseClaim.updateMany({ where: { id: c.id, status: "PAID" }, data: { status: "APPROVED", paidById: null, paidByName: null, paidAt: null, paymentRef: null } });
      if (!r.count) return false;
      await writeAudit(
        { actorId: actor.id, action: "UNPAY", entity: "ExpenseClaim", entityId: c.id, before: { status: "PAID", paidBy: c.paidByName, paidAt: c.paidAt, paymentRef: c.paymentRef }, after: { status: "APPROVED" }, reason: why || null },
        tx,
      );
      return true;
    });
    if (!ok) return fail("Someone changed this claim a moment ago. Refresh to see it.");
    if (c.employee.userId && c.employee.userId !== actor.id) {
      await notifyUsers([c.employee.userId], { title: "Expense claim marked unpaid", body: `${describe(c)}\nIt's approved and waiting for payment again.${why ? `\nNote: ${why}` : ""}`, link: "/expenses" }).catch((e) =>
        console.error("notify failed", e),
      );
    }
    return done("Claim marked unpaid · back to approved");
  });
}

/** Deletes a claim for good, in any status (its receipt file too). */
export async function deleteClaim(id: number, note = ""): Promise<ExpenseResult> {
  return guarded("deleteClaim", async () => {
    const { actor, reach } = await adminActor();
    const c = await manageableClaim(actor, reach, id);
    const why = noteSchema.parse(note);
    await prisma.$transaction(async (tx) => {
      await tx.expenseClaim.delete({ where: { id: c.id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "ExpenseClaim", entityId: c.id, before: { ...claimSnapshot(c), employeeId: c.employeeId, paidAt: c.paidAt, paymentRef: c.paymentRef }, reason: why || null }, tx);
    });
    await removeFile(c.receiptPath);
    if (c.employee.userId && c.employee.userId !== actor.id && c.status !== "CANCELLED") {
      await notifyUsers([c.employee.userId], { title: `Expense claim removed by ${actor.name}`, body: `${describe(c)}${why ? `\nNote: ${why}` : ""}`, link: "/expenses" }).catch((e) => console.error("notify failed", e));
    }
    return done("Claim deleted");
  });
}

// ---- Categories (expenses.manage) ------------------------------------------------

export async function saveCategory(id: number | null, input: CategoryInput): Promise<ExpenseResult> {
  return guarded("saveCategory", async () => {
    const actor = await actionUser("expenses.manage");
    if (id !== null) z.number().int().positive().parse(id);
    const parsed = categorySchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]!.message, String(parsed.error.issues[0]!.path[0] ?? ""));
    const { limits, ...v } = parsed.data;
    const clash = await prisma.expenseCategory.findFirst({ where: { name: v.name, ...(id && { id: { not: id } }) } });
    if (clash) return fail("A category with this name already exists.", "name");
    const seen = new Set<number>();
    const clean = limits.filter((l) => !seen.has(l.designationId) && seen.add(l.designationId));
    await prisma.$transaction(async (tx) => {
      const c = id ? await tx.expenseCategory.update({ where: { id }, data: v }) : await tx.expenseCategory.create({ data: v });
      await tx.expenseLimit.deleteMany({ where: { categoryId: c.id } });
      if (clean.length) await tx.expenseLimit.createMany({ data: clean.map((l) => ({ categoryId: c.id, designationId: l.designationId, maxAmount: l.maxAmount })) });
      await writeAudit({ actorId: actor.id, action: id ? "UPDATE" : "CREATE", entity: "ExpenseCategory", entityId: c.id, after: { ...v, limits: clean } }, tx);
    });
    return done(id ? "Category saved" : "Category added");
  });
}

export async function deleteCategory(id: number): Promise<ExpenseResult> {
  return guarded("deleteCategory", async () => {
    const actor = await actionUser("expenses.manage");
    z.number().int().positive().parse(id);
    const c = await prisma.expenseCategory.findUnique({ where: { id }, include: { _count: { select: { claims: true } } } });
    if (!c) return fail("This category no longer exists.");
    if (c._count.claims) return fail(`${c.name} has claims. Turn it off instead so history stays intact.`);
    await prisma.$transaction(async (tx) => {
      await tx.expenseCategory.delete({ where: { id } });
      await writeAudit({ actorId: actor.id, action: "DELETE", entity: "ExpenseCategory", entityId: id, before: { name: c.name } }, tx);
    });
    return done(`${c.name} deleted`);
  });
}
