import { z } from "zod";

/**
 * Request-body contracts for the gym-side JSON route handlers.
 *
 * Every top-level body is a strict object: a request that carries a field the
 * route does not define is refused (400), never silently stripped. The only
 * open objects are WebAuthn credentials, whose shape is defined by the browser
 * (extensions, authenticatorAttachment…); they are size-capped instead.
 * tests/contract-strict-schemas.test.ts enforces both rules.
 */

const id = z.string().trim().min(1).max(64);
const challenge = z.string().trim().min(16).max(512);

/** Browser-defined PublicKeyCredential JSON. Open by design, bounded in size. */
export const WebAuthnCredentialJson = z
  .looseObject({ id: z.string().min(1).max(1024), rawId: z.string().max(1024).optional(), type: z.literal("public-key"), response: z.looseObject({}) })
  .refine((value) => JSON.stringify(value).length <= 16_384, "Credential is too large.");

export const KioskScanBody = z
  .strictObject({
    session: z.string().min(10).max(300),
    identifier: z.string().trim().min(2).max(40).optional(),
    /** One-tap check-in as the member signed in to the member app on this phone. */
    asMember: z.boolean().optional(),
  })
  .refine((b) => b.identifier || b.asMember, "Enter your Member ID or mobile number.");

export const KioskPassBody = z.strictObject({ pass: z.string().min(10).max(300) });

export const HardwarePunch = z
  .strictObject({
    pin: z.string().trim().regex(/^[A-Za-z0-9_-]{1,24}$/).optional(),
    card: z.string().trim().regex(/^[A-Za-z0-9]{1,24}$/).optional(),
    timestamp: z.string().trim().min(10).max(40),
    direction: z.enum(["IN", "OUT", "AUTO"]).optional(),
    status: z.number().int().min(0).max(255).optional(),
  })
  .refine((p) => p.pin || p.card, "Each punch needs a pin or card");
export const HardwarePunchBody = z.strictObject({ punches: z.array(HardwarePunch).min(1).max(500) });

export const WebAuthnAuthOptionsBody = z.strictObject({ gymId: id, memberId: id.optional() });
export const WebAuthnAuthVerifyBody = z.strictObject({ gymId: id, challenge, response: WebAuthnCredentialJson });
export const WebAuthnRegisterOptionsBody = z.strictObject({ memberId: id, gymId: id.optional() });
export const WebAuthnRegisterVerifyBody = z.strictObject({ memberId: id, gymId: id.optional(), challenge, response: WebAuthnCredentialJson, deviceLabel: z.string().trim().max(60).optional() });

/** A request body over its route's byte cap. */
export class BodyTooLargeError extends Error {
  constructor() { super("Request body too large."); this.name = "BodyTooLargeError"; }
}

/**
 * Reads at most `maxBytes` of a request body. A declared Content-Length over the cap is refused
 * before anything is read, and a chunked or lying body is cut off as soon as it passes the cap,
 * so an oversized upload is never buffered in full.
 */
export async function readBoundedText(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyTooLargeError();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export type JsonRequestBody = { ok: true; value: unknown } | { ok: false; status: 400 | 413; error: string };

/** JSON body under a byte cap: 413 when it is too large, 400 when it is missing or not JSON. */
export async function readJsonRequest(req: Request, maxBytes = 16_384): Promise<JsonRequestBody> {
  let text: string;
  try {
    text = await readBoundedText(req, maxBytes);
  } catch (error) {
    return error instanceof BodyTooLargeError
      ? { ok: false, status: 413, error: "Request too large." }
      : { ok: false, status: 400, error: "Invalid request." };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: "Invalid request." };
  }
}

/** Reads a JSON body under a byte cap; null when it is missing, too large or not JSON (callers answer 400). */
export async function readJsonBody(req: Request, maxBytes = 32_768): Promise<unknown> {
  const body = await readJsonRequest(req, maxBytes);
  return body.ok ? body.value : null;
}
