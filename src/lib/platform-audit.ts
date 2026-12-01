import type { Prisma, PrismaClient } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;
export interface PlatformAuditEntry {
  adminId: string | null;
  actorEmail: string;
  action: string;
  targetGymId?: string | null;
  ipAddress?: string | null;
  beforeJson?: Prisma.InputJsonValue;
  afterJson?: Prisma.InputJsonValue;
}

/** Keep platform governance records in the same transaction as the protected mutation. */
export async function writePlatformAudit(db: Db, entry: PlatformAuditEntry): Promise<void> {
  await db.platformAuditLog.create({ data: {
    adminId: entry.adminId,
    actorEmail: entry.actorEmail,
    action: entry.action,
    targetGymId: entry.targetGymId ?? null,
    ipAddress: entry.ipAddress ?? null,
    beforeJson: entry.beforeJson,
    afterJson: entry.afterJson,
  } });
}
