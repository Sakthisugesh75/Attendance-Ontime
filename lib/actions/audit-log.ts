"use server";

import { revalidatePath } from "next/cache";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { actionUser, Forbidden } from "@/lib/session";
import { formatDate, istMidnight } from "@/lib/time";
import { auditDeleteBeforeSchema, auditDeleteIdsSchema } from "@/lib/validations/access";

export type AuditDeleteResult = { ok: true; message: string; count: number } | { ok: false; error: string };

/**
 * Deleting audit entries is for Super Admins only. Entries are only deleted, never edited: a
 * changed entry would no longer be a record of what happened. Every deletion writes one new entry
 * saying how many went and which ones, so the clean-up itself stays visible.
 */
async function superAdmin() {
  const actor = await actionUser("audit.view");
  if (!actor.isSuperAdmin) throw new Forbidden("Only a Super Admin can delete audit log entries.");
  return actor;
}

function failed(err: unknown, what: string): AuditDeleteResult {
  if (err instanceof Forbidden) return { ok: false, error: err.message };
  console.error(`${what} failed`, err);
  return { ok: false, error: "Something went wrong. Try again." };
}

/** One entry, or the ones ticked on the page (up to 500 at a time). */
export async function deleteAuditEntries(ids: number[]): Promise<AuditDeleteResult> {
  try {
    const actor = await superAdmin();
    const parsed = auditDeleteIdsSchema.safeParse([...new Set(ids)]);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message };
    const count = await prisma.$transaction(async (tx) => {
      const rows = await tx.auditLog.findMany({ where: { id: { in: parsed.data } }, select: { id: true, action: true, createdAt: true }, orderBy: { createdAt: "asc" } });
      if (!rows.length) return 0;
      const { count } = await tx.auditLog.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
      await writeAudit(
        {
          actorId: actor.id,
          action: "AUDIT_DELETE",
          entity: "AuditLog",
          before: { entries: count, ids: rows.map((r) => r.id), actions: [...new Set(rows.map((r) => r.action))], from: rows[0]!.createdAt, to: rows.at(-1)!.createdAt },
        },
        tx,
      );
      return count;
    });
    revalidatePath("/audit-log");
    if (!count) return { ok: false, error: "These entries were already deleted." };
    return { ok: true, count, message: count === 1 ? "1 entry deleted" : `${count} entries deleted` };
  } catch (err) {
    return failed(err, "deleteAuditEntries");
  }
}

/** Every entry from before `day` (IST, "YYYY-MM-DD"): the day itself is kept. */
export async function deleteAuditBefore(day: string): Promise<AuditDeleteResult> {
  try {
    const actor = await superAdmin();
    const parsed = auditDeleteBeforeSchema.safeParse(day);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message };
    const cutoff = istMidnight(parsed.data);
    if (Number.isNaN(cutoff.getTime())) return { ok: false, error: "Pick a date" };
    if (cutoff > new Date()) return { ok: false, error: "Pick today or an earlier day." };
    const count = await prisma.$transaction(
      async (tx) => {
        const { count } = await tx.auditLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
        if (count) await writeAudit({ actorId: actor.id, action: "AUDIT_DELETE", entity: "AuditLog", before: { entries: count, olderThan: parsed.data } }, tx);
        return count;
      },
      { timeout: 120_000 },
    );
    revalidatePath("/audit-log");
    if (!count) return { ok: true, count: 0, message: `Nothing was logged before ${formatDate(parsed.data)}` };
    return { ok: true, count, message: `${count.toLocaleString("en-IN")} ${count === 1 ? "entry" : "entries"} from before ${formatDate(parsed.data)} deleted` };
  } catch (err) {
    return failed(err, "deleteAuditBefore");
  }
}

/** How many entries "delete older than" would remove, for the confirmation. */
export async function countAuditBefore(day: string): Promise<number> {
  await superAdmin();
  const parsed = auditDeleteBeforeSchema.safeParse(day);
  if (!parsed.success) return 0;
  return prisma.auditLog.count({ where: { createdAt: { lt: istMidnight(parsed.data) } } });
}
