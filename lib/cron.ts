import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

/** Returns a 401 response unless the request carries `Authorization: Bearer <CRON_SECRET>`. */
export function verifyCron(req: NextRequest): NextResponse | null {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  // Compared as hashes: always the same length, so any header (even non-ASCII) gets a clean 401.
  const digest = (v: string) => createHash("sha256").update(v).digest();
  if (!secret || !timingSafeEqual(digest(given), digest(secret))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
