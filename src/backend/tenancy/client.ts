import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaClient } from "@prisma/client";
import { isCompanySchema } from "@/backend/tenancy/context";

/**
 * Each company needs its own small connection pool. A server process gets a fixed budget of
 * connections for all of them; when it is spent, work waits for a free slot instead of opening
 * more, so adding companies can never exhaust the database.
 */
const POOL_PER_COMPANY = 2;
const WAIT_LIMIT_MS = 20_000;
/** A waiter this old stops the least recently used company taking new work, so it gets a turn. */
const PATIENCE_MS = 250;

function capacity(): number {
  const budget = Number.parseInt(process.env.TENANT_CONNECTIONS_PER_WORKER ?? "", 10) || 30;
  return Math.max(1, Math.floor(budget / POOL_PER_COMPANY));
}

interface Slot { client: PrismaClient; busy: number; retiring: boolean }
/** `slots` are the companies holding connections; `clients` are kept for reuse, since building one is costly. */
interface Pool { slots: Map<string, Slot>; clients: Map<string, PrismaClient>; closing: Set<string>; waiters: (() => void)[] }
const globalForCompanies = global as unknown as { companyPool?: Pool };
const pool: Pool = (globalForCompanies.companyPool ??= { slots: new Map(), clients: new Map(), closing: new Set(), waiters: [] });
/** Companies the current call chain already holds, so nested queries never wait on themselves. */
const holding = new AsyncLocalStorage<Set<string>>();

export function companyUrl(schema: string, connections = POOL_PER_COMPANY): string {
  if (!isCompanySchema(schema)) throw new Error("Invalid company schema.");
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("schema", schema);
  url.searchParams.set("connection_limit", String(connections));
  return url.toString();
}

const wake = () => pool.waiters.splice(0).forEach((resume) => resume());

async function close(schema: string, slot: Slot) {
  pool.slots.delete(schema);
  pool.closing.add(schema);
  try {
    await slot.client.$disconnect(); // it reconnects on its next query
  } finally {
    pool.closing.delete(schema);
    wake();
  }
}

function clientFor(schema: string): PrismaClient {
  let client = pool.clients.get(schema);
  if (!client) {
    client = new PrismaClient({ datasources: { db: { url: companyUrl(schema) } }, log: ["warn", "error"], transactionOptions: { maxWait: 8_000, timeout: 15_000 } });
    pool.clients.set(schema, client);
  }
  return client;
}

async function acquire(schema: string): Promise<Slot> {
  const nested = holding.getStore()?.has(schema) ?? false;
  const started = Date.now();
  for (;;) {
    const slot = pool.slots.get(schema);
    if (slot && (!slot.retiring || nested)) {
      pool.slots.delete(schema);
      pool.slots.set(schema, slot); // most recently used goes last
      slot.busy++;
      return slot;
    }
    if (!slot && !pool.closing.has(schema)) {
      if (pool.slots.size + pool.closing.size < capacity()) {
        const created = { client: clientFor(schema), busy: 1, retiring: false };
        pool.slots.set(schema, created);
        return created;
      }
      const idle = [...pool.slots].find(([, other]) => !other.busy);
      if (idle) {
        await close(...idle);
        continue;
      }
      if (Date.now() - started > PATIENCE_MS && ![...pool.slots.values()].some((other) => other.retiring)) {
        const oldest = pool.slots.values().next().value;
        if (oldest) oldest.retiring = true;
      }
    }
    if (Date.now() - started > WAIT_LIMIT_MS) throw new Error("The server is busy. Please try again in a moment.");
    await new Promise<void>((resume) => {
      const timer = setTimeout(resume, 100);
      pool.waiters.push(() => { clearTimeout(timer); resume(); });
    });
  }
}

/** Runs one query or transaction on a company's connections. */
export async function withCompanyClient<T>(schema: string, work: (client: PrismaClient) => PromiseLike<T>): Promise<T> {
  const slot = await acquire(schema);
  const held = new Set(holding.getStore());
  held.add(schema);
  try {
    return await holding.run(held, async () => await work(slot.client));
  } finally {
    slot.busy--;
    if (!slot.busy && slot.retiring) void close(schema, slot);
    else wake();
  }
}
