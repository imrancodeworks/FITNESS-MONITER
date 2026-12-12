/**
 * WhatsApp messaging abstraction.
 *
 * Provider chain (first success wins):
 *   1. Meta WhatsApp Cloud API   — WHATSAPP_PHONE_NUMBER_ID + WHATSAPP_ACCESS_TOKEN
 *   2. Indian aggregator fallback — WHATSAPP_FALLBACK_PROVIDER=wati|aisensy
 *        wati:    WATI_API_ENDPOINT + WATI_API_TOKEN
 *        aisensy: AISENSY_API_KEY
 *   3. Unconfigured — nothing is sent and the result is reported honestly as
 *      SKIPPED_UNCONFIGURED (never as delivered). In development the message
 *      text is printed to the console for testing; in production only the
 *      kind and a masked number are logged (never OTP codes or links).
 *
 * Business-initiated WhatsApp messages must use pre-approved templates.
 * Configure the template (Meta / WATI) or campaign (AiSensy) names with:
 *   WHATSAPP_TEMPLATE_RECEIPT  body params: {{1}} name, {{2}} amount, {{3}} plan, {{4}} receipt URL
 *   WHATSAPP_TEMPLATE_EXPIRY   body params: {{1}} name, {{2}} plan, {{3}} "in 5 days"/"today", {{4}} UPI pay link
 *   WHATSAPP_TEMPLATE_EXPIRED  body params: {{1}} name, {{2}} plan, {{3}} "2 days ago", {{4}} UPI pay link
 *   WHATSAPP_TEMPLATE_NUDGE    body params: {{1}} name, {{2}} days since last visit
 *   WHATSAPP_TEMPLATE_OTP      AUTHENTICATION template: body {{1}} code + copy-code URL button
 * Without a template name, Meta is sent a free-form text message, which only
 * delivers inside the 24-hour customer-service window.
 *
 * None of the exported send functions throw: they always resolve to a SendResult.
 */

import { formatINR } from "@/shared/payments";
import { maskPhone, normalizeIndianPhone } from "@/shared/phone";
import { log } from "@/backend/logger";
import { expiryMessageText, nudgeMessageText, receiptMessageText, relativeDayPhrase } from "@/shared/messages";

export { normalizeIndianPhone } from "@/shared/phone";

export type WhatsAppProvider = "meta" | "wati" | "aisensy" | "console";

/** Delivery outcome recorded in NotificationLog.status. */
export type SendStatus = "SENT" | "FAILED" | "SKIPPED_UNCONFIGURED";

export interface SendResult {
  /** True only when a real provider accepted the message. */
  ok: boolean;
  status: SendStatus;
  /** True when no provider is configured (nothing was sent). */
  simulated: boolean;
  provider: WhatsAppProvider;
  messageId?: string;
  error?: string;
}

type TemplateKind = "RECEIPT" | "EXPIRY" | "EXPIRED" | "NUDGE" | "OTP";

interface OutboundMessage {
  kind: TemplateKind;
  to: string; // E.164
  recipientName: string;
  /** Positional template body parameters ({{1}}, {{2}}, …) */
  params: string[];
  /** Named parameters for aggregators that use variable names (WATI) */
  namedParams: Record<string, string>;
  /** Free-form fallback text */
  text: string;
  /** Meta AUTHENTICATION templates carry the code again as a URL-button parameter. */
  buttonParam?: string;
}

const REQUEST_TIMEOUT_MS = 10_000;

// ─── Configuration ──────────────────────────────────────────

function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

function templateName(kind: TemplateKind): string | undefined {
  return env(`WHATSAPP_TEMPLATE_${kind}`);
}

interface MetaConfig {
  phoneNumberId: string;
  accessToken: string;
  businessAccountId?: string;
  apiVersion: string;
  language: string;
}

function metaConfig(): MetaConfig | null {
  const phoneNumberId = env("WHATSAPP_PHONE_NUMBER_ID");
  const accessToken = env("WHATSAPP_ACCESS_TOKEN");
  if (!phoneNumberId || !accessToken) return null;
  return {
    phoneNumberId,
    accessToken,
    businessAccountId: env("WHATSAPP_BUSINESS_ACCOUNT_ID"),
    apiVersion: env("WHATSAPP_GRAPH_API_VERSION") ?? "v21.0",
    language: env("WHATSAPP_TEMPLATE_LANGUAGE") ?? "en",
  };
}

function fallbackProvider(): "wati" | "aisensy" | null {
  const p = env("WHATSAPP_FALLBACK_PROVIDER")?.toLowerCase();
  if (p === "wati" && env("WATI_API_ENDPOINT") && env("WATI_API_TOKEN")) return "wati";
  if (p === "aisensy" && env("AISENSY_API_KEY")) return "aisensy";
  return null;
}

