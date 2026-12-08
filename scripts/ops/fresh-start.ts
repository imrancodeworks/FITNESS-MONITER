/**
 * Fresh start: deletes ALL CRM data (gyms, members, payments, attendance, leads, audit trail, ...)
 * so the product can begin clean manual testing or go live. The schema, the migration history and,
 * unless --all is given, the platform operators (Super-Admin logins, passkeys) and plan rules stay.
 *
 *   npm run ops:fresh-start                                  # dry run: shows what would be deleted
 *   npm run ops:fresh-start -- --confirm=fitness_db          # deletes (local database)
 *   npm run ops:fresh-start -- --confirm=fitness_db --i-have-a-backup   # required for a non-local host
 *   add --all to delete the platform operators and plan rules as well
 *
 * Safety:
 *  - Dry run unless --confirm names the exact database. A remote host also needs --i-have-a-backup.
 *  - Refuses while anything else is connected (stop the web server, jobs and monitor first).
 *  - One transaction: either everything is deleted or nothing is. The append-only audit triggers are
 *    switched off only inside that transaction, switched back on, and checked before it commits.
 *  - Needs the table OWNER's URL (load /etc/gym-crm/migrate.env in production). The app's restricted
 *    role (gymcrm_app) is refused by PostgreSQL by design - it must never be able to wipe the trail.
 *
 * Afterwards: npm run platform:create-admin (if --all) and npm run tenant:create for the first gym.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

/** Never deleted: the migration ledger (deleting it would make Prisma re-apply every migration). */
const ALWAYS_KEEP = ["_prisma_migrations"];
/** Kept unless --all: who can sign in to the Super-Admin console, and the plan catalogue rules. */
const PLATFORM_TABLES = ["PlatformAdmin", "PlatformAdminPasskey", "PlatformPlanRule"];
const AUDIT_TABLES = ["AuditLog", "PlatformAuditLog"];
const AUDIT_TRIGGERS = ["audit_log_append_only", "audit_log_block_truncate", "platform_audit_log_append_only", "platform_audit_log_block_truncate"];

function parseArgs(argv: string[]) {
  const flags = new Set<string>();
  let confirm: string | null = null;
  for (const arg of argv) {
    const m = /^--confirm=(.+)$/.exec(arg);
    if (m) confirm = m[1]!;
    else if (["--all", "--i-have-a-backup"].includes(arg)) flags.add(arg);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { confirm, all: flags.has("--all"), backupAcknowledged: flags.has("--i-have-a-backup") };
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); return 1; }
  const parsed = new URL(url);
  const host = parsed.hostname;
  const isLocal = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);

  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    const [{ database, role }] = await db.$queryRaw<{ database: string; role: string }[]>`SELECT current_database() AS database, current_user AS role`;
    const tables = (await db.$queryRaw<{ name: string }[]>`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`).map((t) => t.name);
    const keep = new Set([...ALWAYS_KEEP, ...(args.all ? [] : PLATFORM_TABLES)]);
    const wipe = tables.filter((t) => !keep.has(t));

    const counts: { table: string; rows: number }[] = [];
    for (const t of wipe) {
      const [{ n }] = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${quote(t)}`);
      counts.push({ table: t, rows: n });
    }
    const total = counts.reduce((s, c) => s + c.rows, 0);

    console.log(`Database: ${database} on ${host} (connected as ${role})`);
    console.log(`Will delete ${total} rows from ${wipe.length} tables:`);
    for (const c of counts.filter((c) => c.rows > 0)) console.log(`  ${c.table.padEnd(26)} ${c.rows}`);
    console.log(`Kept: ${[...keep].filter((t) => tables.includes(t)).join(", ")}`);

    if (args.confirm === null) {
      console.log(`\nDRY RUN - nothing was deleted. To delete, re-run with --confirm=${database}${isLocal ? "" : " --i-have-a-backup"}.`);
      return 0;
    }
    if (args.confirm !== database) {
      console.error(`\nRefused: --confirm=${args.confirm} does not match the database name "${database}".`);
      return 1;
    }
    if (!isLocal && !args.backupAcknowledged) {
      console.error("\nRefused: this is not a local database. Take a backup (deploy/backup-db.sh), copy it off the host, then add --i-have-a-backup.");
      return 1;
    }
    const others = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`;
    if (others[0]!.n > 0) {
      console.error(`\nRefused: ${others[0]!.n} other connection(s) to ${database} are open. Stop the web server, scheduled jobs and monitor, then re-run.`);
      return 1;
    }

    await db.$transaction(async (tx) => {
      // The audit tables are append-only by trigger; only the owner can lift that, and only here.
      for (const t of AUDIT_TABLES.filter((t) => wipe.includes(t))) await tx.$executeRawUnsafe(`ALTER TABLE ${quote(t)} DISABLE TRIGGER USER`);
      // No CASCADE: if a kept table still referenced a deleted one, PostgreSQL refuses instead of
      // silently emptying the kept table too.
      await tx.$executeRawUnsafe(`TRUNCATE ${wipe.map(quote).join(", ")} RESTART IDENTITY`);
      for (const t of AUDIT_TABLES.filter((t) => wipe.includes(t))) await tx.$executeRawUnsafe(`ALTER TABLE ${quote(t)} ENABLE TRIGGER USER`);
      const enabled = await tx.$queryRaw<{ tgname: string }[]>`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D' AND tgname = ANY(${AUDIT_TRIGGERS})`;
      if (enabled.length !== AUDIT_TRIGGERS.length) throw new Error("Audit triggers are not all enabled again - rolling back.");
    }, { timeout: 120_000 });

    const left = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT (${wipe.map((t) => `(SELECT count(*) FROM ${quote(t)})`).join(" + ")})::int AS n`);
    console.log(`\nDone: deleted ${total} rows; ${left[0]!.n} rows remain in the wiped tables. Audit triggers are enabled.`);
    console.log(args.all
      ? "Next: npm run platform:create-admin -- --email=... --name=...   then   npm run tenant:create -- --name=... --slug=... --owner-email=... --owner-name=... --tier=..."
      : "Next: npm run tenant:create -- --name=... --slug=... --owner-email=... --owner-name=... --tier=...   (Super-Admin logins were kept)");
    return 0;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/must be owner|permission denied/i.test(msg)) {
      console.error("\nRefused by PostgreSQL: this role does not own the tables. Run with the owner's URL (production: load /etc/gym-crm/migrate.env). Nothing was deleted.");
    } else {
      console.error(`\nFailed - nothing was deleted (the transaction rolled back): ${msg}`);
    }
    return 1;
  } finally {
    await db.$disconnect();
  }
}

main().then((code) => process.exit(code), (error) => { console.error(error); process.exit(1); });
