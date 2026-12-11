import { defineConfig } from "prisma/config";

// Prisma 7 no longer reads .env by itself. Values already set (cPanel, CI, the shell) win.
try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the environment.
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx --conditions=react-server prisma/seed.ts",
  },
  // Optional so `prisma generate` (run on every npm install) works without a database.
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
