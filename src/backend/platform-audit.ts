import type { Prisma, PrismaClient } from "@prisma/client";
import { controlDb } from "@/backend/prisma";
import { companySchemasEnabled } from "@/backend/tenancy/context";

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
  // A company transaction writes to its own schema, so the platform trail goes to the shared one directly.
  // A failure here still rolls the company change back.
  await (companySchemasEnabled() ? controlDb : db).platformAuditLog.create({ data: {
    adminId: entry.adminId,
    actorEmail: entry.actorEmail,
    action: entry.action,
    targetGymId: entry.targetGymId ?? null,
    ipAddress: entry.ipAddress ?? null,
    beforeJson: entry.beforeJson,
    afterJson: entry.afterJson,
  } });
}
