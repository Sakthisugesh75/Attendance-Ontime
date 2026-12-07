import "server-only";
import type { Prisma } from "@prisma/client";
import { writeAudit } from "@/lib/audit";
import { keyChangePayload, verifyDeviceSignature } from "@/lib/mobile/device-key";
import { deviceLabel, refreshDecision, signInDecision, type KeyCheck } from "@/lib/mobile/device-rules";
import { accessKey, ACCESS_TTL_SECONDS, bearerToken, hashRefreshToken, newRefreshToken, REFRESH_TTL_DAYS, signAccess, verifyAccess, type AccessClaims } from "@/lib/mobile/tokens";
import { prisma } from "@/lib/prisma";

/** Server side of the mobile app's sign-in: registering phones, refreshing and checking tokens. */

let key: Buffer | null = null;
const signingKey = () => (key ??= accessKey(process.env.AUTH_SECRET ?? ""));

export interface DeviceInfo {
  installId: string;
  model?: string | null;
  os?: string | null;
  platform: "android" | "ios";
  appVersion?: string | null;
}

/** The phone's hardware key from this sign-in, and what its certificate showed (lib/mobile/attestation.ts). */
export interface DeviceKeyInfo {
  /** SPKI DER, base64 */
  publicKey: string;
  verified: boolean;
  level: string;
  note: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access token runs out */
  expiresIn: number;
}

const refreshExpiry = () => new Date(Date.now() + REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);

function pair(claims: AccessClaims, refreshToken: string): TokenPair {
  return { accessToken: signAccess(claims, signingKey()), refreshToken, expiresIn: ACCESS_TTL_SECONDS };
}

const ACTIVE = { revokedAt: null } as const;

/**
 * After a correct password: register (or refresh) this phone and return its tokens, or say which
 * other phone the account is registered to.
 *
 * "The same phone" comes from the install id the app reports, which the person can read off their
 * phone, so it can't be trusted alone: while that phone is still signed in, a new key is accepted
 * only with a signature from the current key (`proof.previousKeyProof`). Otherwise a colleague's
 * phone could claim the install id and take over the slot. Every key change is in the activity log.
 * Runs with the account's row locked, so two sign-ins at the same moment can't both register a phone.
 */
