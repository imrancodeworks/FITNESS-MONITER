import { AsyncLocalStorage } from "node:async_hooks";

/** One schema per company (a chain and its branches are one company). Off unless TENANT_SCHEMAS=1. */
export const companySchemasEnabled = () => process.env.TENANT_SCHEMAS === "1";

/** Company schema names are generated here and are the only thing ever put into SQL or a connection URL. */
export const isCompanySchema = (value: unknown): value is string => typeof value === "string" && /^co_[a-f0-9]{16}$/.test(value);

const store = new AsyncLocalStorage<{ schema: string | null }>();

/** Runs `fn` against one company (null = the shared schema), whatever the request says. */
export function runInCompany<T>(schema: string | null, fn: () => Promise<T>): Promise<T> {
  if (schema !== null && !isCompanySchema(schema)) throw new Error("Invalid company schema.");
  return store.run({ schema }, fn);
}

/** The company the current work belongs to: an explicit runInCompany, else whatever the request names. */
export async function currentCompany(): Promise<string | null> {
  if (!companySchemasEnabled()) return null;
  const explicit = store.getStore();
  if (explicit) return explicit.schema;
  const { requestCompany } = await import("@/backend/tenancy/request");
  return requestCompany();
}
