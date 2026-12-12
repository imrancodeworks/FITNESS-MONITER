import { randomInt } from "node:crypto";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/backend/prisma";
import { companySchemasEnabled, isCompanySchema, runInCompany } from "@/backend/tenancy/context";
import { acrossCompanies, locate } from "@/backend/tenancy/registry";
import { Prisma } from "@prisma/client";
import { derivedKey, hmac, safeEqual, signExpiring, verifyExpiring } from "@/backend/signing";

/**
 * Member-app (PWA) authentication — entirely separate from staff sessions:
 * its own cookie, and JWTs signed with a key derived for this purpose only,
 * so a member token can never be replayed as a staff session.
 */

export const MEMBER_COOKIE = "member_session";
const MEMBER_SESSION_DAYS = 30;
const AUDIENCE = "member-app";

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_SENDS_PER_WINDOW = 3;
const OTP_WINDOW_MS = 15 * 60 * 1000;

/** Rotating member pass shown as a QR on the digital card. */
export const MEMBER_PASS_ROTATE_MS = 30_000;
/** Staff-shared magic link validity. */
export const MEMBER_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// ─── Session ────────────────────────────────────────────────

export async function createMemberSession(memberId: string): Promise<void> {
  const company = await locate("Member", "id", memberId);
  const token = await new SignJWT({ mid: memberId, ...(company ? { c: company } : {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${MEMBER_SESSION_DAYS}d`)
    .sign(derivedKey("member-session"));
  (await cookies()).set(MEMBER_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MEMBER_SESSION_DAYS * 24 * 60 * 60,
  });
}

async function memberClaims() {
  const token = (await cookies()).get(MEMBER_COOKIE)?.value;
  if (!token) return null;
  try {
    return (await jwtVerify(token, derivedKey("member-session"), { audience: AUDIENCE, algorithms: ["HS256"] })).payload;
  } catch {
    return null;
  }
}

/** The company the signed-in member belongs to (TENANT_SCHEMAS). */
export async function getMemberSessionCompany(): Promise<string | null> {
  const company = (await memberClaims())?.c;
  return isCompanySchema(company) ? company : null;
}

/** The signed-in member's id, or null. */
export async function getMemberSessionId(): Promise<string | null> {
  const mid = (await memberClaims())?.mid;
  return typeof mid === "string" ? mid : null;
}

export async function destroyMemberSession(): Promise<void> {
  (await cookies()).delete(MEMBER_COOKIE);
}

// ─── OTP ────────────────────────────────────────────────────

function hashOtp(phone: string, code: string): string {
  return hmac("member-otp", `${phone}:${code}`);
}

/** Members (any gym) whose phone matches this 10-digit national number. */
export async function membersByPhone(national: string) {
  if (!companySchemasEnabled()) return (await membersHere(national)).map((m) => ({ ...m, company: null as string | null }));
  const hits = await acrossCompanies<{ company: string | null }>((from, schema) => Prisma.sql`
    SELECT ${schema}::text AS company FROM ${from("Member")}
    WHERE NOT "isArchived" AND RIGHT(REGEXP_REPLACE("phoneNumber", '[^0-9]', '', 'g'), 10) = ${national} LIMIT 1`);
  const found = [];
  for (const { company } of hits) {
    found.push(...(await runInCompany(company, async () => (await membersHere(national)).map((m) => ({ ...m, company })))));
  }
  return found.slice(0, 10);
}

async function membersHere(national: string) {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Member"
    WHERE NOT "isArchived" AND RIGHT(REGEXP_REPLACE("phoneNumber", '[^0-9]', '', 'g'), 10) = ${national}
    LIMIT 10`;
  if (!rows.length) return [];
  return prisma.member.findMany({
    where: { id: { in: rows.map((r) => r.id) } },
    select: { id: true, fullName: true, memberId: true, gymId: true, gym: { select: { id: true, name: true, branchCode: true } } },
  });
}

export type OtpIssue = { ok: true; code: string } | { ok: false; reason: "rate_limited" };

/** Creates a 6-digit OTP for a phone (rate-limited). The caller delivers it. */
export async function issueOtp(national: string): Promise<OtpIssue> {
  const since = new Date(Date.now() - OTP_WINDOW_MS);
  const recent = await prisma.memberOtp.count({ where: { phone: national, createdAt: { gte: since } } });
  if (recent >= OTP_SENDS_PER_WINDOW) return { ok: false, reason: "rate_limited" };

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await prisma.memberOtp.create({
    data: { phone: national, codeHash: hashOtp(national, code), expiresAt: new Date(Date.now() + OTP_TTL_MS) },
  });
  return { ok: true, code };
}

/** Verifies the latest live OTP for a phone; consumes it on success. */
export async function verifyOtp(national: string, code: string): Promise<boolean> {
  const otp = await prisma.memberOtp.findFirst({
    where: { phone: national, consumedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!otp) return false;
  // Claim an attempt atomically BEFORE comparing, so parallel requests can
  // never get more than OTP_MAX_ATTEMPTS guesses at one code.
  const claimed = await prisma.memberOtp.updateMany({
    where: { id: otp.id, attempts: { lt: OTP_MAX_ATTEMPTS }, consumedAt: null },
    data: { attempts: { increment: 1 } },
  });
  if (claimed.count !== 1) return false;
  if (!safeEqual(otp.codeHash, hashOtp(national, code))) return false;
  // Conditional update: a code can be consumed only once even under races.
  const consumed = await prisma.memberOtp.updateMany({
    where: { id: otp.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  return consumed.count === 1;
}

/** Short-lived token to pick an account after OTP when one phone has several memberships. */
export function signAccountPick(memberId: string): string {
  return signExpiring("member-pick", memberId, 10 * 60 * 1000);
}

export function verifyAccountPick(token: string): string | null {
  return verifyExpiring("member-pick", token);
}

// ─── Magic link & member pass ───────────────────────────────

export function signMemberLink(memberId: string): string {
  return signExpiring("member-link", memberId, MEMBER_LINK_TTL_MS);
}

export function verifyMemberLink(token: string): string | null {
  return verifyExpiring("member-link", token);
}

/** Rotating pass: "MP1.<memberId>.<window>.<sig>" — a screenshot stops working within a minute. */
export function memberPassToken(memberId: string, now = Date.now()): { token: string; expiresAt: number } {
  const w = Math.floor(now / MEMBER_PASS_ROTATE_MS);
  return { token: `MP1.${memberId}.${w}.${hmac("member-pass", `${memberId}:${w}`)}`, expiresAt: (w + 1) * MEMBER_PASS_ROTATE_MS };
}

export function verifyMemberPass(token: string, now = Date.now()): string | null {
  const parts = token.trim().split(".");
  if (parts.length !== 4 || parts[0] !== "MP1") return null;
  const [, memberId, wStr, sig] = parts as [string, string, string, string];
  const w = Number(wStr);
  const current = Math.floor(now / MEMBER_PASS_ROTATE_MS);
  if (!Number.isInteger(w) || w > current || w < current - 1) return null;
  return safeEqual(sig, hmac("member-pass", `${memberId}:${w}`)) ? memberId : null;
}

