import { type NextRequest } from "next/server";
import { z } from "zod";
import { fail, jsonBody, ok, withUser } from "@/lib/mobile/api";
import { prisma } from "@/lib/prisma";

const PAGE = 30;

/** GET /api/mobile/v1/notifications?before=<id>: newest first, 30 at a time. */
export async function GET(req: NextRequest) {
  return withUser(async (user) => {
    const before = Number(req.nextUrl.searchParams.get("before"));
    const [rows, unread] = await Promise.all([
      prisma.notification.findMany({
        where: { userId: user.id, ...(Number.isInteger(before) && before > 0 && { id: { lt: before } }) },
        orderBy: { id: "desc" },
        take: PAGE + 1,
        select: { id: true, title: true, body: true, link: true, readAt: true, createdAt: true },
      }),
      prisma.notification.count({ where: { userId: user.id, readAt: null } }),
    ]);
    return ok({ rows: rows.slice(0, PAGE), unread, more: rows.length > PAGE });
  }, { req });
}

const readSchema = z.union([z.object({ id: z.number().int().positive() }), z.object({ all: z.literal(true) })]);

/** POST /api/mobile/v1/notifications  { id } or { all: true }: mark as read. */
export async function POST(req: NextRequest) {
  return withUser(async (user) => {
    const parsed = readSchema.safeParse(await jsonBody(req));
    if (!parsed.success) return fail("invalid", "Say which notification to mark as read.");
    const where = "id" in parsed.data ? { id: parsed.data.id, userId: user.id, readAt: null } : { userId: user.id, readAt: null };
    await prisma.notification.updateMany({ where, data: { readAt: new Date() } });
    return ok({ unread: await prisma.notification.count({ where: { userId: user.id, readAt: null } }) });
  }, { req });
}
