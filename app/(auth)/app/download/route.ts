import { GET as downloadApp } from "@/app/api/app/android/route";

export const dynamic = "force-dynamic";

/**
 * /app/download: the short link HR shares. Opening it downloads the Android app straight away
 * (same file as /api/app/android, which installed apps use for updates). Public, like /app.
 */
export const GET = downloadApp;