/** Which providers are live, for diagnostics / UI. */
export function whatsAppStatus(): { providers: WhatsAppProvider[]; simulated: boolean } {
  const providers: WhatsAppProvider[] = [];
  if (metaConfig()) providers.push("meta");
  const fb = fallbackProvider();
  if (fb) providers.push(fb);
  return { providers: providers.length ? providers : ["console"], simulated: providers.length === 0 };
}

// ─── HTTP helpers ───────────────────────────────────────────

class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

async function postJson(url: string, body: unknown, headers: Record<string, string>): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    throw new ProviderError(`network: ${err instanceof Error ? err.message : String(err)}`, true);
  }
  const raw = await res.text();
  let data: unknown = raw;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    // keep raw text
  }
  if (!res.ok) {
    const snippet = (typeof data === "string" ? data : JSON.stringify(data)).slice(0, 300);
    throw new ProviderError(`HTTP ${res.status}: ${snippet}`, res.status === 429 || res.status >= 500);
  }
  return data;
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ProviderError && err.retryable) {
      await new Promise((r) => setTimeout(r, 800));
      return fn();
    }
    throw err;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

// ─── Providers ──────────────────────────────────────────────

async function sendViaMeta(cfg: MetaConfig, msg: OutboundMessage): Promise<string | undefined> {
  const url = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;
  const template = templateName(msg.kind);
  const to = msg.to.replace(/^\+/, "");
  const body = template
    ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "template",
        template: {
          name: template,
          language: { code: cfg.language },
          components: [
            { type: "body", parameters: msg.params.map((text) => ({ type: "text", text })) },
            ...(msg.buttonParam
              ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: msg.buttonParam }] }]
              : []),
          ],
        },
      }
    : {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: { preview_url: true, body: msg.text },
      };

  const data = await withRetry(() => postJson(url, body, { Authorization: `Bearer ${cfg.accessToken}` }));
  if (isRecord(data) && Array.isArray(data.messages) && isRecord(data.messages[0])) {
    const id = data.messages[0].id;
    return typeof id === "string" ? id : undefined;
  }
  return undefined;
}

async function sendViaWati(msg: OutboundMessage): Promise<string | undefined> {
  const endpoint = env("WATI_API_ENDPOINT")!.replace(/\/+$/, "");
  const token = env("WATI_API_TOKEN")!;
  const template = templateName(msg.kind);
  if (!template) throw new ProviderError(`WATI requires WHATSAPP_TEMPLATE_${msg.kind}`, false);

  const url = `${endpoint}/api/v1/sendTemplateMessage?whatsappNumber=${encodeURIComponent(msg.to.replace(/^\+/, ""))}`;
  const data = await withRetry(() =>
    postJson(
      url,
      {
        template_name: template,
        broadcast_name: `${template}_${new Date().toISOString().slice(0, 10)}`,
        parameters: Object.entries(msg.namedParams).map(([name, value]) => ({ name, value })),
      },
      { Authorization: token.toLowerCase().startsWith("bearer ") ? token : `Bearer ${token}` },
    ),
  );
  if (isRecord(data) && data.result === false) {
    throw new ProviderError(`WATI rejected: ${typeof data.info === "string" ? data.info : "unknown"}`, false);
  }
  return undefined;
}

async function sendViaAisensy(msg: OutboundMessage): Promise<string | undefined> {
  const campaign = templateName(msg.kind);
  if (!campaign) throw new ProviderError(`AiSensy requires WHATSAPP_TEMPLATE_${msg.kind} (campaign name)`, false);
  const url = env("AISENSY_API_URL") ?? "https://backend.aisensy.com/campaign/t1/api/v2";
  const data = await withRetry(() =>
    postJson(
      url,
      {
        apiKey: env("AISENSY_API_KEY"),
        campaignName: campaign,
        destination: msg.to,
        userName: msg.recipientName,
        templateParams: msg.params,
      },
      {},
    ),
  );
  if (isRecord(data) && typeof data.submitted_message_id === "string") return data.submitted_message_id;
  return undefined;
}

// ─── Dispatcher ─────────────────────────────────────────────

