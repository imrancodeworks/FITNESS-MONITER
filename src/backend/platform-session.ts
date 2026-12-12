import { SignJWT, jwtVerify } from "jose";
import { platformAdminSecret } from "@/backend/env";

export const PLATFORM_ADMIN_COOKIE = "platform_admin_session";
export const PLATFORM_ISSUER = "aimrix-platform";
export const PLATFORM_AUDIENCE = "super-admin";
export const PLATFORM_SESSION_TTL_SECONDS = 2 * 60 * 60;

function platformAdminKey(): Uint8Array {
  return new TextEncoder().encode(platformAdminSecret());
}

export function platformCookieOptions(expires: Date) {
  return { httpOnly: true, sameSite: "strict" as const, secure: process.env.NODE_ENV === "production", path: "/super-admin", expires };
}

export async function createPlatformToken(adminId: string, sessionVersion: number, now = new Date()): Promise<string> {
  const nowSeconds = Math.floor(now.getTime() / 1000);
  return new SignJWT({ adminId, sv: sessionVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(PLATFORM_ISSUER)
    .setAudience(PLATFORM_AUDIENCE)
    .setSubject(adminId)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(nowSeconds + PLATFORM_SESSION_TTL_SECONDS)
    .sign(platformAdminKey());
}

export async function verifyPlatformToken(token: string, now = new Date()): Promise<{ adminId: string; sessionVersion: number } | null> {
  try {
    const { payload } = await jwtVerify(token, platformAdminKey(), {
      algorithms: ["HS256"], issuer: PLATFORM_ISSUER, audience: PLATFORM_AUDIENCE, currentDate: now,
    });
    if (typeof payload.adminId !== "string" || typeof payload.sv !== "number" || payload.sub !== payload.adminId) return null;
    return { adminId: payload.adminId, sessionVersion: payload.sv };
  } catch { return null; }
}
