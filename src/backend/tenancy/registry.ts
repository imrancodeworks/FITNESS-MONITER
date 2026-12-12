import { Prisma } from "@prisma/client";
import { controlDb } from "@/backend/prisma";
import { companySchemasEnabled, isCompanySchema, runInCompany } from "@/backend/tenancy/context";
import { log } from "@/backend/logger";

/** Every company in use, oldest first. */
export async function companySchemas(): Promise<string[]> {
  if (!companySchemasEnabled()) return [];
  const rows = await controlDb.company.findMany({ where: { claimedAt: { not: null }, retiredAt: null }, orderBy: { createdAt: "asc" }, select: { schema: true } });
  return rows.map((row) => row.schema).filter(isCompanySchema);
}

/**
 * One SELECT per company (and the shared schema), run as a single query on one connection.
 * `select` gets a function naming a table in that schema.
 */
export async function acrossCompanies<T>(select: (table: (name: string) => Prisma.Sql, companySchema: string | null) => Prisma.Sql): Promise<T[]> {
  const parts = [null, ...(await companySchemas())].map((schema) => {
    const table = (name: string) => Prisma.raw(`"${schema ?? "public"}"."${name}"`);
    return Prisma.sql`(${select(table, schema)})`;
  });
  return controlDb.$queryRaw<T[]>(Prisma.join(parts, " UNION ALL "));
}

const SEARCHABLE = {
  Gym: ["id", "slug"], Organization: ["id"], Member: ["id"], Membership: ["id"], Payment: ["id"], BiometricDevice: ["serialNumber"],
} as const;

const located = new Map<string, { company: string; at: number }>();

/** Which company holds this row; null when it is in the shared schema or nowhere. */
export async function locate<T extends keyof typeof SEARCHABLE>(table: T, column: (typeof SEARCHABLE)[T][number], value: string): Promise<string | null> {
  if (!companySchemasEnabled() || !value) return null;
  if (!(SEARCHABLE[table] as readonly string[]).includes(column)) throw new Error("Unsupported lookup.");
  // Door devices and links ask again and again; a few seconds of memory saves searching every company each time.
  const key = `${table}.${column}=${value}`;
  const cached = located.get(key);
  if (cached && Date.now() - cached.at < 5_000) return cached.company;
  const rows = await acrossCompanies<{ company: string | null }>((from, schema) =>
    Prisma.sql`SELECT ${schema}::text AS company FROM ${from(table)} WHERE ${Prisma.raw(`"${column}"`)} = ${value} LIMIT 1`);
  const company = rows.find((row) => row.company)?.company ?? null;
  if (located.size > 5_000) located.clear();
  if (company) located.set(key, { company, at: Date.now() });
  return company;
}

/** Runs `fn` in the company that holds this gym. */
export async function inGymCompany<T>(gymId: string, fn: () => Promise<T>): Promise<T> {
  return companySchemasEnabled() ? runInCompany(await locate("Gym", "id", gymId), fn) : fn();
}

/** Runs `fn` once for the shared schema and once for every company. */
export async function forEachCompany<T>(fn: () => Promise<T>): Promise<T[]> {
  const results: T[] = [];
  for (const schema of [null, ...(await companySchemas())]) results.push(await runInCompany(schema, fn));
  return results;
}

let known = { at: 0, set: new Set<string>() };
/** A signed-in session may name a company that has since been merged away. */
export async function isActiveCompany(schema: string): Promise<boolean> {
  if (!known.set.has(schema) || Date.now() - known.at > 5_000) known = { at: Date.now(), set: new Set(await companySchemas()) };
  return known.set.has(schema);
}

/** Drops remembered locations, after rows have moved from one company to another. */
export function forgetLocations(): void {
  located.clear();
  known = { at: 0, set: new Set() };
}

/** Takes a prepared schema; creates one now if none is waiting (needs a database user that may create schemas). */
export async function claimCompanySchema(): Promise<string> {
  const taken = await controlDb.$queryRaw<{ schema: string }[]>`
    UPDATE "Company" SET "claimedAt" = now() WHERE "schema" = (
      SELECT "schema" FROM "Company" WHERE "claimedAt" IS NULL AND "retiredAt" IS NULL ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING "schema"`;
  if (taken[0]) return taken[0].schema;
  const { createCompanySchema } = await import("@/backend/tenancy/provision");
  try {
    const schema = await createCompanySchema();
    await controlDb.company.update({ where: { schema }, data: { claimedAt: new Date() } });
    return schema;
  } catch (err) {
    log.error("tenancy", "could not create a company schema on demand", err);
    throw Object.assign(new Error("No prepared company space is left. Run `npm run company:prepare` on the server, then try again."), { status: 503 });
  }
}

/** Puts an unused schema back after the company could not be created in it. */
export async function releaseCompanySchema(schema: string): Promise<void> {
  await controlDb.company.updateMany({ where: { schema }, data: { claimedAt: null } });
}
