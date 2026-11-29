import { PrismaClient } from "@prisma/client";

/**
 * Login is rate-limited per account and per IP (src/app/login/page.tsx). Each
 * run starts from clean counters so earlier runs in the last 15 minutes don't
 * lock the shared demo accounts.
 */
export default async function globalSetup() {
  const prisma = new PrismaClient();
  try {
    await prisma.rateLimit.deleteMany({ where: { key: { startsWith: "login:" } } });
  } finally {
    await prisma.$disconnect();
  }
}
