import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { EnvError, sessionSecret } from "@/backend/env";
import { currentCompany, isCompanySchema } from "@/backend/tenancy/context";

export const SESSION_COOKIE = "session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const ISSUER = "gym-crm";
const AUDIENCE = "staff";

/** Resolved lazily so `next build` never needs the secret; throws if it is missing. */
export function sessionKey(): Uint8Array {
  return new TextEncoder().encode(sessionSecret());
}

export interface SessionPayload {
  userId: string;
  role: string;
  /** User.sessionVersion at sign-in; a mismatch means the session was revoked. */
  sv: number;
  expires: string;
  isDemoPreview?: boolean;
  /** Company schema the account lives in (TENANT_SCHEMAS); absent = shared schema. */
  company?: string;
}

/** Sales-pitch preview: long enough for a full client meeting (was 30 min). */
export const DEMO_PREVIEW_TTL_SECONDS = 2 * 60 * 60;

export function sessionCookieOptions(expires: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    expires,
    sameSite: "lax" as const,
    path: "/",
  };
}

export async function encrypt(payload: Record<string, unknown>) {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(sessionKey());
}

/** Creates a standard gym session with a short, explicit demo-preview claim. */
export async function createDemoSessionToken(userId: string, role: string, sessionVersion: number, now = new Date()) {
  const expiresAt = new Date(now.getTime() + DEMO_PREVIEW_TTL_SECONDS * 1000);
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const token = await new SignJWT({ userId, role, sv: sessionVersion, expires: expiresAt.toISOString(), isDemoPreview: true })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(nowSeconds + DEMO_PREVIEW_TTL_SECONDS)
    .sign(sessionKey());
  return { token, expiresAt };
}

/** Verifies signature, expiry, issuer and audience. Throws on any failure. */
export async function decrypt(input: string): Promise<SessionPayload> {
  const { payload } = await jwtVerify(input, sessionKey(), {
    algorithms: ["HS256"],
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  if (typeof payload.userId !== "string" || typeof payload.role !== "string") throw new Error("Malformed session");
  return {
    userId: payload.userId,
    role: payload.role,
    sv: typeof payload.sv === "number" ? payload.sv : -1,
    expires: String(payload.expires ?? ""),
    ...(payload.isDemoPreview === true ? { isDemoPreview: true } : {}),
    ...(isCompanySchema(payload.company) ? { company: payload.company } : {}),
  };
}

export async function createSession(userId: string, role: string, sessionVersion: number) {
  const expires = new Date(Date.now() + SESSION_TTL_MS);
  const company = await currentCompany();
  const session = await encrypt({ userId, role, sv: sessionVersion, expires: expires.toISOString(), ...(company ? { company } : {}) });
  (await cookies()).set(SESSION_COOKIE, session, sessionCookieOptions(expires));
}

export async function verifySession(): Promise<SessionPayload | null> {
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!session) return null;
  try {
    return await decrypt(session);
  } catch (err) {
    // Misconfiguration (missing secret) must surface, not masquerade as "signed out".
    if (err instanceof EnvError) throw err;
    // Invalid, expired or forged token — treated as signed out.
    return null;
  }
}

export async function destroySession() {
  (await cookies()).set(SESSION_COOKIE, "", sessionCookieOptions(new Date(0)));
}
