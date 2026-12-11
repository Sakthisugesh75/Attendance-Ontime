import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import type { Role } from "@prisma/client";
import { accessOf, type Permission, type Scope } from "@/lib/access/permissions";
import { loginSchema } from "@/lib/auth-schemas";
import { clientIp } from "@/lib/client-ip";
import { writeAudit } from "@/lib/audit";
import { checkCredentials } from "@/lib/credentials";
import { noticeRecoveryUse, refundRecoveryCode } from "@/lib/two-step";
import { isAndroidPhoneBrowser } from "@/lib/phone-browser";
import { appOnlyOnPhone } from "@/lib/phone-web";
import { prisma } from "@/lib/prisma";

declare module "next-auth" {
  interface User {
    role: Role;
    employeeId: number | null;
    mustChangePassword: boolean;
    remember: boolean;
    sessionVersion: number;
    isSuperAdmin: boolean;
    permissions: Permission[];
    scope: Scope;
    roleName: string;
  }
  interface Session {
    user: {
      id: string;
      name: string;
      email: string;
      role: Role;
      employeeId: number | null;
      mustChangePassword: boolean;
      sessionVersion: number;
      /** Mirrors the role for navigation only; servers re-check permissions from the database. */
      isSuperAdmin: boolean;
      permissions: Permission[];
      scope: Scope;
      roleName: string;
    };
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    uid: number;
    role: Role;
    employeeId: number | null;
    mustChangePassword: boolean;
    sv: number;
    isSuperAdmin: boolean;
    perms: Permission[];
    scope: Scope;
    roleName: string;
    /** Epoch ms after which the session is refused (12 h, or 30 days with "remember me"). */
    expiresAt: number;
    refreshedAt: number;
  }
}

const SHORT_SESSION_MS = 12 * 60 * 60 * 1000;
const LONG_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
/** How often the token re-reads role, access, active flag and session version from the database. */
const REFRESH_MS = 60 * 1000;

export class InvalidLogin extends CredentialsSignin {
  code = "invalid";
}
export class LockedLogin extends CredentialsSignin {
  code = "locked";
}
export class RateLimited extends CredentialsSignin {
  code = "rate_limited";
}
/** This person must use the app on an Android phone (their own, department or role setting: lib/phone-web-rule.ts). */
export class PhoneBrowserBlocked extends CredentialsSignin {
  code = "use_app";
}
/** Right password, and two-step sign-in is on: ask for the authenticator code. */
export class TwoStepRequired extends CredentialsSignin {
  code = "two_step";
}
export class BadTwoStepCode extends CredentialsSignin {
  code = "bad_code";
}


/**
 * After someone changes their own password, every session is cut by bumping sessionVersion, except
 * the one that made the change: it may move to the new version once, within a minute. Server-side
 * only (a client can't add entries), kept on globalThis so every bundle in the process shares it.
 */
const carryOver: Map<number, { sv: number; until: number }> = ((globalThis as { __svCarry?: Map<number, { sv: number; until: number }> }).__svCarry ??= new Map());

export function keepThisSession(userId: number, newSessionVersion: number) {
  carryOver.set(userId, { sv: newSessionVersion, until: Date.now() + 60_000 });
}


