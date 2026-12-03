import { notFound } from "next/navigation";
import { connection } from "next/server";
import { requirePageCapability } from "@/lib/auth-guard";
import { getCurrentGym } from "@/lib/gym";
import { prisma } from "@/lib/prisma";
import { shouldMaskPhones } from "@/lib/phone-mask";
import EditMemberForm from "@/components/members/EditMemberForm";

export const metadata = { title: "Edit member" };

export default async function EditMemberPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const { id } = await params;
  const [member, masked] = await Promise.all([
    prisma.member.findFirst({ where: { id, gymId: gym.id, isArchived: false }, select: { id: true, memberId: true, fullName: true, phoneNumber: true, emailAddress: true, address: true, notes: true } }),
    shouldMaskPhones(gym.id, ctx.role),
  ]);
  if (!member) notFound();
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Edit member</h1>
      <EditMemberForm member={{ ...member, phoneNumber: masked ? "" : member.phoneNumber }} phoneLocked={masked} />
    </div>
  );
}
