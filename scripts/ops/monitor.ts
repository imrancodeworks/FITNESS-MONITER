/**
 * Shift-right monitor. Run every 5 minutes from cron or a systemd timer:
 *
 *   npm run ops:monitor                       # uses APP_BASE_URL + CRON_SECRET from the env file
 *   npm run ops:monitor -- --url=https://gym.example.com --json
 *
 * Checks the public liveness probe (/api/health) and the authenticated deep probe
 * (/api/health/deep): job runs, stale claims, notification outcomes, interface
 * errors, migrations, audit triggers. Prints a summary; when OPS_ALERT_WEBHOOK is
 * set, posts {"text": "..."} (Slack / Google Chat / Teams compatible) for alerts.
 * Exit: 0 ok · 1 degraded (critical alerts) · 2 down / unreachable · 3 usage.
 */
import { loadEnvConfig } from "@next/env";

type Alert = { level: "critical" | "warning"; code: string; message: string };
type DeepBody = { status?: string; alerts?: Alert[]; notifications24h?: unknown; uiErrorsToday?: unknown; [key: string]: unknown };

async function main(): Promise<number> {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const base = (arg("url") ?? process.env.APP_BASE_URL ?? "").replace(/\/+$/, "");
  const secret = process.env.CRON_SECRET?.trim();
  const asJson = process.argv.includes("--json");
  if (!base || !secret) {
    console.error("Set APP_BASE_URL (or --url=) and CRON_SECRET.");
    return 3;
  }

  const timeout = (ms: number) => AbortSignal.timeout(ms);
  let liveness = 0;
  try {
    liveness = (await fetch(`${base}/api/health`, { signal: timeout(5_000) })).status;
  } catch {
    liveness = 0;
  }
  let deep = null as DeepBody | null;
  let deepStatus = 0;
  try {
    const res = await fetch(`${base}/api/health/deep`, { headers: { authorization: `Bearer ${secret}` }, signal: timeout(10_000) });
    deepStatus = res.status;
    deep = (await res.json()) as DeepBody;
  } catch {
    deep = null;
  }

  const alerts: Alert[] = [...(deep?.alerts ?? [])];
  if (liveness !== 200) alerts.unshift({ level: "critical", code: "LIVENESS", message: `/api/health returned ${liveness || "no response"}.` });
  if (!deep || deepStatus === 401 || deepStatus === 503 || deepStatus === 0) alerts.unshift({ level: "critical", code: "DEEP_HEALTH", message: `/api/health/deep returned ${deepStatus || "no response"}.` });
  const down = liveness !== 200 || deep?.status === "down" || !deep;
  const status = down ? "down" : alerts.some((a) => a.level === "critical") ? "degraded" : "ok";

  if (asJson) console.log(JSON.stringify({ status, base, alerts, deep }, null, 2));
  else {
    console.log(`[${new Date().toISOString()}] ${base} → ${status.toUpperCase()}`);
    for (const a of alerts) console.log(`  ${a.level === "critical" ? "✗" : "!"} ${a.code}: ${a.message}`);
    if (deep?.notifications24h) console.log(`  notifications 24h: ${JSON.stringify(deep.notifications24h)} · ui errors today: ${JSON.stringify(deep.uiErrorsToday)}`);
  }

  const webhook = process.env.OPS_ALERT_WEBHOOK?.trim();
  if (webhook && alerts.length) {
    const text = [`Gym CRM ${status.toUpperCase()} — ${base}`, ...alerts.map((a) => `${a.level === "critical" ? "🔴" : "🟡"} ${a.code}: ${a.message}`)].join("\n");
    try {
      await fetch(webhook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: timeout(10_000) });
    } catch (err) {
      console.error(`Alert webhook failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return status === "ok" ? 0 : status === "degraded" ? 1 : 2;
}

main().then((code) => process.exit(code), (err) => { console.error(err); process.exit(2); });
