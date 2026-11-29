import { PrismaClient } from '@prisma/client';

const globalForPrisma = global as unknown as { prisma: PrismaClient };

// SQL query logging is opt-in (PRISMA_LOG_QUERIES=1) and never on in
// production: it floods logs and slows every request.
const logQueries = process.env.PRISMA_LOG_QUERIES === '1' && process.env.NODE_ENV !== 'production';

export const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    log: logQueries ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
