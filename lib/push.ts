import "server-only";
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { prisma } from "@/lib/prisma";

/**
 * Push notifications to the Android app through Firebase Cloud Messaging (HTTP v1).
 *
 * Off until FIREBASE_SERVICE_ACCOUNT is set: the path to the Firebase service-account JSON file
 * (Firebase console → Project settings → Service accounts → Generate new private key), kept outside
 * the website's public folder. Each notification goes to the phones of the people it is for, while
 * they are signed in there. PUSH_PREVIEW=hidden sends only "You have a new notification", so names
 * and reasons don't pass through Google and don't show on a locked screen.
 */
interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

let account: ServiceAccount | null | undefined;
function serviceAccount(): ServiceAccount | null {
  if (account !== undefined) return account;
  const setting = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  account = null;
  if (!setting) return account;
  try {
    const j = JSON.parse(setting.startsWith("{") ? setting : readFileSync(setting, "utf8")) as { project_id?: string; client_email?: string; private_key?: string };
    if (j.project_id && j.client_email && j.private_key) account = { projectId: j.project_id, clientEmail: j.client_email, privateKey: j.private_key };
    else console.error("[push] FIREBASE_SERVICE_ACCOUNT isn't a service-account key file");
  } catch {
    console.error("[push] can't read FIREBASE_SERVICE_ACCOUNT");
  }
  return account;
}

export const pushConfigured = () => !!serviceAccount();

let token: { value: string; until: number } | null = null;
async function accessToken(a: ServiceAccount): Promise<string> {
  if (token && token.until > Date.now() + 60_000) return token.value;
  const now = Math.floor(Date.now() / 1000);
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: a.clientEmail,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(a.privateKey).toString("base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Google sign-in for push failed (${res.status})`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  token = { value: j.access_token, until: Date.now() + j.expires_in * 1000 };
  return token.value;
}

export interface PushMessage {
  title: string;
  body: string;
  /** A website path; the app opens its own screen for it when it has one */
  link?: string;
}

/** What a push says: the message, or a plain line when previews are hidden (exported for tests). */
export function pushContent(message: PushMessage, preview = process.env.PUSH_PREVIEW) {
  if (preview === "hidden") return { title: "Attendance Desk", body: "You have a new notification. Open the app to see it." };
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  return { title: clip(message.title, 100), body: clip(message.body.replace(/\s+/g, " ").trim(), 240) };
}

/** Sends to every signed-in phone of these people. Never throws for one phone's failure. */
export async function sendPush(userIds: number[], message: PushMessage) {
  const a = serviceAccount();
  if (!a || !userIds.length) return;
  const devices = await prisma.mobileDevice.findMany({
    where: { userId: { in: userIds }, revokedAt: null, pushToken: { not: null }, refreshExpiresAt: { gt: new Date() }, user: { isActive: true } },
    select: { id: true, pushToken: true, sessionVersion: true, user: { select: { sessionVersion: true } } },
  });
  // Only phones still signed in with the current password / access.
  const targets = devices.filter((d) => d.sessionVersion === d.user.sessionVersion);
  if (!targets.length) return;
  const bearer = await accessToken(a);
  const content = pushContent(message);
  await Promise.allSettled(targets.map((d) => sendOne(a, bearer, d.id, d.pushToken!, content, message.link)));
}

async function sendOne(a: ServiceAccount, bearer: string, deviceId: number, pushToken: string, content: { title: string; body: string }, link?: string) {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(a.projectId)}/messages:send`, {
    method: "POST",
    headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    body: JSON.stringify({
      message: {
        token: pushToken,
        notification: content,
        data: { link: link ?? "" },
        android: { priority: "HIGH", notification: { channel_id: "default" } },
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return;
  const text = await res.text().catch(() => "");
  // The app was uninstalled or the token replaced: stop sending to it.
  if (res.status === 404 || /UNREGISTERED|registration-token-not-registered|INVALID_ARGUMENT/.test(text)) {
    await prisma.mobileDevice.updateMany({ where: { id: deviceId, pushToken }, data: { pushToken: null } });
    return;
  }
  console.error(`[push] send failed (${res.status})`, text.slice(0, 300));
}
