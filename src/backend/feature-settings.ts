import type { Prisma, PrismaClient } from "@prisma/client";
import { writeAudit } from "@/backend/audit";
import { getGymSettings, setGymSetting, type SettingKey } from "@/backend/gym-settings";
import { isFeatureEntitled } from "@/backend/entitlements";
import { FEATURE_FLAGS } from "@/shared/plan-catalog";
import { prisma } from "@/backend/prisma";

type Db = PrismaClient | Prisma.TransactionClient;
type Actor = { userId: string; role: string };

async function inTransaction<T>(db: Db, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return db === prisma ? prisma.$transaction(work) : work(db as Prisma.TransactionClient);
}

/** Shared server-side Settings gate. The action supplies only authenticated context and its session gym. */
export async function applyFeatureSettings(ctx: Actor, gymId: string, formData: FormData, db: Db = prisma): Promise<void> {
  const inputName = (key: string) => key === "phone_masking" ? "mask_member_phones_for_staff" : key;
  const requested = FEATURE_FLAGS.filter((key) => formData.get(inputName(key)) === "true");
  const entitlement = await Promise.all(requested.map(async (key) => [key, await isFeatureEntitled(gymId, key, db)] as const));
  const unauthorized = entitlement.filter(([, allowed]) => !allowed).map(([key]) => key);
  if (unauthorized.length) {
    await inTransaction(db, (tx) => writeAudit(tx, {
      gymId,
      action: "UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT",
      actor: { userId: ctx.userId, role: ctx.role },
      entity: "Setting",
      entityId: gymId,
      details: { attemptedFeatures: unauthorized },
    }));
    throw new Error(`UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT: upgrade this gym plan or request an administrator override (${unauthorized.join(", ")}).`);
  }

  const entitled = new Set((await Promise.all(FEATURE_FLAGS.map(async (key) => await isFeatureEntitled(gymId, key, db) ? key : null))).filter((key): key is typeof FEATURE_FLAGS[number] => key !== null));
  const entries: Partial<Record<SettingKey, string>> = {};
  for (const key of FEATURE_FLAGS) {
    if (!entitled.has(key)) continue;
    entries[inputName(key) as SettingKey] = formData.get(inputName(key)) === "true" ? "true" : "false";
    if (key === "phone_masking") entries.phone_masking = entries.mask_member_phones_for_staff; // keep the legacy row in step
  }
  await inTransaction(db, async (tx) => {
    const current = await getGymSettings(gymId, tx);
    const before: Record<string, string | null> = {};
    for (const [key, value] of Object.entries(entries) as [SettingKey, string][]) {
      before[key] = current[key] ?? null;
      await setGymSetting(tx, gymId, key, value);
    }
    await writeAudit(tx, { gymId, action: "FEATURE_FLAGS_UPDATED", actor: { userId: ctx.userId, role: ctx.role }, entity: "Setting", entityId: gymId, before, after: entries });
  });
}
