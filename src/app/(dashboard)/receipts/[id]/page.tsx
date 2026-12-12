import { whatsAppStatus } from "@/backend/whatsapp";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ArrowLeft, CheckCircle2, ExternalLink } from "lucide-react";

import { prisma } from "@/backend/prisma";
import { getCurrentGym } from "@/backend/gym";
import { formatINR } from "@/shared/payments";
import { receiptNumber } from "@/backend/receipt";
import PrintFrameButton from "@/frontend/components/receipts/PrintFrameButton";
import WhatsAppButton from "@/frontend/components/WhatsAppButton";
import { receiptMessageText, waMeLink } from "@/shared/messages";
import { ptPackageLabel } from "@/shared/crm";
import { getAppBaseUrl, publicReceiptUrl } from "@/backend/receipt-link";
import { requirePageCapability } from "@/backend/auth-guard";
import { can } from "@/shared/permissions";
import { shouldMaskPhones } from "@/backend/phone-mask";
import VoidPaymentForm from "@/frontend/components/receipts/VoidPaymentForm";

function shareLink(
  baseUrl: string | null,
  gymName: string,
  p: { id: string; amount: number; member: { fullName: string; phoneNumber: string }; allocations: { membership: { plan: { name: string } | null } }[]; ptPackage: { totalSessions: number; trainer: { name: string } } | null },
): string | null {
  if (!baseUrl) return null;
  let receiptUrl: string;
  try {
    receiptUrl = publicReceiptUrl(baseUrl, p.id);
  } catch {
    return null;
  }
  const text = receiptMessageText({
    memberName: p.member.fullName,
    gymName,
    amount: p.amount,
    planName: p.ptPackage
      ? ptPackageLabel(p.ptPackage.totalSessions, p.ptPackage.trainer.name)
      : (p.allocations[0]?.membership.plan?.name ?? "your membership"),
    receiptUrl,
  });
  return waMeLink(p.member.phoneNumber, text);
}

export default async function ReceiptPreviewPage({ params, searchParams }: PageProps<"/receipts/[id]">) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const { id } = await params;
  const justRecorded = (await searchParams).recorded === "1";
  const gym = await getCurrentGym();
  const isMasked = await shouldMaskPhones(gym.id, ctx);

  const payment = await prisma.payment.findFirst({
    where: { id, gymId: gym.id },
    select: {
      id: true,
      amount: true,
      memberId: true,
      isReversed: true,
      reversalReason: true,
      member: { select: { fullName: true, phoneNumber: true } },
      allocations: { take: 1, select: { membership: { select: { plan: { select: { name: true } } } } } },
        ptPackage: { select: { totalSessions: true, trainer: { select: { name: true } } } },
    },
  });
  if (!payment) notFound();

  const frameId = `receipt-${payment.id}`;
  const whatsappHref = payment.isReversed || isMasked ? null : shareLink(await getAppBaseUrl(), gym.name, payment);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link prefetch={false}
            href={`/members/${payment.memberId}`}
            className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-cyan-400"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> {payment.member.fullName}
          </Link>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{receiptNumber(payment.id)}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {!payment.isReversed && <WhatsAppButton href={whatsappHref} label="Share to WhatsApp" size="md" />}
          <a
            href={`/api/receipts/${payment.id}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-700 px-4 text-sm font-medium text-slate-300 transition-colors hover:bg-slate-800"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" /> Open
          </a>
          <PrintFrameButton frameId={frameId} />
        </div>
      </div>

      {justRecorded && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          Payment of {formatINR(payment.amount)} recorded. {!whatsAppStatus().simulated ? "A WhatsApp receipt has been queued for the member — you can also print or share it below." : "Automatic WhatsApp is not set up, so share or print the receipt below."}
        </div>
      )}

      {payment.isReversed && (
        <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          This payment was cancelled{payment.reversalReason ? `: ${payment.reversalReason}` : "."} It no longer counts towards balances or reports.
        </div>
      )}
      {!payment.isReversed && can(ctx, "finance.view") && <VoidPaymentForm paymentId={payment.id} />}

      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-white shadow-[0_30px_60px_-20px_rgb(0_0_0/0.7)]">
        <iframe
          id={frameId}
          src={`/api/receipts/${payment.id}?embed=1`}
          title={`Receipt ${receiptNumber(payment.id)}`}
          className="h-[1100px] w-full border-0 bg-white"
        />
      </div>
    </div>
  );
}
