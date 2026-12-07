import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * One-time values the app uses (each signed request's nonce, each sign-in challenge), remembered in
 * the database (MobileNonce) rather than in one server process's memory: a captured request can't
 * be replayed on another process (cPanel can run several) or after a restart.
 */
let lastSweep = 0;
const SWEEP_EVERY_MS = 10 * 60_000;

/** True the first time `key` is seen before `expiresAt`; false when it was already used. */
export async function claimOnce(key: string, expiresAt: Date): Promise<boolean> {
  const now = Date.now();
  if (now - lastSweep > SWEEP_EVERY_MS) {
    lastSweep = now;
    await prisma.mobileNonce.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }).catch(() => {});
  }
  try {
    await prisma.mobileNonce.create({ data: { nonce: key.slice(0, 80), expiresAt } });
    return true;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return false;
    throw err;
  }
}