export const { handlers, auth, signIn, signOut, unstable_update } = NextAuth({
  session: { strategy: "jwt", maxAge: LONG_SESSION_MS / 1000 },
  pages: { signIn: "/login" },
  trustHost: true,
  logger: {
    // Wrong passwords are expected; keep the log for real failures.
    error(error) {
      if (error instanceof CredentialsSignin || error.name === "CredentialsSignin") return;
      // Auth.js wraps the real problem (often "database not reachable") in `cause`; print it plainly.
      const cause = (error as { cause?: { err?: unknown } }).cause;
      const inner = cause?.err ?? cause;
      const reason = inner instanceof Error ? `${inner.name}: ${inner.message.split("\n").filter(Boolean).slice(-2).join(" ")}` : inner ? String(inner) : "";
      console.error(`[auth] ${error.name}${reason ? ` → ${reason}` : ""}`);
    },
  },
  providers: [
    Credentials({
      credentials: { identifier: {}, password: {}, remember: {}, code: {} },
      async authorize(raw, request) {
        const parsed = loginSchema.safeParse(raw);
        if (!parsed.success) throw new InvalidLogin();
        const { identifier, password, remember, code } = parsed.data;

        const check = await checkCredentials(identifier, password, clientIp(request.headers) ?? "local", "web", code);
        if (!check.ok) {
          const errors = { locked: LockedLogin, rate_limited: RateLimited, two_step: TwoStepRequired, bad_code: BadTwoStepCode, invalid: InvalidLogin };
          throw new errors[check.code]();
        }
        const { user } = check;
        // People told to use the app on their phone can't sign in from an Android phone's browser.
        if (isAndroidPhoneBrowser(request.headers) && (await appOnlyOnPhone(user.id))) {
          await writeAudit({ actorId: user.id, action: "LOGIN_FAILED", entity: "User", entityId: user.id, after: { reason: "phone browser not allowed for this person: use the app" }, ip: clientIp(request.headers) ?? null });
          if (check.twoStep?.via === "recovery" && code) await refundRecoveryCode(user.id, code);
          throw new PhoneBrowserBlocked();
        }
        if (check.twoStep?.via === "recovery") await noticeRecoveryUse(user.id, check.twoStep.recoveryLeft);

        return {
          id: String(user.id),
          name: user.employee?.fullName || user.name || user.email || "User",
          email: user.email ?? "",
          role: user.role,
          employeeId: user.employee?.id ?? null,
          mustChangePassword: user.mustChangePassword,
          remember,
          sessionVersion: user.sessionVersion,
          ...accessOf(user),
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger }) {
      const now = Date.now();
      if (user) {
        token.uid = Number(user.id);
        token.role = user.role;
        token.employeeId = user.employeeId;
        token.mustChangePassword = user.mustChangePassword;
        token.sv = user.sessionVersion;
        token.isSuperAdmin = user.isSuperAdmin;
        token.perms = user.permissions;
        token.scope = user.scope;
        token.roleName = user.roleName;
        token.expiresAt = now + (user.remember ? LONG_SESSION_MS : SHORT_SESSION_MS);
        token.refreshedAt = now;
        return token;
      }
      if (!token.uid || now > token.expiresAt) return null;

      // Pick up access changes, deactivation and "sign out everywhere" without waiting for a new sign-in.
      if (trigger === "update" || now - token.refreshedAt > REFRESH_MS) {
        const fresh = await prisma.user.findUnique({ where: { id: token.uid }, include: { employee: { select: { id: true, fullName: true } }, accessRole: true } });
        const carry = trigger === "update" ? carryOver.get(token.uid) : undefined;
        if (carry && fresh && carry.until > now && fresh.sessionVersion === carry.sv) {
          carryOver.delete(token.uid);
          token.sv = carry.sv;
        }
        if (!fresh || !fresh.isActive || fresh.sessionVersion !== (token.sv ?? 0)) return null;
        const access = accessOf(fresh);
        token.isSuperAdmin = access.isSuperAdmin;
        token.perms = access.permissions;
        token.scope = access.scope;
        token.roleName = access.roleName;
        // "Online now" for the activity view (this runs at most once a minute per user).
        await prisma.user.update({ where: { id: fresh.id }, data: { lastSeenAt: new Date(now) } });
        token.role = fresh.role;
        token.employeeId = fresh.employee?.id ?? null;
        token.mustChangePassword = fresh.mustChangePassword;
        token.name = fresh.employee?.fullName || fresh.name || fresh.email || "User";
        token.refreshedAt = now;
      }
      return token;
    },
    session({ session, token }) {
      session.user = {
        ...session.user,
        id: String(token.uid),
        name: token.name ?? "",
        email: token.email ?? "",
        role: token.role,
        employeeId: token.employeeId,
        mustChangePassword: token.mustChangePassword,
        sessionVersion: token.sv ?? 0,
        isSuperAdmin: token.isSuperAdmin ?? token.role === "SUPER_ADMIN",
        permissions: token.perms ?? [],
        scope: token.scope ?? "SELF",
        roleName: token.roleName ?? "",
      };
      return session;
    },
  },
});