export async function signInDevice(
  user: { id: number; sessionVersion: number; employee: { id: number; deletedAt: Date | null } | null },
  info: DeviceInfo,
  key: DeviceKeyInfo,
  ip: string | null,
  proof: { challenge: string; previousKeyProof: string | null } = { challenge: "", previousKeyProof: null },
): Promise<{ ok: true; tokens: TokenPair; deviceId: number } | { ok: false; deviceName: string; reason: "other-phone" | "unproven" }> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe("SELECT id FROM `User` WHERE id = ? FOR UPDATE", user.id);
    const active = await tx.mobileDevice.findMany({
      where: { userId: user.id, ...ACTIVE },
      select: { id: true, installId: true, name: true, publicKey: true, refreshExpiresAt: true, sessionVersion: true },
    });
    const hasEmployee = !!user.employee && !user.employee.deletedAt;
    const decision = signInDecision(active, info.installId, hasEmployee);
    const phone = deviceLabel(info.model, info.os);
    if (decision.kind === "blocked") {
      await writeAudit({ actorId: user.id, action: "LOGIN_FAILED", entity: "User", entityId: user.id, after: { reason: "another phone is registered", via: "mobile app", phone }, ip }, tx);
      return { ok: false as const, deviceName: decision.deviceName, reason: "other-phone" as const };
    }

    const current = decision.kind === "same" ? active.find((d) => d.id === decision.deviceId)! : null;
    const stillSignedIn = !!current?.publicKey && current.refreshExpiresAt > new Date() && current.sessionVersion === user.sessionVersion;
    if (current && stillSignedIn) {
      const proven = !!proof.previousKeyProof && verifyDeviceSignature(current.publicKey!, keyChangePayload(proof.challenge), proof.previousKeyProof);
      if (!proven) {
        await writeAudit(
          { actorId: user.id, action: "LOGIN_FAILED", entity: "MobileDevice", entityId: current.id, after: { reason: "signed in on this phone already, and the new sign-in couldn't prove it's the same app", via: "mobile app", phone }, ip },
          tx,
        );
        return { ok: false as const, deviceName: current.name, reason: "unproven" as const };
      }
    }
    return register(tx, decision, current, stillSignedIn);
  });

  async function register(tx: Prisma.TransactionClient, decision: { kind: "new" } | { kind: "same"; deviceId: number }, current: { id: number; name: string } | null, proven: boolean) {
  const refreshToken = newRefreshToken();
  const data = {
    name: deviceLabel(info.model, info.os),
    platform: info.platform,
    appVersion: (info.appVersion ?? "").slice(0, 20),
    refreshHash: hashRefreshToken(refreshToken),
    prevRefreshHash: null,
    rotatedAt: null,
    refreshExpiresAt: refreshExpiry(),
    sessionVersion: user.sessionVersion,
    lastSeenAt: new Date(),
    // A new key with every sign-in: the old one (if any) no longer signs anything.
    publicKey: key.publicKey,
    keyVerified: key.verified,
    keyLevel: key.level.slice(0, 10),
    keyNote: key.note.slice(0, 160),
  };
  const device =
    decision.kind === "same"
      ? await tx.mobileDevice.update({ where: { id: decision.deviceId }, data })
      : await tx.mobileDevice.create({ data: { ...data, userId: user.id, installId: info.installId } });
  if (decision.kind === "new") {
    await writeAudit({ actorId: user.id, action: "CREATE", entity: "MobileDevice", entityId: device.id, after: { phone: device.name, platform: device.platform, appVersion: device.appVersion, phoneCheck: key.note }, ip }, tx);
  } else {
    // A new key on the registered phone: always logged, so HR can see a slot changing hands.
    await writeAudit(
      {
        actorId: user.id,
        action: "UPDATE",
        entity: "MobileDevice",
        entityId: device.id,
        before: { phone: current?.name },
        after: { phone: device.name, appVersion: device.appVersion, newKey: true, how: proven ? "signed in again, proven by the previous key" : "signed in again after signing out", phoneCheck: key.note },
      },
      tx,
    );
  }
  return { ok: true as const, tokens: pair({ uid: user.id, sv: user.sessionVersion, did: device.id }, refreshToken), deviceId: device.id };
  }
}

/**
 * Swaps a refresh token for new tokens, or explains why the app must sign in again.
 * `checkKey` checks the request's signature against the phone's stored key.
 */
export async function refreshDevice(
  refreshToken: string,
  installId: string,
  ip: string | null,
  checkKey: (publicKey: string | null) => KeyCheck,
): Promise<{ ok: true; tokens: TokenPair } | { ok: false; reason: string }> {
  const hash = hashRefreshToken(refreshToken);
  const device = await prisma.mobileDevice.findFirst({
    where: { OR: [{ refreshHash: hash }, { prevRefreshHash: hash }] },
    include: { user: { select: { id: true, isActive: true, sessionVersion: true } } },
  });
  const now = new Date();
  const decision = refreshDecision({
    matched: !device ? null : device.refreshHash === hash ? "current" : "previous",
    revoked: !!device?.revokedAt,
    keyCheck: device ? checkKey(device.publicKey) : "no-key",
    installMatches: device?.installId === installId,
    expiresAt: device?.refreshExpiresAt ?? now,
    rotatedAt: device?.rotatedAt ?? null,
    deviceSessionVersion: device?.sessionVersion ?? -1,
    userSessionVersion: device?.user.sessionVersion ?? -2,
    userActive: !!device?.user.isActive,
    now,
  });

  if (decision.kind === "stolen") {
    await signOutDevice(device!.id);
    await writeAudit({ actorId: device!.userId, action: "SIGN_OUT_EVERYWHERE", entity: "MobileDevice", entityId: device!.id, after: { reason: "a sign-in token was used without the phone's own key (possibly copied)", phone: device!.name }, ip });
    return { ok: false, reason: "stolen" };
  }
  if (decision.kind === "clock") return { ok: false, reason: "clock" };
  // The phone stays this person's registered phone; only its sign-in ends.
  if (decision.kind === "signed-out") return { ok: false, reason: decision.reason };

  const next = newRefreshToken();
  // Only swap when the presented token is still the current one, so two refreshes at once can't both win.
  const updated = await prisma.mobileDevice.updateMany({
    where: { id: device!.id, refreshHash: device!.refreshHash, revokedAt: null },
    data: { refreshHash: hashRefreshToken(next), prevRefreshHash: device!.refreshHash, rotatedAt: now, lastSeenAt: now },
  });
  if (!updated.count) return { ok: false, reason: "retry" };
  return { ok: true, tokens: pair({ uid: device!.userId, sv: device!.sessionVersion, did: device!.id }, next) };
}

