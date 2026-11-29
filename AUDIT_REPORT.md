# Production-Readiness Audit — Gym CRM / ERP (Next.js 16 + Prisma 5 + PostgreSQL)

**Audit date:** 2026-11-29 · **Phase:** 1 (read-only — no application code changed)
**Target:** Self-hosted, single Linux VPS (2–4 GB RAM), 10–30 gyms, multi-tenant by `gymId`.
**Scope inspected:** `package.json`, lockfile (`npm audit`), `prisma/schema.prisma` + 8 migrations, `next.config.ts`, `src/proxy.ts`, every Server Action in `src/app/actions/*`, every Route Handler in `src/app/api/**`, `src/app/r`, `src/app/(member)`, `src/app/(public)`, all dashboard pages' data loading, all of `src/lib/*`, seeds, `playwright.config.ts`, `e2e/*`, `.env.example`, `vercel.json`.

### What was actually executed (evidence, not assumptions)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ exit 0 |
| `npx prisma validate` | ✅ schema valid |
| `npx prisma migrate status` | ✅ 8 migrations, DB (localhost:5433) up to date |
| `npm audit` | ⚠️ 10 vulns: **1 HIGH** (`zod <4.6.6`, installed 4.6.5 — GHSA-mrhx-c7xc-m3w5, memory exhaustion), 9 MODERATE (dev-only: `typescript-eslint`, `minimatch`, `fast-uri`, `valibot`). **No advisory is reported against `next@16.4.5` or `react@19.3.0`.** |
| `npx playwright test e2e/auth.spec.ts --project="Standard desktop"` | 3 passed / **1 failed** — login now succeeds; the test fails because it expects `/` but the seeded admin is `CHAIN_OWNER` and lands on `/hq` (details in §6). |
| `npm run build` | Not run in Phase 1 (will be run and reported after every batch). |

> **Note on the CVE IDs in the brief.** CVE-2025-29927 (middleware bypass via `x-middleware-subrequest`) affects Next ≤15.2.2 and is fixed in 16.x. I could not verify "CVE-2026-64642" or the `use cache` cross-tenant advisory against any local data source; `npm audit` reports nothing for `next@16.4.5`. This app does not use `'use cache'` / `unstable_cache` anywhere (verified by grep), so a cross-tenant cache leak of that class has no code path here today. Re-run `npm audit` against the live advisory DB right before go-live.

---

## 1. Executive Risk Scorecard

| Domain | Score (0–10) | One-line verdict |
|---|:---:|---|
| **Security** (auth, secrets, headers, devices) | **4 / 10** | Solid primitives (HMAC links, bcrypt-12, DB-revalidated roles), but forgeable-session fallback secret, unauthenticated biometric ADMS endpoints, no login rate-limit, spoofable IP throttles, no security headers. |
| **Multi-Tenant Isolation** | **5 / 10** | Prisma queries are consistently `gymId`-scoped (good), **but** the global `Setting` table lets any branch manager change another gym's admission fee / receipt footer / expiry window, and dashboard pages rely on a layout-only role guard. |
| **Financial Integrity** | **3 / 10** | `recordPayment` is well built (row lock + tx), but **renewal and new-member payments bypass it entirely**: no transaction, no GST, no audit, no overpayment cap, no idempotency. Money is `Float`. No void/reversal flow, audit log lacks tenant/IP/before-after. |
| **VPS Readiness** | **2 / 10** | Cron lives only in `vercel.json`; Prisma is a devDependency (breaks `npm ci --omit=dev`); no `standalone` output, PM2/systemd, Nginx, health check, backups or env validation; date math depends on server TZ (VPS = UTC). |
| **Performance / Scalability** | **4 / 10** | Several pages load *every* membership/payment of a gym into memory and aggregate in JS; phone lookups are full-table `REGEXP_REPLACE` scans; missing FK indexes on `PaymentAllocation`; query logging always on. Fine for 1 gym, will degrade at 30. |

**Overall: NOT production-ready for multi-tenant SaaS. Ready for a single-gym pilot only after Batch 1 + Batch 2.**

### What is already done well (keep it)
- `getStaffContext()` re-reads role/branch/`isActive` from the DB every request (`src/lib/auth-guard.ts:39-81`) — demotions and deactivations take effect immediately.
- HMAC-SHA256, purpose-separated, constant-time verified signing for receipts / pay links / kiosk / member pass (`src/lib/signing.ts:30-72`). Receipt URLs are **not** enumerable.
- `recordPayment` locks the target row with `SELECT … FOR UPDATE`, re-computes balance server-side and caps overpayment (`src/app/actions/payment.ts:139-210`).
- PT session punch uses optimistic concurrency + unique `(sessionId, sessionNumber)` (`src/app/actions/trainers.ts:150-191`).
- Privilege-escalation-proof role assignment (`src/lib/permissions.ts:65-81`).
- Receipt HTML is fully escaped (`src/lib/receipt.ts:25`), public receipts mask phone and drop email.
- ADMS punches are idempotent via `@@unique([gymId, externalId])`.
- CSV export neutralises formula injection (`src/app/api/reports/trainers/route.ts:11-15`).