async function dispatch(msg: OutboundMessage): Promise<SendResult> {
  const meta = metaConfig();
  const fallback = fallbackProvider();

  if (!meta && !fallback) {
    if (process.env.NODE_ENV === "production") {
      // Never print message bodies in production: they carry OTP codes and signed links.
      log.warn("whatsapp", "No WhatsApp provider configured; message not sent", { kind: msg.kind, to: maskPhone(msg.to) });
    } else {
      console.info(
        `[whatsapp:not-sent — no provider configured] ${msg.kind} → ${maskPhone(msg.to)} (${msg.recipientName})\n${msg.text.replace(/^/gm, "  │ ")}`,
      );
    }
    return { ok: false, status: "SKIPPED_UNCONFIGURED", simulated: true, provider: "console", error: "No WhatsApp provider configured" };
  }

  const errors: string[] = [];
  const attempts: [WhatsAppProvider, () => Promise<string | undefined>][] = [];
  if (meta) attempts.push(["meta", () => sendViaMeta(meta, msg)]);
  if (fallback === "wati") attempts.push(["wati", () => sendViaWati(msg)]);
  if (fallback === "aisensy") attempts.push(["aisensy", () => sendViaAisensy(msg)]);

  for (const [provider, send] of attempts) {
    try {
      const messageId = await send();
      return { ok: true, status: "SENT", simulated: false, provider, messageId };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`${provider}: ${message}`);
      log.warn("whatsapp", "Provider send failed", { provider, kind: msg.kind, to: maskPhone(msg.to), reason: message.slice(0, 300) });
    }
  }
  return {
    ok: false,
    status: "FAILED",
    simulated: false,
    provider: attempts[attempts.length - 1]![0],
    error: errors.join(" | ").slice(0, 1000),
  };
}

function invalidPhone(phone: string): SendResult {
  return { ok: false, status: "FAILED", simulated: false, provider: "console", error: `Invalid Indian mobile number: ${maskPhone(phone)}` };
}

async function safely(fn: () => Promise<SendResult>): Promise<SendResult> {
  try {
    return await fn();
  } catch (err) {
    return { ok: false, status: "FAILED", simulated: false, provider: "console", error: err instanceof Error ? err.message : String(err) };
  }
}

export interface MessageOptions {
  gymName?: string;
}

// ─── Public API ─────────────────────────────────────────────

export function sendPaymentReceiptWhatsApp(
  memberPhone: string,
  memberName: string,
  amount: number,
  receiptUrl: string,
  planName: string,
  opts: MessageOptions = {},
): Promise<SendResult> {
  return safely(async () => {
    const phone = normalizeIndianPhone(memberPhone);
    if (!phone) return invalidPhone(memberPhone);
    const gymName = opts.gymName ?? "our gym";
    const amountLabel = formatINR(amount);
    return dispatch({
      kind: "RECEIPT",
      to: phone.e164,
      recipientName: memberName,
      params: [memberName, amountLabel, planName, receiptUrl],
      namedParams: { name: memberName, amount: amountLabel, plan: planName, receipt_url: receiptUrl, gym: gymName },
      text: receiptMessageText({ memberName, gymName, amount, planName, receiptUrl }),
    });
  });
}

export function sendExpiryAlertWhatsApp(
  memberPhone: string,
  memberName: string,
  daysRemaining: number,
  upiPayLink: string | null,
  planName: string,
  opts: MessageOptions = {},
): Promise<SendResult> {
  return safely(async () => {
    const phone = normalizeIndianPhone(memberPhone);
    if (!phone) return invalidPhone(memberPhone);
    const gymName = opts.gymName ?? "our gym";
    const when = relativeDayPhrase(daysRemaining);
    const payLink = upiPayLink ?? "Visit the front desk";
    return dispatch({
      kind: daysRemaining < 0 ? "EXPIRED" : "EXPIRY",
      to: phone.e164,
      recipientName: memberName,
      params: [memberName, planName, when, payLink],
      namedParams: { name: memberName, plan: planName, when, pay_link: payLink, gym: gymName },
      text: expiryMessageText({ memberName, gymName, planName, daysRemaining, upiPayLink }),
    });
  });
}

export function sendInactiveMemberNudgeWhatsApp(
  memberPhone: string,
  memberName: string,
  lastSeenDays: number,
  opts: MessageOptions = {},
): Promise<SendResult> {
  return safely(async () => {
    const phone = normalizeIndianPhone(memberPhone);
    if (!phone) return invalidPhone(memberPhone);
    const gymName = opts.gymName ?? "our gym";
    return dispatch({
      kind: "NUDGE",
      to: phone.e164,
      recipientName: memberName,
      params: [memberName, String(lastSeenDays)],
      namedParams: { name: memberName, days: String(lastSeenDays), gym: gymName },
      text: nudgeMessageText({ memberName, gymName, lastSeenDays }),
    });
  });
}

/** Member-app sign-in code (5-minute validity). */
export function sendOtpWhatsApp(memberPhone: string, code: string, appName = "Member Pass"): Promise<SendResult> {
  return safely(async () => {
    const phone = normalizeIndianPhone(memberPhone);
    if (!phone) return invalidPhone(memberPhone);
    return dispatch({
      kind: "OTP",
      to: phone.e164,
      recipientName: "Member",
      params: [code],
      namedParams: { code },
      buttonParam: code,
      text: `${code} is your ${appName} sign-in code. It expires in 5 minutes. Do not share it with anyone.`,
    });
  });
}
