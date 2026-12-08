/**
 * Proves the app's runtime database role (DATABASE_URL) cannot rewrite the audit trail,
 * and still has everything the app needs:
 *
 *   npm run ops:verify-db
 *
 * Run it on the server with the app's production env loaded, after deploy/db-least-privilege.sql
 * and after every release. Every probe runs inside a transaction that is rolled back, so it
 * changes nothing. Exit code 0 = tamper-proof and fully functional, 1 = a check failed.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

const AUDIT_TABLES = ["AuditLog", "PlatformAuditLog"] as const;
const TRIGGERS = ["audit_log_append_only", "audit_log_block_truncate", "platform_audit_log_append_only", "platform_audit_log_block_truncate"];

type Result = { ok: boolean; check: string; detail?: string };

async function main(): Promise<number> {
  const { PrismaClient, Prisma } = await import("@prisma/client");
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set.");
    return 1;
  }
  const db = new PrismaClient({ datasources: { db: { url } } });
  const results: Result[] = [];
  const check = (ok: boolean, name: string, detail?: string) => results.push({ ok, check: name, detail });

  /** Runs one statement in its own rolled-back transaction; returns the SQLSTATE it failed with, or null. */
  const probe = async (sql: string): Promise<string | null> => {
    class Rollback extends Error {}
    try {
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(sql);
        throw new Rollback();
      });
      return null;
    } catch (error) {
      if (error instanceof Rollback) return null;
      if (error instanceof Prisma.PrismaClientKnownRequestError) return String((error.meta as { code?: string } | undefined)?.code ?? error.code);
      const m = /code: "([0-9A-Z]{5})"/.exec(String(error));
      return m?.[1] ?? "ERROR";
    }
  };
  const refused = async (name: string, sql: string, codes = ["42501"]) => {
    const code = await probe(sql);
    check(code !== null && (codes.includes(code) || code === "P2010"), name, code === null ? "was ALLOWED" : `refused (${code})`);
  };

  try {
    const [role] = await db.$queryRaw<{ name: string; superuser: boolean; createrole: boolean; createdb: boolean; replication: boolean; bypassrls: boolean }[]>`
      SELECT rolname AS name, rolsuper AS superuser, rolcreaterole AS createrole, rolcreatedb AS createdb, rolreplication AS replication, rolbypassrls AS bypassrls
      FROM pg_roles WHERE rolname = current_user`;
    console.log(`Runtime role: ${role!.name}\n`);
    check(!role!.superuser, "not a superuser");
    check(!role!.bypassrls && !role!.replication, "no BYPASSRLS / REPLICATION");
    check(!role!.createrole && !role!.createdb, "cannot create roles or databases");

    const owners = await db.$queryRaw<{ table: string; owner: string; mine: boolean }[]>`
      SELECT c.relname AS "table", pg_get_userbyid(c.relowner) AS owner, pg_has_role(current_user, c.relowner, 'USAGE') AS mine
      FROM pg_class c WHERE c.oid IN ('"AuditLog"'::regclass, '"PlatformAuditLog"'::regclass)`;
    for (const o of owners) check(!o.mine, `does not own (or inherit ownership of) ${o.table}`, `owner is ${o.owner}`);
    const owned = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND pg_has_role(current_user, relowner, 'USAGE')`;
    check(owned[0]!.n === 0, "owns no objects in schema public", `${owned[0]!.n} owned`);
    const [schema] = await db.$queryRaw<{ create: boolean }[]>`SELECT has_schema_privilege('public', 'CREATE') AS "create"`;
    check(!schema!.create, "cannot CREATE in schema public");

    const triggers = await db.$queryRaw<{ tgname: string; tgenabled: string }[]>`SELECT tgname, tgenabled FROM pg_trigger WHERE NOT tgisinternal AND tgname = ANY(${TRIGGERS})`;
    for (const t of TRIGGERS) {
      const row = triggers.find((r) => r.tgname === t);
      check(Boolean(row && row.tgenabled !== "D"), `trigger ${t} installed and enabled`, row ? `tgenabled=${row.tgenabled}` : "missing");
    }

    for (const table of AUDIT_TABLES) {
      const [p] = await db.$queryRawUnsafe<{ s: boolean; i: boolean; u: boolean; d: boolean; t: boolean; tr: boolean }[]>(
        `SELECT has_table_privilege('"${table}"','SELECT') s, has_table_privilege('"${table}"','INSERT') i, has_table_privilege('"${table}"','UPDATE') u,
                has_table_privilege('"${table}"','DELETE') d, has_table_privilege('"${table}"','TRUNCATE') t, has_table_privilege('"${table}"','TRIGGER') tr`,
      );
      check(p!.s && p!.i, `${table}: SELECT and INSERT granted`);
      check(!p!.u && !p!.d && !p!.t && !p!.tr, `${table}: no UPDATE / DELETE / TRUNCATE / TRIGGER privilege`);
      await refused(`${table}: UPDATE refused`, `UPDATE "${table}" SET "createdAt" = "createdAt"`);
      await refused(`${table}: DELETE refused`, `DELETE FROM "${table}"`);
      await refused(`${table}: TRUNCATE refused`, `TRUNCATE "${table}"`);
      await refused(`${table}: cannot DISABLE TRIGGER`, `ALTER TABLE "${table}" DISABLE TRIGGER ALL`);
    }
    await refused("cannot SET session_replication_role = replica (would skip triggers)", "SET LOCAL session_replication_role = replica");
    await refused("cannot DROP the append-only trigger function", "DROP FUNCTION audit_log_append_only() CASCADE", ["42501", "2BP01"]);

    const insertCode = await probe(`INSERT INTO "AuditLog" (id, action, entity, details) VALUES (gen_random_uuid()::text, 'OPS_VERIFY_DB_PROBE', 'OPS_VERIFY_DB', '{}')`);
    check(insertCode === null, "AuditLog: INSERT works (rolled back)", insertCode ? `failed (${insertCode})` : undefined);

    // Everything else the app touches must stay fully writable, or features break at runtime.
    const tables = await db.$queryRaw<{ table: string; s: boolean; i: boolean; u: boolean; d: boolean }[]>`
      SELECT tablename AS "table",
             has_table_privilege(format('%I.%I', schemaname, tablename), 'SELECT') s, has_table_privilege(format('%I.%I', schemaname, tablename), 'INSERT') i,
             has_table_privilege(format('%I.%I', schemaname, tablename), 'UPDATE') u, has_table_privilege(format('%I.%I', schemaname, tablename), 'DELETE') d
      FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('AuditLog', 'PlatformAuditLog', '_prisma_migrations') ORDER BY 1`;
    const broken = tables.filter((t) => !(t.s && t.i && t.u && t.d)).map((t) => t.table);
    check(broken.length === 0, `read/write on all ${tables.length} business tables`, broken.length ? `missing on: ${broken.join(", ")}` : undefined);
    const seqs = await db.$queryRaw<{ seq: string }[]>`SELECT sequencename AS seq FROM pg_sequences WHERE schemaname = 'public' AND NOT has_sequence_privilege(format('%I.%I', schemaname, sequencename), 'USAGE')`;
    check(seqs.length === 0, "USAGE on all sequences", seqs.length ? `missing on: ${seqs.map((s) => s.seq).join(", ")}` : undefined);
    const [mig] = await db.$queryRaw<{ s: boolean; w: boolean }[]>`SELECT has_table_privilege('"_prisma_migrations"', 'SELECT') s, has_table_privilege('"_prisma_migrations"', 'INSERT') OR has_table_privilege('"_prisma_migrations"', 'UPDATE') w`;
    check(mig!.s && !mig!.w, "_prisma_migrations: read-only (health check)");
  } finally {
    await db.$disconnect();
  }

  const width = Math.max(...results.map((r) => r.check.length));
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.check.padEnd(width)}  ${r.detail ?? ""}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? `\n${failed} check(s) failed: the audit trail is NOT tamper-proof or the app lacks a privilege. See deploy/DATABASE_ROLES.md.` : `\nAll ${results.length} checks passed: the runtime role cannot rewrite the audit trail.`);
  return failed ? 1 : 0;
}

main().then((code) => process.exit(code), (error) => { console.error(error); process.exit(1); });