---

## 2. Prioritized Findings

Legend: **Batch** = the PR batch in §8 that fixes it. (§3–§4 are folded into the table; §5–§7 give per-domain detail.)

### CRITICAL

| # | Finding | Location | Real-world impact | Fix | Batch |
|---|---|---|---|---|---|
| C1 | **Hard-coded fallback session secret.** If `SESSION_SECRET` is missing in prod, staff JWTs are signed with a public string. `signing.ts` throws in prod, but `session.ts`/`proxy.ts` silently fall back. | `src/lib/session.ts:4`, `src/proxy.ts:5` | Anyone can forge a `session` cookie for any `userId` (user IDs leak in URLs/receipts' `recordedBy` joins, seed IDs are predictable) → full admin takeover of every tenant. | Remove fallback; read secret from a Zod-validated `env.ts` that **fails startup** if `SESSION_SECRET` < 32 bytes. Add `iss`/`aud` claims. | 1 |
| C2 | **Global `Setting` table shared by all tenants.** Admission fee, payment-method toggles, receipt footer, `expiryWarningDays`, legacy gym name/phone are keyed only by `key`. | Schema `prisma/schema.prisma:535-540`; writes `src/app/actions/settings.ts:9-15, 67-74, 80-104`; reads `src/app/actions/member.ts:45`, `src/app/api/receipts/[id]/route.ts:39`, `src/app/r/[token]/route.ts:42`, `src/app/(dashboard)/page.tsx:29`, `src/app/(dashboard)/settings/page.tsx:20` | Branch manager of Gym B sets admission fee to ₹5,000 → **every new member at Gym A is overcharged**; Gym B's footer prints on Gym A's GST invoices. Cross-tenant write + data leak. | Add `GymSetting { gymId, key, value, @@id([gymId,key]) }` (or typed columns on `Gym`: `admissionFeeEnabled`, `admissionFeeAmount Decimal`, `receiptFooter`, `expiryWarningDays`). Migrate existing rows to `default-gym`. Every read/write takes `gymId` from `getCurrentGym()`. | 1 |
| C3 | **Biometric ADMS endpoints authenticate by serial number only; IP allow-list is bypassable.** `requestIp()` trusts the first `X-Forwarded-For` value from the client. | `src/lib/devices.ts:51-55, 77`; `src/lib/iclock-http.ts:17`; `src/app/api/iclock/cdata/route.ts:31`, `getrequest/route.ts:17`, `devicecmd/route.ts:15` | Serial numbers are printed on the device sticker. An attacker can: (a) POST fake `ATTLOG` → forged attendance; (b) poll `getrequest` → receive queued `USERINFO` commands (member names, PINs, RFID card numbers); (c) POST `devicecmd Return=0` → mark lock-out commands as "SUCCESS" so **expired members are never locked at the turnstile**. `X-Forwarded-For: <allowed-ip>` defeats the IP lock. | (1) Only trust `X-Forwarded-For` from the configured reverse-proxy (`TRUSTED_PROXY_IPS`), else use socket/`X-Real-IP` set by Nginx (`proxy_set_header X-Real-IP $remote_addr`, and Nginx **overwrites** XFF). (2) Make `ipAddress` mandatory for ADMS devices (or a per-device `?key=` in the ADMS server URL path, e.g. `/iclock/<deviceToken>/cdata`). (3) Rate-limit and log refusals. | 1 |
| C4 | **Renewal & new-member payments bypass every financial control.** Client-supplied `amountPaid` and `discount` are `parseFloat`'d with no Zod, no cap against balance, no transaction lock, **no GST split** (`taxPercent/cgst/sgst` left at 0), **no audit log**, no idempotency. | `src/app/actions/membership.ts:24, 69-72, 75-103`; `src/app/actions/member.ts:28, 32, 69-106` | (a) Gym with GSTIN issues receipts showing "GST not charged" for every renewal → **GST under-reporting / non-compliant invoices**. (b) Double-click "Renew" = two memberships + two payments. (c) `amountPaid` > fee is accepted → negative balance. (d) Front desk can grant any discount up to 100% with no trail. (e) Custom start date can back-date / extend expiry with no trail. | Route both flows through one `collectPayment(tx, …)` service shared with `recordPayment`: Zod schema, `Decimal` math, `amount ≤ balance`, `computeInclusiveGst`, `FOR UPDATE` lock, audit row, and an `idempotencyKey` (hidden form UUID, `@@unique([gymId, idempotencyKey])` on `Payment` and `Membership`). Cap discount by role (e.g. FRONT_DESK ≤ 10% without manager PIN). | 1 |

### HIGH

| # | Finding | Location | Impact | Fix | Batch |
|---|---|---|---|---|---|
| H1 | **Page-level RBAC relies on the layout only.** 14 dashboard pages (members, payments, unpaid, partially-paid, receipts, leads, expiring-soon, members/[id], kiosk, payments/new, memberships/renew …) never call `requirePageCapability`; the TRAINER redirect lives in `layout.tsx`. In the App Router, layouts are not re-executed on client navigation and render in parallel with pages, so they are not a security boundary. | `src/app/(dashboard)/layout.tsx:12-14`; e.g. `src/app/(dashboard)/members/page.tsx:11`, `payments/page.tsx:11`, `unpaid/page.tsx:42` | A TRAINER account can obtain RSC payloads of `/payments` and `/members` (every member's phone number, every payment). Violates "trainer sees own clients only". | Add `await requirePageCapability("desk.operate")` (or the right capability) as the **first line of every page** and move data reads into a DAL (`src/server/dal/*.ts`) whose functions each call `requireCapability` + take `gymId` from context. Add an ESLint rule / test that fails if a `page.tsx` under `(dashboard)` lacks a guard. | 1 |
| H2 | **No brute-force protection on staff login**, plus user enumeration by timing (bcrypt runs only when the email exists) and no email normalisation (`createStaff` lower-cases, login doesn't). | `src/app/login/page.tsx:12-60, 24-36` | Online password guessing against every staff account; seeded demo password `password123` (see L6) makes this trivially exploitable if seeds reach prod. | Postgres-backed limiter (table `RateLimit{key, windowStart, count}` or `pg-boss`-free `INSERT … ON CONFLICT` counter) keyed by `ip` **and** `email`: 5 fails / 15 min → 15-min lock. Always run `bcrypt.compare` against a dummy hash. `email.trim().toLowerCase()`. | 1 |
| H3 | **Sessions are not revoked on password change / admin reset / role change.** JWT has no version claim; `changeOwnPassword` and `resetStaffPassword` don't invalidate existing tokens. | `src/lib/session.ts:22-34`; `src/app/actions/staff.ts:173-188, 209-229` | A stolen session (shared front-desk PC) survives a password reset for up to 24 h. | Add `User.sessionVersion Int @default(0)`; embed `sv` in JWT; `getStaffContext` rejects mismatch; increment on password change/reset/role change/deactivation. Re-issue the cookie for the actor after own password change. | 1 |
| H4 | **`mustChangePassword` enforced only on pages, not in Server Actions / Route Handlers.** | `src/lib/auth-guard.ts:84-100` vs `:124-130` | A user holding only a manager-issued temp password can call any action (record payments, export payroll) without ever choosing a password. | In `requireStaff()` throw `AuthorizationError("Password change required")` when `ctx.mustChangePassword`, except for `changeOwnPassword`. | 1 |
| H5 | **Audit trail is incomplete and not tenant-scoped.** `AuditLog` has no `gymId`, `role`, `ip`, `beforeJson`, `afterJson`; rows are mutable; and many money-moving actions write nothing. | Schema `prisma/schema.prisma:252-261`; missing in `membership.ts:75`, `member.ts:70`, `settings.ts:28-189` (plan fee edits, admission fee), `trainers.ts:51-87, 226-235` (salary/commission %, PT cancel), `trainers.ts:214` (hard-deletes a commission log), `pay-claim.ts:80-88` (reject), `devices.ts` (key rotation, suspend) | Owner cannot answer "who gave this discount / changed this fee / cancelled this PT package". Fraud by staff is undetectable. | New `AuditLog` columns `gymId, actorId, actorRole, action, entity, entityId, beforeJson Json?, afterJson Json?, ip, userAgent, createdAt` + `@@index([gymId, createdAt])`. Single `audit(tx, ctx, …)` helper called inside the same `$transaction`. Append-only: `REVOKE UPDATE, DELETE ON "AuditLog" FROM app_user;` + `BEFORE UPDATE OR DELETE` trigger raising an exception. | 1 |
| H6 | **Money stored as `Float` (DOUBLE PRECISION).** | `prisma/schema.prisma:164, 187-189, 205, 213-221, 248, 427, 457, 484-485, 509` | Rounding drift in balances (`0.1+0.2`), GST totals that don't reconcile with the bank, `amount - balance > 0.001` epsilon hacks (`payment.ts:198`). | Migrate to `Decimal @db.Decimal(12,2)` (percent fields `Decimal(5,2)`); use `Prisma.Decimal` arithmetic in `payments.ts`. One migration with `ALTER COLUMN … TYPE numeric(12,2) USING round(col::numeric,2)`. | 3 |
| H7 | **WhatsApp "simulation" reports success.** With no keys, `dispatch()` returns `ok: true` and logs are stored as `SENT`; the OTP **code itself is printed to stdout**. | `src/lib/whatsapp.ts:251-256` (prints `msg.text` incl. OTP from `:382`); `src/lib/notifications.ts:74, 103` | Owner believes reminders/receipts were delivered; members never get them. In prod, anyone with log access (or `journalctl`) can sign in to any member app account. | `SendResult.status: "SENT" \| "FAILED" \| "DRY_RUN" \| "MANUAL_WA_LINK"`; add `DRY_RUN`, `MANUAL_WA_LINK` to `NotificationStatus` enum; simulation returns `DRY_RUN` and **never** logs body text (log masked phone + kind only). In `NODE_ENV=production` without keys and without `WHATSAPP_MODE=manual`, refuse OTP and surface a 1-click `wa.me` link (`src/lib/messages.ts` already has `waMeLink`). Add retry with exponential backoff (1s/4s/16s) persisted via `attempts`/`nextAttemptAt`. | 2 |
| H8 | **Cron exists only in `vercel.json`; no lock, no inactive-gym filter, N+1 sweep.** | `vercel.json:3-6`; `src/app/api/cron/reminders/route.ts:166`; `src/app/api/cron/access-sync/route.ts:24-42` | On a VPS no reminders are sent and expired members are **never locked out** at the turnstile. Two overlapping runs double-process access sync; deactivated gyms keep messaging members. | `scripts/worker.ts` run by a `systemd` timer (or `cron`) calling the same job functions directly (not over HTTP) inside `pg_try_advisory_lock(hashtext('cron:reminders'))`; record each run in a `JobRun` table (idempotent per IST day). Filter `gym.isActive`. Batch `accessStatus` updates with `updateMany` per status. Keep the HTTP routes as a manual trigger behind `CRON_SECRET`. | 2 |
| H9 | **Date logic depends on the server timezone.** `format(new Date(),'yyyy-MM-dd')`, `new Date("YYYY-MM-DDT00:00:00")`, `startOfDay()` use the process TZ. A VPS is UTC; the app was developed in IST. | `src/app/actions/attendance.ts:19`; `src/app/actions/payment.ts:120`; `src/app/actions/membership.ts:50-60`; `src/app/actions/member.ts:33`; `src/app/(dashboard)/members/page.tsx:24` | Check-ins between 00:00–05:30 IST are filed under yesterday; "checked in today" badges wrong; payments dated the previous day on GST receipts; renewals start a day early. | Use the existing IST helpers in `src/lib/time.ts` (`istDateKey`, `parseIstTimestamp`) everywhere; set `TZ=Asia/Kolkata` in the systemd unit as defence-in-depth only. | 2 |
| H10 | **Prisma CLI & client are devDependencies.** | `package.json:33, 41` (`postinstall: prisma generate` at `:10`) | `npm ci --omit=dev` on the VPS → `postinstall` fails / `@prisma/client` missing → app crashes at boot. | Move `@prisma/client` (and `prisma` for `migrate deploy`) to `dependencies`; use `output: 'standalone'` so the runtime bundle is self-contained. | 3 |
| H11 | **Spoofable IP throttles on public endpoints.** Kiosk check-in and member OTP throttles key on client-supplied `X-Forwarded-For`, are in-process `Map`s, and wipe entirely at 5,000 keys. | `src/app/api/kiosk/scan/route.ts:30-43`; `src/app/actions/member-app.ts:27-38` | Rotate XFF per request → unlimited phone-number enumeration on the kiosk (returns first name, plan name, days left) and unlimited OTP send requests (WhatsApp cost). | Same Postgres limiter as H2, keyed on trusted IP (C3 fix) + phone; also cap kiosk scans per scan-session token. | 1 |
| H12 | **No void/reversal workflow for payments.** `isReversed` exists in schema but no code path sets it. | grep: no writer of `isReversed: true` in `src/` | Mistakes are fixed by editing the DB directly — no trail, GST credit-note impossible. | `voidPayment(paymentId, reason)` action: `finance.view` (manager+) only, same-day for desk with manager approval, inside tx, writes audit before/after, renders "CANCELLED" receipt (already supported in `receipt.ts:199`). Never hard-delete. | 1 |

### MEDIUM

| # | Finding | Location | Impact | Fix | Batch |
|---|---|---|---|---|---|
| M1 | No global security headers (CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy); `x-powered-by` on. Only receipt routes set headers. | `next.config.ts:7-19` | Dashboard can be framed (clickjacking on "Record payment"); no HSTS. | `headers()` for `/:path*` with strict set; CSP with nonces via proxy or `'self'` + hashes; `poweredByHeader: false`. HSTS at Nginx too. | 3 |
| M2 | Duplicate-UTR check is a read, not a constraint → two concurrent payments on *different* memberships with the same UTR both succeed. | `src/app/actions/payment.ts:202-210` | Same UPI transfer credited twice. | Partial unique index: `CREATE UNIQUE INDEX ON "Payment"("gymId","referenceNumber") WHERE "referenceNumber" IS NOT NULL AND NOT "isReversed" AND mode <> 'CASH';` catch P2002. | 1 |
| M3 | `recordPayment` has no idempotency key; a retried submit of a partial ₹500 payment is recorded twice (balance cap doesn't stop it). Payment date can be back-dated without limit. | `src/app/actions/payment.ts:62-123` | Double collection entries; back-dating into closed GST months. | Hidden `idempotencyKey` (UUID) + unique index. Back-dating > N days requires `finance.view`; audit the original vs entered date. | 1 |
| M4 | Receipt numbers are the first 8 hex chars of the payment UUID. | `src/lib/receipt.ts:22` | GST Rule 46 requires a consecutive serial per financial year; 8-hex prefix can also collide. | `InvoiceCounter{gymId, fy, next}` incremented with `UPDATE … RETURNING` inside the payment tx; store `Payment.invoiceNo` (`@@unique([gymId, invoiceNo])`). | 3 |
| M5 | `getCurrentGym()` silently falls back to / auto-creates `default-gym` when the active gym row is missing; all tenant columns `@default("default-gym")`. | `src/lib/gym.ts:43-50, 58-64`; schema `:90, 118, 159, 177, 201, 265` | Any code path that forgets `gymId` writes into tenant #1 instead of failing; a deleted gym's staff land in tenant #1. | Throw `AuthorizationError` instead of falling back; drop the column defaults in a migration so a missing `gymId` is a DB error. | 1 |
| M6 | `getAppBaseUrl()` trusts `X-Forwarded-Host` when `APP_BASE_URL` unset; `.env` has `APP_BASE_URL=http://localhost:3060`. | `src/lib/receipt-link.ts:31-38` | Host-header injection into WhatsApp receipt/pay links (phishing), or receipts pointing to localhost. | Make `APP_BASE_URL` mandatory `https://` in prod via env validation; remove header fallback in prod. | 3 |
| M7 | Front desk sees total revenue/GST collected on `/receipts` and an unpaginated full payment history on `/payments`; `recordedBy: true` loads staff password hashes into the RSC render. | `src/app/(dashboard)/receipts/page.tsx:71-74`; `src/app/(dashboard)/payments/page.tsx:13-20` | Revenue visibility leak to desk/trainers; risk of hash ending up in a client prop later. | Gate aggregates behind `finance.view`; paginate; `select` only `{ name: true }` for `recordedBy`. | 1 |
| M8 | OTP attempt counter increment is not atomic. | `src/lib/member-auth.ts:96-112` | Parallel requests get more than 5 guesses per code. | `updateMany({ where:{id, attempts:{lt:5}}, data:{attempts:{increment:1}} })` before comparing; reject if count 0. | 1 |
| M9 | Unhandled errors in `createMember` / `renewMembership` (`throw new Error`, P2002 on duplicate phone/member code) → generic 500 error page at the front desk. | `src/app/actions/member.ts:41, 70-123`; `src/app/actions/membership.ts:37, 47` | Desk loses the whole form on a duplicate phone. | Return `useActionState` errors like `recordPayment` does; map P2002 to field errors. | 1 |
| M10 | Kiosk scan lets anyone holding a 3-min scan session check in **any** member by phone (buddy punching) and reveals plan/days-left. | `src/app/api/kiosk/scan/route.ts:57-107` | Attendance fraud; minor PII. | Prefer `asMember` (signed-in member app) flow; for identifier flow require last-4 of phone + Member ID, or show only "Checked in ✓". | 3 |
| M11 | Biometric sync runs inside `after()` in the request process with sequential awaits; `access-sync` loads all members with nested includes per gym. No per-device timeout isolation is needed for ADMS (push model) — good — but bridge `/api/hardware/punch` processes up to 500 punches sequentially in one request. | `src/lib/devices.ts:208-236`; `src/app/api/cron/access-sync/route.ts:26-42`; `src/app/api/hardware/punch/route.ts:34, 80` | Long requests; one slow query stalls the batch. | Move sync to the worker queue (`pg-boss` job per member); cap batch to 100 and return partial ack. | 2 |
| M12 | No feature flags — HQ, Member OTP app, Trainer payroll, Leads are always on and reachable. | `src/proxy.ts:24-27` (`/m` public), `src/lib/permissions.ts:40-46` | Cannot switch off unproven modules for Client #1. | `Gym.features Json @default("{}")` (or `GymFeature{gymId,key,enabled}`); `requireFeature(gym,"memberApp")` in DAL/actions/routes and `isEnabled()` in Sidebar; default OFF for `hq, memberApp, payroll, leads`. | 3 |
| M13 | Server Actions behind a reverse proxy need correct `Host`/`Origin` or Next's built-in CSRF origin check rejects them (or is bypassed if misconfigured). | `next.config.ts` (no `experimental.serverActions.allowedOrigins`) | Payments fail with "Invalid Server Actions request" behind Nginx if `Host` isn't forwarded. | Nginx `proxy_set_header Host $host; X-Forwarded-Host $host;` and set `serverActions.allowedOrigins` to the prod domain. | 3 |
| M14 | Login swallows all errors without logging and tells users to "check Vercel logs". 27 silent `catch {}` blocks; plain `console.*` logging; no request IDs; no `/api/health`. | `src/app/login/page.tsx:47-57, 78`; e.g. `src/lib/session.ts:50` | The historical Login 500 is undiagnosable (see §6). | `pino` JSON logger with `requestId` (from Nginx `X-Request-Id`), log every caught error with context; `/api/health` doing `SELECT 1` with 2s timeout returning `{db:"ok", version}`. | 2 |

### LOW

| # | Finding | Location | Fix | Batch |
|---|---|---|---|---|
| L1 | `zod@4.6.5` HIGH advisory (memory exhaustion on oversized collections). | `package.json:29` | `npm i zod@^4.6.6`; `npm audit fix` for dev deps. | 1 |
| L2 | Prisma logs every query in all environments. | `src/lib/prisma.ts:8` | `log: NODE_ENV==='production' ? ['warn','error'] : ['query','warn','error']`. | 3 |
| L3 | Public pay links (`/p/<membershipId>.<sig>`) never expire. | `src/lib/receipt-link.ts:19-25` | Use `signExpiring` (e.g. 30 days); amount is recomputed live already. | 3 |
| L4 | Logout route clears cookies without `Secure`/`SameSite`. | `src/app/logout/route.ts:9-10` | Reuse `destroySession()` attributes. | 1 |
| L5 | Unused / misleading env vars (`HMAC_SECRET`, `DEFAULT_GYM_*` are never read); `.env.example` lacks `RECEIPT_LINK_SECRET` guidance for prod, `TRUSTED_PROXY_IPS`, `PORT`, `LOG_LEVEL`. | `.env`, `.env.example:1-52` | Zod `src/env.ts`; document every var. | 3 |
| L6 | Seeds create 5 accounts with password `password123`, admin as `CHAIN_OWNER`; `seed.js` has no prod guard. | `prisma/seed.js:34-43, 254-286` | Refuse to run when `NODE_ENV=production` unless `ALLOW_DEMO_SEED=1`; set `mustChangePassword: true`. | 3 |
| L7 | Inline "Search members…" inputs do nothing (no handler / query param). | `src/app/(dashboard)/members/page.tsx:49-53`, `partially-paid/page.tsx:63-67` | Wire to `?q=` with server-side filter + pagination (part of P1/P3). | 3 |
| L8 | Default `README.md` (create-next-app boilerplate, mentions Vercel and port 3000); `POSTGRES_MIGRATION_PLAN.md` is stale (tells you to `rm -rf prisma/migrations`). | `README.md:1-36`, `POSTGRES_MIGRATION_PLAN.md:28-34` | Replace with production README; delete or archive the stale plan. | 4 |
| L9 | Two `.env` files (outer `../.env` differs from project `.env`); `check.js` debug script in repo root. | repo root | Keep one `.env` outside the repo on the VPS (`/etc/gymcrm/env`, mode 600); delete `check.js`. | 3 |

---

## 5. Database Performance & Scalability (detail)

**Sizing assumption:** 30 gyms × ~800 members × 3 years → ~24k members, ~100k memberships, ~150k payments, ~3–5M attendance rows. Attendance dominates.

### Missing / suggested indexes (`prisma/schema.prisma`)
| Model | Add | Reason |
|---|---|---|
| `PaymentAllocation` (`:242-250`) | `@@index([membershipId])`, `@@index([paymentId])` | Every balance computation joins on these; Postgres does **not** auto-index FKs. Highest-impact fix. |
| `Membership` (`:175-197`) | `@@index([gymId, endDate])`, `@@index([memberId, endDate])` | Expiring-soon, reminders cron, access evaluation (`orderBy endDate desc take 5`). |
| `Payment` (`:199-240`) | `@@index([memberId, date])`, partial unique on `referenceNumber` (M2), `@@index([gymId, isReversed, date])` | Member ledger, receipts list, revenue sums. |
| `Member` (`:116-155`) | new column `phoneNational String` (10 digits, normalised on write) + `@@index([phoneNational])` and `@@unique([gymId, phoneNational])` | Replaces three full-table `RIGHT(REGEXP_REPLACE(...))` scans: `src/lib/member-auth.ts:71`, `src/lib/roaming.ts:44`, `src/app/actions/leads.ts:91`. The OTP lookup scans **all tenants'** members on every request. |
| `Attendance` (`:263-285`) | `@@index([memberId, verifiedStatus, checkOut])` (or partial `WHERE "checkOut" IS NULL`) | `openSession()` runs on every punch (`src/lib/punch.ts:45-56`). |
| `AuditLog` | `@@index([gymId, createdAt])`, `@@index([memberId])` | After H5. |
| `NotificationLog` | `@@index([memberId, type, status, sentAt])` | 24h rate-limit check per job (`src/lib/notifications.ts:33-41`). |
| `DeviceCommand` | `@@index([memberId, status])` | Supersede query in `enqueueAccessCommands` (`src/lib/devices.ts:185`). |

### Unbounded queries / in-memory aggregation
| Location | Problem | Fix |
|---|---|---|
| `src/app/(dashboard)/page.tsx:39-44` | Loads **every** membership + allocations of the gym on each dashboard view to count statuses in JS. | One SQL aggregate (`COUNT(*) FILTER (WHERE …)`) over latest membership per member with a `LEFT JOIN LATERAL` paid sum. |
| `src/app/(dashboard)/reports/page.tsx:13-21` | All memberships + all payments into memory. | `payment.groupBy({by:['mode'], _sum})` + SQL outstanding (reuse the query in `src/lib/hq.ts:55-65`). |
| `src/app/(dashboard)/unpaid/page.tsx:44-52`, `partially-paid/page.tsx:11-22` | All memberships with `member: true` + allocations + payments, filtered in JS. | SQL view `membership_balance` (fee+adm−disc−paid) with `WHERE balance > 0`, cursor pagination (`take 50`). |
| `src/app/(dashboard)/members/page.tsx:12-30` | All members + latest membership + allocations, no pagination. | Cursor pagination + `?q=` search on `memberId`/`fullName`/`phoneNational`. |
| `src/app/(dashboard)/payments/page.tsx:13-20` | Entire payment history, `member: true`, `recordedBy: true`. | `take 50` cursor + `select`. |
| `src/app/api/cron/access-sync/route.ts:26-42` | All access members with nested includes, one `UPDATE` + one tx per changed member (N+1). | Compute status in SQL; `updateMany` per target status; enqueue commands in bulk `createMany`. |
| `src/app/actions/devices.ts:84-97` (`pushAccessListToDevice`) | Sequential update + 4–5 queries per member. | Same as above. |

### Prisma / Postgres on one VPS
- **Singleton:** `src/lib/prisma.ts` is correct for prod (module cache) — keep.
- **Pool:** default `connection_limit = 2*CPU+1` (= 5 on 2 vCPU). Recommend `DATABASE_URL=...?connection_limit=10&pool_timeout=20` for **one** Next.js process; Postgres `max_connections=50`, `shared_buffers=512MB` (2 GB box) / `1GB` (4 GB box), `work_mem=8MB`, `effective_cache_size=1.5GB/3GB`. Run **one** Node process (PM2 `instances: 1`, or 2 with `connection_limit=5` each) — RAM is the constraint, not CPU.
- **Memory hot spots:** receipt rendering is string HTML (cheap — `pdf-lib` is a dependency but unused on the server path; drop it if unused). Attendance charts: verify `TrafficCharts` data is aggregated in SQL (`groupBy` is used at `attendance/page.tsx:193-197` ✅).
- **Next config:** add `output: 'standalone'`, `poweredByHeader: false`, `compress: false` (let Nginx gzip/brotli), `images.unoptimized` unless `sharp` is installed. No `use cache` → no cross-tenant cache risk today; if caching is added later, cache keys **must** include `gymId`.

---

## 6. Broken Tests, Login 500 & Observability (detail)

**Port mismatch — already resolved in config, stale artifacts remain.** `playwright.config.ts:11,28` now use `3060` (matches `package.json:6`). The failing artifact `test-results/release-…-Small-mobile/error-context.md` shows a run against `http://localhost:3000/login?error=InternalError` — i.e. a run from *before* the port fix, against whatever was listening on :3000 then.

**Login 500 root cause.** The login action catches *every* exception and redirects to `?error=InternalError` **without logging it** (`src/app/login/page.tsx:47-57`). In today's environment I verified: DB reachable, migrations up to date, all 5 seed users have valid bcrypt hashes for `password123`, and login succeeds (Playwright test 3 reached `/hq`). The historical failure was therefore an environmental exception at that time (DB container not running on :5433, or migrations `20261110000000_staff_management` — which adds `isActive`/`mustChangePassword` — not yet applied, causing a Prisma P2022 column error). **It cannot be proven after the fact because the error was swallowed** — that is the actual bug to fix (M14).

**Current genuine test failures (reproducible):**
1. `e2e/auth.spec.ts:24` and `:42` expect `/`; seeded admin is `CHAIN_OWNER` → `/hq` (`prisma/seed.js` sets `role: 'CHAIN_OWNER'`, `src/lib/permissions.ts:91`). Fix: log in as `manager.kny@aimrix.demo` for desk flows, add a separate chain-owner test asserting `/hq`.
2. `e2e/release.spec.ts:22` `waitForURL('/')` — same cause.
3. The suite has **zero** security tests (tenant isolation, RBAC, payments, signed receipts).

**Backups.** Schema uses only standard types (no extensions) → `pg_dump -Fc` compatible. Missing: nightly `pg_dump` + retention, WAL archiving for PITR (`archive_mode=on`, `wal-g`/`pgBackRest` to off-box storage), and a tested restore script.

---

## 7. Deployment & Documentation Gaps

Missing files (to be added in Batch 3/4): `src/env.ts` (Zod env validation, imported by `instrumentation.ts` so boot fails fast), `ecosystem.config.cjs` (PM2) **or** `deploy/gymcrm.service` (systemd, `EnvironmentFile=/etc/gymcrm/env`, `TZ=Asia/Kolkata`, `MemoryMax=1.5G`), `deploy/gymcrm-worker.service` + `.timer`, `deploy/nginx.conf` (TLS, HSTS, `client_max_body_size 2m`, overwrite `X-Forwarded-For`, `X-Request-Id`, ADMS `/iclock` location with optional IP allow-list, rate-limit zone for `/login`, `/m/login`, `/api/kiosk`), `scripts/backup.sh` + `scripts/restore.sh`, production `README.md` (install, migrate deploy, seed policy, cron, backups, rotating secrets, device setup).

---

## 8. Execution Plan — 4 PR-sized batches

Each batch: `npx tsc --noEmit` → `npm run build` → `npx prisma validate` (+ `prisma migrate diff` for new migrations) → targeted Playwright/unit tests. Output will be reported verbatim. **Front-desk flows (member CRUD, plans, renewals, partial payments, GST receipts, manual/QR attendance, settings) get a regression Playwright run after every batch.**

### Batch 1 — Critical Security, Tenant Isolation, Auth/RBAC, Financial Atomicity
Fixes: **C1, C2, C3, C4, H1, H2, H3, H4, H5, H11, H12, M2, M3, M5, M7, M8, M9, L1, L4**
1. `src/env.ts` (minimal: secrets only) — remove secret fallbacks in `session.ts`, `proxy.ts`. *(C1)*
2. Migration `batch1_security`: `GymSetting` table + data copy from `Setting` into `default-gym`; `User.sessionVersion`; `AuditLog` new columns + append-only trigger; `Payment.idempotencyKey`, `Membership.idempotencyKey` (nullable, unique per gym); partial unique UTR index; `RateLimit` table; drop `@default("default-gym")` on tenant columns. *(C2, H3, H5, M2, M3, M5)*
3. `src/server/settings.ts` gym-scoped getters/setters; update all 7 call sites. *(C2)*
4. `src/lib/client-ip.ts` with `TRUSTED_PROXY_IPS`; ADMS requires IP match **or** path token; refuse + log. *(C3, H11)*
5. `src/server/billing.ts`: `collectPayment()`, `createMembershipWithPayment()`, `voidPayment()` — Zod, lock, GST, cap, idempotency, audit. `recordPayment`, `renewMembership`, `createMember` call it; forms get a hidden idempotency key and `useActionState` error display (no UI redesign). *(C4, H12, M3, M9)*
6. `requirePageCapability` on every dashboard page + `requireStaff` enforces `mustChangePassword` + session-version check. *(H1, H3, H4)*
7. Login limiter, dummy-hash compare, email normalisation; OTP atomic attempts; kiosk/OTP limiter on Postgres. *(H2, H8, H11)*
8. Finance aggregates gated; `recordedBy` select. *(M7)* · `zod@^4.6.6`. *(L1)*

### Batch 2 — Login 500 Fix, Port/Test Alignment, WhatsApp Status, VPS Cron Migration
Fixes: **H7, H8, H9, M11, M14**, test failures in §6
1. `pino` logger + request ID; replace silent catches on auth/payment/cron paths; login logs the real error; remove "Vercel logs" copy. `/api/health`.
2. Fix `e2e/*` login role/redirect expectations; delete stale `test-results/` & `playwright-report/`.
3. WhatsApp: `DRY_RUN` / `MANUAL_WA_LINK` / `SENT` / `FAILED` statuses (enum migration), no body logging, backoff retry, `wa.me` fallback buttons on receipt & expiring-soon pages.
4. `scripts/worker.ts` (reminders, access-sync, notification retries) with advisory locks + `JobRun` table; `deploy/gymcrm-worker.{service,timer}`; delete `vercel.json`.
5. IST-safe dates in attendance, payment, membership, member actions & members page.

### Batch 3 — PostgreSQL Indexing, N+1/Pagination, Feature Flags, VPS Hardening
Fixes: **H6, H10, M1, M4, M6, M10, M12, M13, L2, L3, L5, L6, L7, L9** + §5 tables
1. Index migration (§5) + `Member.phoneNational` backfill; replace three `REGEXP_REPLACE` scans.
2. `Float → Decimal(12,2)` migration + `Prisma.Decimal` math in `payments.ts` (all GST tests re-run).
3. SQL aggregates + cursor pagination for dashboard, reports, unpaid, partially-paid, members, payments; working search.
4. `Gym.features` flags + `requireFeature()` guard (UI + action + route); default OFF for HQ, member app, payroll, leads.
5. `next.config.ts`: `output:'standalone'`, security headers/CSP, `poweredByHeader:false`, `serverActions.allowedOrigins`; Prisma to `dependencies`; prod log levels.
6. Full Zod `src/env.ts` loaded from `instrumentation.ts`; `.env.example` rewrite; seed prod-guard; consecutive GST invoice numbers; expiring pay links.
7. `deploy/` — systemd (or PM2) units, Nginx template, `scripts/backup.sh` / `restore.sh` (pg_dump nightly + WAL archiving guidance).

### Batch 4 — Automated Test Suite + Production README
1. Vitest unit tests: `computeInclusiveGst`, `membershipBalance`, signing/verify (tamper, expiry, cross-purpose), rate limiter, env validation.
2. Playwright (desktop + 1 mobile project for speed; full matrix nightly): auth (lockout, mustChangePassword, session revocation), **tenant isolation** (Gym A manager cannot read/modify Gym B member/payment/receipt/settings by ID — expect 404/403), RBAC (trainer cannot load `/payments`, `/members`), partial payments (two partial payments → balance; overpay rejected; double-submit → one row), renewals (GST split present, audit row written), signed receipts (valid token 200, tampered 404, other-gym token isolation), ADMS spoof (wrong IP / XFF spoof refused). **Zero skipped security tests.**
3. Production `README.md` (VPS install, env, migrations, worker, backups/restore drill, device onboarding, secret rotation, upgrade procedure).

---

**Phase 1 complete. No application source code has been modified.** Awaiting explicit `"APPROVE BATCH 1"` before any code changes.
