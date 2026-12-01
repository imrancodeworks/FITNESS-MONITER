import { notFound } from "next/navigation";
import { requirePageCapability } from "@/lib/auth-guard";
import { getCurrentGym } from "@/lib/gym";
import { requireFeatureForPage } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import Counter from "@/components/pos/Counter";

export default async function PosPage() {
 const ctx=await requirePageCapability("desk.operate");const gym=await getCurrentGym();await requireFeatureForPage(gym.id,"micro_pos");
 const [items,sales]=await Promise.all([prisma.posItem.findMany({where:{gymId:gym.id,isActive:true},orderBy:{name:"asc"},take:100,select:{id:true,name:true,category:true,unitPrice:true}}),prisma.posSale.findMany({where:{gymId:gym.id},orderBy:{soldAt:"desc"},take:25,select:{id:true,itemName:true,quantity:true,totalAmount:true,paymentMode:true,soldAt:true,isReversed:true}})]);
 return <main className="mx-auto max-w-5xl space-y-5 p-6"><h1 className="text-2xl font-bold">Counter POS</h1><p className="text-sm text-zinc-500">Tap an item to record a sale. Totals are calculated from the gym catalog.</p><Counter items={items} sales={sales} manager={can(ctx.role,"finance.view")}/></main>;
}
