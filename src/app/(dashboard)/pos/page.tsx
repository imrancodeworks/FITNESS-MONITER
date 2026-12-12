import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { requireFeatureForPage } from "@/backend/feature-flags";
import { getGymSettings } from "@/backend/gym-settings";
import { prisma } from "@/backend/prisma";
import { can } from "@/shared/permissions";
import Counter from "@/frontend/components/pos/Counter";

export default async function PosPage() {
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  await requireFeatureForPage(gym.id, "micro_pos");
  const canEditItems = can(ctx, "settings.manage");
  const [items, sales, settings] = await Promise.all([
    prisma.posItem.findMany({
      where: { gymId: gym.id, ...(canEditItems ? {} : { isActive: true }) },
      orderBy: { name: "asc" },
      take: 100,
      select: { id: true, name: true, category: true, unitPrice: true, isActive: true },
    }),
    prisma.posSale.findMany({
      where: { gymId: gym.id },
      orderBy: { soldAt: "desc" },
      take: 25,
      select: { id: true, itemName: true, quantity: true, totalAmount: true, paymentMode: true, soldAt: true, isReversed: true, notes: true },
    }),
    getGymSettings(gym.id),
  ]);
  const methods = [
    ...(settings.paymentMethodCash !== "false" ? (["CASH"] as const) : []),
    ...(settings.paymentMethodUPI !== "false" ? (["UPI"] as const) : []),
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Counter POS</h1>
        <p className="mt-1 text-sm text-slate-300">Add items to the cart, choose how the customer paid, then confirm.</p>
      </div>
      <Counter items={items} sales={sales} methods={[...methods]} canVoid={can(ctx, "finance.view")} canEditItems={canEditItems} />
    </div>
  );
}
