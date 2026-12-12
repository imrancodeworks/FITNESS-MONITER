import { controlDb } from "@/backend/prisma";
import { companySchemasEnabled, currentCompany } from "@/backend/tenancy/context";

/** The company schema a login email belongs to, or null for the shared schema. */
export async function companyForEmail(email: string): Promise<string | null> {
  if (!companySchemasEnabled()) return null;
  return (await controlDb.companyLogin.findUnique({ where: { email } }))?.companySchema ?? null;
}

/**
 * Emails sign in from one page, so each must be unique across every company.
 * Claims one for the current company; returns an undo for when creating the account then fails.
 */
export async function claimLoginEmail(email: string, schema?: string): Promise<() => Promise<void>> {
  if (!companySchemasEnabled()) return async () => {};
  const companySchema = schema ?? (await currentCompany());
  if (!companySchema) {
    if (await companyForEmail(email)) throw new Error("That email is already in use.");
    return async () => {};
  }
  if (await controlDb.user.findUnique({ where: { email }, select: { id: true } })) throw new Error("That email is already in use.");
  await controlDb.companyLogin.create({ data: { email, companySchema } });
  return async () => { await controlDb.companyLogin.deleteMany({ where: { email, companySchema } }); };
}
