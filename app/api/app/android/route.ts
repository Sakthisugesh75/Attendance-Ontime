import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { androidApp, apkFileName, APK_PATH } from "@/lib/mobile-app";

export const dynamic = "force-dynamic";

/**
 * GET: downloads the Android app (the file that ships with the site, see lib/mobile-app.ts).
 * Public on purpose: new staff install it before they can sign in, installed apps download
 * updates from here, and it holds no data.
 */
export async function GET() {
  const app = await androidApp();
  if (!app) return NextResponse.json({ error: "The Android app isn't available yet. Ask HR." }, { status: 404 });
  const stream = Readable.toWeb(createReadStream(APK_PATH)) as ReadableStream<Uint8Array>;
  return new NextResponse(stream, {
    headers: {
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Disposition": `attachment; filename="${apkFileName(app.version)}"`,
      "Content-Length": String(app.size),
      // Always the newest build; the file name carries the version.
      "Cache-Control": "no-cache",
      ETag: `"${app.sha256}"`,
    },
  });
}
