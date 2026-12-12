import Link from "next/link";
import { IndianRupee } from "lucide-react";
import { formatINR } from "@/shared/payments";

/**
 * Entry point to the desk collection flow (UPI QR, split payments, UTR capture).
 * Kept under its original name so existing imports keep working.
 */
export default function RecordPaymentForm({
  membershipId,
  balance,
}: {
  membershipId: string;
  memberId?: string;
  balance: number;
}) {
  return (
    <div className="mt-4 border-t border-border pt-4">
      <Link prefetch={false}
        href={`/payments/new?membershipId=${encodeURIComponent(membershipId)}`}
        className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
      >
        <IndianRupee className="h-4 w-4" aria-hidden="true" />
        Collect {formatINR(balance)}
      </Link>
    </div>
  );
}
