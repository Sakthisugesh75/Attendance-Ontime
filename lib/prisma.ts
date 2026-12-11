import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "@prisma/client";

/** A client for DATABASE_URL (or another URL, for tests). Prisma 7 talks to MySQL through this driver. */
export function createPrisma(url = process.env.DATABASE_URL ?? "") {
  return new PrismaClient({ adapter: new PrismaMariaDb(url) });
}

// One client per process; reused across hot reloads in development.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? createPrisma();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
