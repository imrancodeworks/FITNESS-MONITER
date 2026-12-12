import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { controlDb } from "@/backend/prisma";
import { companyUrl } from "@/backend/tenancy/client";
import { isCompanySchema } from "@/backend/tenancy/context";

/** Splits a migration file into statements, leaving quoted text, $$ bodies and comments intact. */
export function splitSql(sql: string): string[] {
  const token = /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^']|'')*'|"(?:[^"]|"")*"|(\$[A-Za-z_]*\$)[\s\S]*?\3)|(;)/g;
  const statements: string[] = [];
  let current = "";
  let last = 0;
  for (const match of sql.matchAll(token)) {
    current += sql.slice(last, match.index) + (match[2] ?? "");
    last = match.index + match[0].length;
    if (match[4]) { statements.push(current); current = ""; }
  }
  statements.push(current + sql.slice(last));
  return statements.map((statement) => statement.trim()).filter(Boolean);
}

/**
 * Creates a company's own copy of every table by replaying the migrations into a new schema, and
 * records them as applied so later releases upgrade it with `npm run db:migrate:companies`.
 * The new schema is registered as prepared, not yet in use.
 */
export async function createCompanySchema(migrationsDir = join(process.cwd(), "prisma", "migrations")): Promise<string> {
  const schema = `co_${randomBytes(8).toString("hex")}`;
  await controlDb.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const db = new PrismaClient({ datasources: { db: { url: companyUrl(schema, 1) } } });
  try {
    await db.$executeRawUnsafe(`CREATE TABLE "_prisma_migrations" ("id" VARCHAR(36) PRIMARY KEY, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ, "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
    for (const name of readdirSync(migrationsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
      const sql = readFileSync(join(migrationsDir, name, "migration.sql"), "utf8");
      for (const statement of splitSql(sql)) await db.$executeRawUnsafe(statement);
      const checksum = createHash("sha256").update(sql).digest("hex");
      await db.$executeRaw`INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count") VALUES (gen_random_uuid()::text, ${checksum}, now(), ${name}, 1)`;
    }
    // An early migration adds a placeholder gym for single-gym installs; a new company must start empty.
    await db.$executeRaw`DELETE FROM "Gym" WHERE "id" = 'default-gym'`;
    await controlDb.company.create({ data: { schema } });
    return schema;
  } catch (err) {
    await dropCompanySchema(schema);
    throw err;
  } finally {
    await db.$disconnect();
  }
}

export async function dropCompanySchema(schema: string): Promise<void> {
  if (!isCompanySchema(schema)) throw new Error("Invalid company schema.");
  await controlDb.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await controlDb.company.deleteMany({ where: { schema } });
}
