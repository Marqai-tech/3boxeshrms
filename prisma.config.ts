import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "npx tsx prisma/seed.ts",
  },
  // Single database URL — only DATABASE_URL is used.
  // Set this one variable in Vercel + local .env and you're done.
  // No more POSTGRES_PRISMA_URL or POSTGRES_URL needed.
  datasource: {
    url: process.env.DATABASE_URL || "",
  },
});
