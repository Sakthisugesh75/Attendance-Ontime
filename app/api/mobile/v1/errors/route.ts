import { z } from "zod";
import { clientIp } from "@/lib/client-ip";
import { jsonBody, ok } from "@/lib/mobile/api";
import { hitRateLimit } from "@/lib/rate-limit";

const schema = z.object({
  message: z.string().max(500),
  stack: z.string().max(4000).default(""),
  where: z.string().max(100).default(""),
  fatal: z.boolean().default(false),
  build: z.string().max(20).default(""),
  os: z.string().max(40).default(""),
});

/**
 * POST /api/mobile/v1/errors: crash reports from the app (native-app/src/lib/crash.ts), written to
 * the server log (cPanel → Setup Node.js App → the app's log). Works signed out, so it is limited
 * per network and never stored in the database.
 */
export async function POST(req: Request) {
  const ip = clientIp(req.headers) ?? "local";
  if (hitRateLimit(`app-errors:${ip}`, 20, 60 * 60_000)) return ok({ ok: true });
  const parsed = schema.safeParse(await jsonBody(req, 16 * 1024));
  if (!parsed.success) return ok({ ok: true });
  const e = parsed.data;
  // One line per report (control characters out, so a report can't forge log lines).
  const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ⏎ ");
  console.error(`[app-error] build=${clean(e.build)} os=${clean(e.os)} fatal=${e.fatal} where=${clean(e.where)} message=${clean(e.message)} stack=${clean(e.stack)}`);
  return ok({ ok: true });
}
