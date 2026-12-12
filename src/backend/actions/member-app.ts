"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { normalizeIndianPhone } from "@/shared/phone";
import { sendOtpWhatsApp } from "@/backend/whatsapp";
import { requestIp } from "@/backend/devices";
import { hitRateLimit } from "@/backend/rate-limit";
import { log } from "@/backend/logger";
import { isFeatureEnabled } from "@/backend/feature-flags";
import { prisma } from "@/backend/prisma";
import { runInCompany } from "@/backend/tenancy/context";
import { locate } from "@/backend/tenancy/registry";
import {
  createMemberSession,
  destroyMemberSession,
  issueOtp,
  membersByPhone,
  signAccountPick,
  verifyAccountPick,
  verifyOtp,
} from "@/backend/member-auth";

export interface MemberLoginState {
  step: "phone" | "code" | "pick";
  phone?: string;
  error?: string;
  info?: string;
  choices?: { token: string; label: string; sub: string }[];
}

const WINDOW_MS = 10 * 60_000;

/** Shared (Postgres) throttle per trusted client IP; the DB also limits OTPs per phone. */
async function throttled(scope: string, limit: number): Promise<boolean> {
  const ip = requestIp(await headers());
  if (!ip) return false;
  return (await hitRateLimit(`member:${scope}:${ip}`, limit, WINDOW_MS)).limited;
}

export async function requestMemberOtp(_prev: MemberLoginState, fd: FormData): Promise<MemberLoginState> {
  const raw = fd.get("phone");
  const phone = normalizeIndianPhone(typeof raw === "string" ? raw : "");
  if (!phone) return { step: "phone", error: "Enter your 10-digit mobile number." };
  if (await throttled("otp", 10)) return { step: "phone", error: "Too many attempts. Please try again in a few minutes." };

  // Same response whether or not the number is registered (no member enumeration).
  const info = "If this number is registered with your gym, a 6-digit code is on its way on WhatsApp.";
  const members = await membersByPhone(phone.national);
  if (members.length) {
    const enabled = await runInCompany(members[0]!.company, () => isFeatureEnabled(members[0]!.gymId, "member_app_otp"));
    if (!enabled) return { step: "phone", error: "Member portal is not enabled for your gym." };
    const issued = await issueOtp(phone.national);
    if (!issued.ok) return { step: "code", phone: phone.national, error: "Too many codes requested. Wait 15 minutes, then try again." };
    const sent = await sendOtpWhatsApp(phone.e164, issued.code, members[0]!.gym.name);
    // Never log the code itself — only that delivery did not happen.
    if (!sent.ok) log.warn("member-app.requestMemberOtp", "OTP not delivered", { status: sent.status, provider: sent.provider });
  }
  return { step: "code", phone: phone.national, info };
}

export async function verifyMemberOtp(_prev: MemberLoginState, fd: FormData): Promise<MemberLoginState> {
  const phone = String(fd.get("phone") ?? "");
  const code = String(fd.get("code") ?? "").replace(/\D/g, "");
  if (!/^\d{10}$/.test(phone)) return { step: "phone", error: "Start again with your mobile number." };
  if (!/^\d{6}$/.test(code)) return { step: "code", phone, error: "Enter the 6-digit code." };
  if ((await throttled("verify", 20)) || (await hitRateLimit(`member:verify:phone:${phone}`, 10, WINDOW_MS)).limited) return { step: "code", phone, error: "Too many attempts. Please try again later." };

  if (!(await verifyOtp(phone, code))) return { step: "code", phone, error: "That code is incorrect or has expired." };

  const allMembers = await membersByPhone(phone);
  const members = [];
  for (const m of allMembers) {
    if (await runInCompany(m.company, () => isFeatureEnabled(m.gymId, "member_app_otp"))) {
      members.push(m);
    }
  }
  if (members.length === 0) {
    return {
      step: "phone",
      error: allMembers.length > 0 ? "Member portal is not enabled for your gym." : "No active membership found for this number.",
    };
  }
  if (members.length === 1) {
    await createMemberSession(members[0]!.id);
    redirect("/m");
  }
  return {
    step: "pick",
    phone,
    choices: members.map((m) => ({
      token: signAccountPick(m.id),
      label: m.gym.name,
      sub: `${m.fullName} · ${m.memberId}${m.gym.branchCode ? ` · ${m.gym.branchCode}` : ""}`,
    })),
  };
}

/** After OTP, when one phone has memberships at several gyms. */
export async function pickMemberAccount(token: string): Promise<void> {
  const memberId = verifyAccountPick(token);
  if (!memberId) redirect("/m/login?expired=1");
  const allowed = await runInCompany(await locate("Member", "id", memberId), async () => {
    const member = await prisma.member.findUnique({ where: { id: memberId }, select: { gymId: true } });
    return !!member && (await isFeatureEnabled(member.gymId, "member_app_otp"));
  });
  if (!allowed) redirect("/m/login?expired=1");
  await createMemberSession(memberId);
  redirect("/m");
}

export async function memberLogout(): Promise<void> {
  await destroyMemberSession();
  redirect("/m/login");
}