/**
 * Ends the phone's sign-in (sign out, or a copied token) but keeps it as the person's registered
 * phone: they sign in again on this phone, while another phone still needs HR's "Reset phone".
 * Otherwise signing out and handing the password to a colleague would get round the one-phone rule.
 */
export async function signOutDevice(id: number) {
  await prisma.mobileDevice.updateMany({
    where: { id, revokedAt: null },
    data: { refreshHash: hashRefreshToken(newRefreshToken()), prevRefreshHash: null, rotatedAt: null, refreshExpiresAt: new Date(), pushToken: null, publicKey: null },
  });
}

/** HR "Reset phone": signs every phone of this account out so the person can sign in on a new one. */
export async function resetDevices(userId: number): Promise<number> {
  const { count } = await prisma.mobileDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "reset-by-hr", pushToken: null } });
  return count;
}

/** The key of the phone an app request comes from (its Bearer token), to check the request's signature. */
export async function requestDeviceKey(authorization: string | null): Promise<{ deviceId: number; userId: number; publicKey: string | null } | null> {
  const token = bearerToken(authorization);
  const claims = token ? verifyAccess(token, signingKey()) : null;
  if (!claims) return null;
  const device = await prisma.mobileDevice.findUnique({ where: { id: claims.did }, select: { id: true, userId: true, publicKey: true } });
  return device && device.userId === claims.uid ? { deviceId: device.id, userId: device.userId, publicKey: device.publicKey } : null;
}

const SEEN_EVERY_MS = 60_000;

/**
 * The claims of a request from the app (`Authorization: Bearer …`), or null. Checks the token and
 * that its phone is still registered; the caller checks the account and sessionVersion.
 */
export async function bearerClaims(authorization: string | null): Promise<AccessClaims | null> {
  const token = bearerToken(authorization);
  if (!token) return null;
  const claims = verifyAccess(token, signingKey());
  if (!claims) return null;
  const device = await prisma.mobileDevice.findUnique({ where: { id: claims.did }, select: { userId: true, revokedAt: true, refreshExpiresAt: true, lastSeenAt: true } });
  // Signed out (refreshExpiresAt passed) or reset by HR: the access token stops working at once.
  if (!device || device.revokedAt || device.refreshExpiresAt <= new Date() || device.userId !== claims.uid) return null;
  if (Date.now() - device.lastSeenAt.getTime() > SEEN_EVERY_MS) {
    await prisma.mobileDevice.update({ where: { id: claims.did }, data: { lastSeenAt: new Date() } });
  }
  return claims;
}

/**
 * After this phone changed the password (which signs every other sign-in out): new tokens for this
 * phone only, carrying the new sessionVersion.
 */
export async function reissueDevice(deviceId: number, userId: number, sessionVersion: number): Promise<TokenPair> {
  const refreshToken = newRefreshToken();
  await prisma.mobileDevice.update({
    where: { id: deviceId },
    data: { refreshHash: hashRefreshToken(refreshToken), prevRefreshHash: null, rotatedAt: null, refreshExpiresAt: refreshExpiry(), sessionVersion, lastSeenAt: new Date() },
  });
  return pair({ uid: userId, sv: sessionVersion, did: deviceId }, refreshToken);
}
