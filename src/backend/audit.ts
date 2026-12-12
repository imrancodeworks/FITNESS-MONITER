import { headers } from "next/headers";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import { clientIp } from "@/backend/client-ip";

/**
 * Append-only audit trail (a DB trigger rejects UPDATE/DELETE on AuditLog).
 * Pass the transaction client so the audit row commits — or rolls back —
 * together with the change it describes.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export interface AuditActor {
  userId: string;
  role: string;
}

export interface AuditEntry {
  gymId: string;
  action: string;
  actor?: AuditActor | null;
  memberId?: string | null;
  entity?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  details?: Record<string, unknown>;
}

interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

async function requestMeta(): Promise<RequestMeta> {
  try {
    const h = await headers();
    return { ip: clientIp(h), userAgent: h.get("user-agent")?.slice(0, 300) ?? null };
  } catch {
    // Outside a request (cron/worker): no request metadata.
    return { ip: null, userAgent: null };
  }
}

/** JSON-safe snapshot (Dates → ISO strings) for the Json columns. */
function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export async function writeAudit(db: Db, entry: AuditEntry): Promise<void> {
  const meta = await requestMeta();
  await db.auditLog.create({
    data: {
      gymId: entry.gymId,
      userId: entry.actor?.userId ?? null,
      actorRole: entry.actor?.role ?? null,
      memberId: entry.memberId ?? null,
      action: entry.action,
      entity: entry.entity ?? null,
      entityId: entry.entityId ?? null,
      beforeJson: toJson(entry.before),
      afterJson: toJson(entry.after),
      details: JSON.stringify(entry.details ?? {}),
      ip: meta.ip,
      userAgent: meta.userAgent,
    },
  });
}

/** Convenience for call sites without a transaction. */
export function audit(entry: AuditEntry): Promise<void> {
  return writeAudit(prisma, entry);
}
