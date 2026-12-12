import { prisma } from "@/backend/prisma";
import type { Prisma } from "@prisma/client";
import { istMidnight, istEndOfDay } from "@/shared/ist-date";

const SENSITIVE_KEYS = new Set([
  "password",
  "passwordhash",
  "secret",
  "sessionsecret",
  "token",
  "accesstoken",
  "jwt",
  "hmac",
]);

/**
 * Recursively redacts sensitive keys (passwords, tokens, secrets) from JSON snapshots.
 */
export function sanitizeAuditJson(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== "object") return obj;

  if (Array.isArray(obj)) {
    return obj.map(sanitizeAuditJson);
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      out[key] = "[REDACTED]";
    } else if (typeof val === "object" && val !== null) {
      out[key] = sanitizeAuditJson(val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

export interface AuditLogFilterOptions {
  action?: string;
  actorId?: string;
  startDate?: string; // YYYY-MM-DD
  endDate?: string;   // YYYY-MM-DD
  page?: number;
  pageSize?: number;
}

export interface AuditLogRow {
  id: string;
  action: string;
  actorRole: string | null;
  actorName: string | null;
  actorEmail: string | null;
  entity: string | null;
  entityId: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  createdAt: Date;
}

export async function getAuditLogs(
  gymId: string,
  options: AuditLogFilterOptions = {}
): Promise<{ rows: AuditLogRow[]; totalCount: number; totalPages: number; page: number; pageSize: number }> {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(Math.max(1, options.pageSize ?? 50), 100);
  const skip = (page - 1) * pageSize;

  const where: Prisma.AuditLogWhereInput = {
    gymId,
  };

  if (options.action && options.action.trim()) {
    where.action = options.action.trim();
  }

  if (options.actorId && options.actorId.trim()) {
    where.userId = options.actorId.trim();
  }

  if (options.startDate || options.endDate) {
    const createdAtFilter: Prisma.DateTimeFilter = {};
    if (options.startDate) {
      createdAtFilter.gte = istMidnight(options.startDate);
    }
    if (options.endDate) {
      createdAtFilter.lte = istEndOfDay(istMidnight(options.endDate));
    }
    where.createdAt = createdAtFilter;
  }

  const [totalCount, rawLogs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: pageSize,
      select: {
        id: true,
        action: true,
        actorRole: true,
        entity: true,
        entityId: true,
        beforeJson: true,
        afterJson: true,
        ip: true,
        createdAt: true,
        user: {
          select: {
            name: true,
            email: true,
          },
        },
      },
    }),
  ]);

  const rows: AuditLogRow[] = rawLogs.map((log) => ({
    id: log.id,
    action: log.action,
    actorRole: log.actorRole,
    actorName: log.user?.name ?? null,
    actorEmail: log.user?.email ?? null,
    entity: log.entity,
    entityId: log.entityId,
    before: sanitizeAuditJson(log.beforeJson),
    after: sanitizeAuditJson(log.afterJson),
    ip: log.ip,
    createdAt: log.createdAt,
  }));

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  return { rows, totalCount, totalPages, page, pageSize };
}
