import { NextResponse } from "next/server";
import { canAny, type Permission } from "@/lib/access/permissions";
import { auth } from "@/lib/auth";
import { contentSecurityPolicy, newNonce } from "@/lib/csp";
import { isAndroidPhoneBrowser } from "@/lib/phone-browser";
import { appOnlyOnPhone } from "@/lib/phone-web";
import { prisma } from "@/lib/prisma";

const PUBLIC = ["/login", "/forgot-password", "/reset-password"];
/** Open to everyone, signed in or not, with no redirect (the app download page and its direct download link). */
const OPEN = ["/app", "/app/download", "/privacy"];
/**
 * Pages that need a permission. Uses the permissions mirrored in the session token (refreshed
 * every minute), so it only avoids a flash: every page, action and route checks again on the server.
 */
const PERMISSION_PAGES: { prefix: string; perms: Permission[] }[] = [
  { prefix: "/settings", perms: ["settings.manage", "mobile.manage"] },
  { prefix: "/audit-log", perms: ["audit.view"] },
  { prefix: "/access", perms: ["access.manage"] },
  { prefix: "/employees", perms: ["employees.view"] },
  { prefix: "/import", perms: ["import.run"] },
  { prefix: "/muster", perms: ["attendance.view"] },
  { prefix: "/reports", perms: ["reports.view"] },
  { prefix: "/payroll", perms: ["payroll.manage"] },
];

/**
 * The token is only re-checked against the database every few minutes, but pages check every
 * request. After "sign out everywhere", a disabled sign-in or a deleted account the pages send
 * the visitor to /login while the token still looks valid here; without this check the two
 * would redirect to each other forever. Only runs for sign-in pages, so it costs one query there.
 */
async function sessionStillValid(id: string, sessionVersion: number | undefined): Promise<boolean> {
  const row = await prisma.user.findUnique({ where: { id: Number(id) }, select: { isActive: true, sessionVersion: true } });
  return !!row && row.isActive && row.sessionVersion === (sessionVersion ?? 0);
}

/** The signed-in person must use the app on a phone (their own, department or role setting). */
const phoneBlocked = (id: string) => appOnlyOnPhone(Number(id));

export default auth(async (req) => {
  const { pathname, search } = req.nextUrl;
  // Every page answer carries a Content-Security-Policy with a fresh nonce (lib/csp.ts). The nonce
  // also travels on the request, where Next.js and the root layout pick it up for their scripts.
  const nonce = newNonce();
  const csp = contentSecurityPolicy(nonce);
  const pass = () => {
    const headers = new Headers(req.headers);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", csp);
    const res = NextResponse.next({ request: { headers } });
    res.headers.set("Content-Security-Policy", csp);
    return res;
  };
  if (OPEN.includes(pathname)) return pass();
  const user = req.auth?.user;
  const isPublic = PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  if (!user) {
    if (isPublic) return pass();
    const url = new URL("/login", req.nextUrl);
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }

  // People who must use the app on an Android phone: every page of the website goes to /app, which
  // explains it, offers the app and a way to sign out. Only phone browsers pay for this query.
  if (isAndroidPhoneBrowser(req.headers) && (await phoneBlocked(user.id))) return NextResponse.redirect(new URL("/app?blocked=phone", req.nextUrl));

  // A revoked session may still use the sign-in pages (checked first so no redirect can loop).
  if (isPublic && !(await sessionStillValid(user.id, user.sessionVersion))) return pass();
  if (user.mustChangePassword && pathname !== "/change-password") {
    return NextResponse.redirect(new URL("/change-password", req.nextUrl));
  }
  if (isPublic || pathname === "/") return NextResponse.redirect(new URL("/dashboard", req.nextUrl));

  const rule = PERMISSION_PAGES.find((r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`));
  if (rule && !canAny({ isSuperAdmin: !!user.isSuperAdmin, permissions: user.permissions ?? [] }, ...rule.perms)) return NextResponse.redirect(new URL("/dashboard", req.nextUrl));
  return pass();
});

export const config = {
  // Skip API routes (they check auth themselves), Next internals and static/PWA files.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|icons|offline|.*\\.(?:png|svg|jpg|ico|webp)$).*)"],
};
