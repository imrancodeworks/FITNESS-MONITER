import { PrismaClient } from '@prisma/client';

const globalForPrisma = global as unknown as { prisma: PrismaClient };

// SQL query logging is opt-in (PRISMA_LOG_QUERIES=1) and never on in
// production: it floods logs and slows every request.
const logQueries = process.env.PRISMA_LOG_QUERIES === '1' && process.env.NODE_ENV !== 'production';

export const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    log: logQueries ? ['query', 'warn', 'error'] : ['warn', 'error'],
    // Serverless headroom: a cold function's first queries open TLS to the pooler, which can eat
    // most of Prisma's 5 s default. Per-call options (e.g. demo reset) still override these.
    transactionOptions: { maxWait: 8_000, timeout: 15_000 },
  });

globalForPrisma.prisma = prisma;
