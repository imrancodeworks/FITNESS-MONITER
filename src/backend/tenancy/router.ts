import type { PrismaClient } from "@prisma/client";
import { currentCompany } from "@/backend/tenancy/context";
import { withCompanyClient } from "@/backend/tenancy/client";

/** Platform-wide tables. These are always read and written in the shared schema. */
const SHARED_MODELS = new Set(["platformAdmin", "platformAdminPasskey", "platformPlanRule", "platformAuditLog", "rateLimit", "jobRun", "companyLogin", "company", "memberOtp"]);
type Call = (...args: unknown[]) => unknown;

/**
 * A Prisma client that sends each query to the current company's schema.
 * Calls become ordinary promises, so use `$transaction(async (tx) => …)`, not the array form.
 */
export function routedClient(shared: PrismaClient): PrismaClient {
  const onTarget = async <T>(work: (client: PrismaClient) => PromiseLike<T>): Promise<T> => {
    const schema = await currentCompany();
    return schema ? withCompanyClient(schema, work) : await work(shared);
  };
  return new Proxy(shared, {
    get(_, property) {
      const value = Reflect.get(shared, property) as unknown;
      if (typeof property !== "string" || SHARED_MODELS.has(property) || property === "$disconnect" || property === "$connect") {
        return typeof value === "function" ? value.bind(shared) : value;
      }
      if (typeof value === "function") {
        return (...args: unknown[]) => onTarget((client) => (Reflect.get(client, property) as Call).apply(client, args) as PromiseLike<unknown>);
      }
      if (!value || typeof value !== "object") return value;
      return new Proxy(value, {
        get(delegate, operation) {
          const method = Reflect.get(delegate, operation) as unknown;
          if (typeof method !== "function") return method;
          return (...args: unknown[]) => onTarget((client) => (Reflect.get(client, property) as Record<string | symbol, Call>)[operation]!(...args) as PromiseLike<unknown>);
        },
      });
    },
  });
}
