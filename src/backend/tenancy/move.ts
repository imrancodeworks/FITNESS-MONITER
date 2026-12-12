import { Prisma } from "@prisma/client";
import { controlDb } from "@/backend/prisma";
import { isCompanySchema } from "@/backend/tenancy/context";

/** Tables that live only in the shared schema, so there is nothing to carry over. */
const SHARED_TABLES = new Set(["_prisma_migrations", "Company", "CompanyLogin", "PlatformAdmin", "PlatformAdminPasskey", "PlatformPlanRule", "PlatformAuditLog", "RateLimit", "JobRun", "MemberOtp"]);

/** Parents before children, so every foreign key already has its row. */
async function tablesInOrder(tx: Prisma.TransactionClient, schema: string): Promise<string[]> {
  const tables = await tx.$queryRaw<{ name: string }[]>`SELECT table_name::text AS name FROM information_schema.tables WHERE table_schema = ${schema} AND table_type = 'BASE TABLE' ORDER BY 1`;
  const links = await tx.$queryRaw<{ child: string; parent: string }[]>`
    SELECT c.relname::text AS child, p.relname::text AS parent FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class p ON p.oid = k.confrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE k.contype = 'f' AND n.nspname = ${schema} AND c.oid <> p.oid`;
  const waiting = new Set(tables.map((t) => t.name).filter((name) => !SHARED_TABLES.has(name)));
  const ordered: string[] = [];
  while (waiting.size) {
    const ready = [...waiting].filter((name) => !links.some((l) => l.child === name && waiting.has(l.parent)));
    if (!ready.length) throw new Error(`Tables depend on each other: ${[...waiting].join(", ")}`);
    for (const name of ready) { waiting.delete(name); ordered.push(name); }
  }
  return ordered;
}

/**
 * Moves a whole company into another (a gym joining a chain). Rows are copied and the source is
 * retired in one transaction: nothing is deleted, so the source stays as a record until an
 * operator removes it.
 */
export async function mergeCompany(source: string, target: string): Promise<void> {
  if (!isCompanySchema(source) || !isCompanySchema(target) || source === target) throw new Error("Invalid company schema.");
  await controlDb.$transaction(async (tx) => {
    const tables = await tablesInOrder(tx, source);
    // Hold off the source's own writes until it is retired.
    await tx.$executeRawUnsafe(`LOCK TABLE ${tables.filter((t) => t !== "AuditLog").map((t) => `"${source}"."${t}"`).join(", ")} IN SHARE MODE`);
    for (const table of tables) {
      const columns = await tx.$queryRaw<{ name: string; udt: string; udtSchema: string; type: string }[]>`
        SELECT column_name::text AS name, udt_name::text AS udt, udt_schema::text AS "udtSchema", data_type::text AS type
        FROM information_schema.columns WHERE table_schema = ${source} AND table_name = ${table} ORDER BY ordinal_position`;
      // Each schema has its own enum types, so those values go across as text.
      const values = columns.map((c) => c.udtSchema !== source ? `"${c.name}"` : c.type === "ARRAY" ? `"${c.name}"::text[]::"${target}"."${c.udt.slice(1)}"[]` : `"${c.name}"::text::"${target}"."${c.udt}"`);
      await tx.$executeRawUnsafe(`INSERT INTO "${target}"."${table}" (${columns.map((c) => `"${c.name}"`).join(", ")}) SELECT ${values.join(", ")} FROM "${source}"."${table}"`);
    }
    await tx.companyLogin.updateMany({ where: { companySchema: source }, data: { companySchema: target } });
    await tx.company.update({ where: { schema: source }, data: { retiredAt: new Date() } });
  }, { maxWait: 15_000, timeout: 300_000 });
}
