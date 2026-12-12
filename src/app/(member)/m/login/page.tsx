import { redirect } from "next/navigation";
import { connection } from "next/server";
import { BadgeCheck } from "lucide-react";
import { getMemberSessionId } from "@/backend/member-auth";
import MemberLoginForm from "@/frontend/components/member/MemberLoginForm";

export const metadata = { title: "Sign in · Member Pass" };

export default async function MemberLoginPage({ searchParams }: PageProps<"/m/login">) {
  await connection();
  const expired = (await searchParams).expired === "1";
  // With ?expired=1 the cookie no longer opens the member home, so sending them back would loop.
  if (!expired && (await getMemberSessionId())) redirect("/m");
  return (
    <div className="mt-8 space-y-6">
      <div className="text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-emerald-500 shadow-[0_0_40px_-6px_rgb(6_182_212/0.7)]">
          <BadgeCheck className="h-8 w-8 text-slate-950" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold text-white">Member Pass</h1>
        <p className="mt-1 text-sm text-slate-400">Your digital gym card, attendance and receipts.</p>
      </div>
      <MemberLoginForm expired={expired} />
    </div>
  );
}
