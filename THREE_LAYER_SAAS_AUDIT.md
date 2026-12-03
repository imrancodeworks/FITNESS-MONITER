# Three-Layer SaaS Security and Go-Live Audit

Audit branch: `feat/three-layer-super-admin`. This is the Step 5 closeout record; replace the scale placeholder with the fresh `npm run test:scale` output before release. Security guarantees are enforced on the server and database, not just by hiding navigation.

## Security model

1. **Layer 1 — tenant lifecycle and tier:** authenticated gym sessions resolve one active gym; expired/suspended subscription state denies tenant access. The tier catalog gives Starter ₹299/month (50 active members, 3 staff, 1 branch; extra packs up to 100), Growth Pro ₹799/month (150 active members, 10 staff, 1 branch; extra packs up to 200), and Enterprise ₹1,799/month (500 active members, 25 staff, unlimited branches; extra packs up to 1,000). Super-Admin can override any gym's limits. A narrowly scoped feature override can grant/deny only its canonical key.
2. **Layer 2 — module setting:** a module must both be entitled and enabled in the tenant's setting. Every gated page, action, and API checks at its server boundary. An ineligible forged `/settings` submission is rejected and emits `UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT`; it never writes the attempted flag.
3. **Layer 3 — RBAC capability:** the verified staff session must hold the capability for the operation. Tenant scoping is applied to every data lookup/mutation; changing role, disabling a user, or resetting a password revokes old sessions.

## Route / Server Action / API Security & Tier Matrix

**Page route matrix.** “Tenant active” means authenticated tenant session and subscription lifecycle check by the dashboard/member/trainer guard. All dashboard route rows are also bounded by Layer 3 capability; Layer 2 is shown where a module-specific gate is required. Core rows have no paid module toggle. Dashboard pages inherit `src/app/(dashboard)/layout.tsx`'s session/lifecycle check.

| Page route | Layer 1 tier/lifecycle | Layer 2 module gate | Layer 3 capability |
|---|---|---|---|
| `/` | active tenant; any tier | none | `desk.operate` |
| `/members`, `/members/new`, `/members/[id]` | active tenant; quota enforced on write | none | `desk.operate` |
| `/members/import` | active tenant; quota enforced per import | none | `finance.view` (as implemented) |
| `/payments`, `/payments/new`, `/memberships/renew`, `/receipts`, `/receipts/[id]` | active tenant; any tier | none | `desk.operate` |
| `/attendance`, `/attendance/import`, `/kiosk` | active tenant; any tier | device/mobile options gated at operation | `desk.operate` |
| `/leads` | active tenant; any tier | `leads_board` | `desk.operate` |
| `/retention` | active tenant; Growth Pro+ (or exact override) | `retention_radar` | `desk.operate` |
| `/cash-close` | active tenant; Growth Pro+ (or exact override) | `cash_drawer_close` | `desk.operate` |
| `/pos` | active tenant; Growth Pro+ (or exact override) | `micro_pos` | `desk.operate` |
| `/settings` | active tenant; any tier for base settings | each feature toggle requires tier entitlement | `settings.manage` |
| `/settings/slots` | active tenant; Enterprise (or exact override) | `slot_booking` | `settings.manage` |
| `/hq` | active tenant; Enterprise (or exact override) | `multi_branch_hq` | `hq.view` |
| `/trainers` | active tenant | `trainer_payroll` where payroll operations are used | `pt.sell` |
| `/reports/trainers` | active tenant; Enterprise (or exact override) | `trainer_payroll` | `payroll.view` |
| `/reports`, `/reports/profit-loss` | active tenant; Growth Pro+ (or exact override for ERP) | `profit_loss_erp` on P&L | `finance.view` |
| `/audit-log` | active tenant; Growth Pro+ (or exact override) | `audit_log_viewer` | `finance.view` |
| `/staff` | active tenant | none | `staff.manage` |
| `/expiring-soon`, `/unpaid`, `/partially-paid` | active tenant | none | `desk.operate` |
| `/marketing/instagram` | active tenant; Growth Pro+ | `instagram_roi` | `desk.operate` |
| `/account/password` | signed-in tenant user | none | self-service only |
| `/trainer-portal`, `/trainer-portal/members/[id]` | active tenant user | none | trainer role / assigned-member scope |
| `/m`, `/m/login` | public/member identity flow | `member_app_otp` where OTP is requested | member ownership and OTP/session verification |
| `/join/[gymSlug]`, `/checkin/[gymId]`, `/p/[token]`, `/r/[token]` | public routes; join rejects unavailable/suspended gym; tokens scoped | public rate card flag where applicable | signed token / gym-scoped flow; no staff identity assumed |
| `/subscription-paused` | tenant lifecycle exception page | none | authenticated tenant session |
| `/login`, `/logout` | public login / session revocation | none | credentials and session version |
| `/super-admin`, `/super-admin/gyms`, `/super-admin/gyms/[id]`, `/super-admin/audit`, `/super-admin/demo`, `/super-admin/login` | separate platform principal, not gym tier | none | platform-admin session plus perimeter/TOTP; never accepts gym cookies |
| `/error`, `/not-found` | no data access | none | no privileged operation |

**API and device route matrix.** Unless marked public/device/cron, endpoints require tenant session, active subscription, a capability, and module entitlement for the specific operation. Tenant IDs come from validated session/device/token context, not untrusted body fields.

| API route | Layer 1 / Layer 2 | Layer 3 / boundary |
|---|---|---|
| `/api/health` | public health response; no tenant data | no mutation |
| `/api/export/members` | active tenant | export capability; gym scoped, row capped, formula prefixes neutralized, audited |
| `/api/export/profit-loss` | Growth Pro+ and `profit_loss_erp` | `finance.view`, gym scoped |
| `/api/reports/trainers` | Enterprise and `trainer_payroll` | `payroll.view`, gym scoped |
| `/api/members/import` | active tenant; active member quota | import capability, bounded upload/rows, gym scoped |
| `/api/receipts/[id]` | active tenant / signed receipt token as route permits | receipt ownership or signed token, gym scoped |
| `/api/webauthn/register/options`, `/api/webauthn/register/verify` | active tenant member | signed-in owner and challenge/origin/RP verification |
| `/api/webauthn/auth/options`, `/api/webauthn/auth/verify` | public challenge, tenant resolved from credential | challenge, credential ownership, origin/RP and replay checks |
| `/api/kiosk/feed`, `/api/kiosk/pass`, `/api/kiosk/scan` | active tenant; kiosk feature where configured | gym-bound kiosk pass and one-time scan/session checks |
| `/api/hardware/punch` | tenant/device enrollment | device secret and gym-bound member lookup |
| `/api/iclock`, `/api/iclock/cdata`, `/api/iclock/devicecmd`, `/api/iclock/getrequest`, `/adms/[token]/iclock/[...endpoint]` | tenant device token; active tenant sync state | per-device push token/IP policy and gym isolation |
| `/api/cron/reminders`, `/api/cron/access-sync` | system jobs | constant-time `CRON_SECRET`; idempotent job claim |
| `/super-admin/api/login`, `/logout`, `/gyms`, `/gyms/[id]`, `/audit`, `/demo/reset`, `/demo/tier`, `/demo/launch`, `/demo/exit` | independent platform control plane | hidden perimeter, same-origin mutation, platform session + TOTP-derived session, rate-limit and append-only platform audit |
| `/m/auth/link`, `/m/pass`, `/r/[token]` | public token exchange | signed short-lived token, one-time/replay controls and tenant binding |
| `/logout` | session revocation | same-site session cookie and version increment |

**Server Action map.** Each action module validates its own input and uses `requireCapability` or a narrower verified-session/device/token boundary. Mutating tenant actions audit in the same transaction where supported. Feature-sensitive actions call `assertFeatureForAction` or the equivalent API/module guard; quotas are checked in the same database transaction immediately before writes.

| Action module | Operations and required controls |
|---|---|
| `auth.ts`, `staff.ts` | login/logout/password, staff CRUD/role/reactivation; self/session checks, `staff.manage`, session revocation, quota transition guard |
| `member.ts`, `membership.ts`, `payment.ts`, `pay-claim.ts`, `freeze.ts`, `referrals.ts` | member lifecycle, renewals, collections/claims, freezes and referrals; tenant scope, desk/finance capabilities, idempotency, amount/discount checks and member quota |
| `attendance.ts`, `attendance-import.ts`, `devices.ts` | attendance/device operations; desk/device authentication, gym-bound device and bounded imports |
| `leads.ts`, `lead-capture.ts` | lead management and public capture; `leads_board`, desk capability, bounded public input |
| `cash-close.ts`, `profit-loss.ts` | cash close and financial ERP; `cash_drawer_close` / `profit_loss_erp`, finance scope and immutable audit |
| `retention.ts`, `instagram.ts` | retention templates/nudges and ROI integration; corresponding module flags, tenant settings, encrypted credentials |
| `settings.ts` | gym/profile/payment/feature configuration; `settings.manage`, server-side entitlement precheck and forged-flag audit rejection |
| `branch.ts`, `trainers.ts` | branch/trainer/payroll; Enterprise module gates, HQ/payroll capabilities and tenant scope |
| `task5.ts`, `member-app.ts` | onboarding, POS, amenity, slot and OTP workflows; exact module gates and role/capacity checks |
| `error-report.ts` | sanitized operational error reporting; no raw secrets or database details |

## Quotas and transactional call sites

| Tier | Active members | Active staff (branch manager/front desk/trainer) | Branches | Enforcement |
|---|---:|---:|---:|---|
| Starter | 50 (packs to 100) | 3 | 1 | Member create, lead conversion, and CSV/XLSX import preflight inside the write transaction; staff create, promotion into a counted role, and reactivation inside transaction |
| Growth Pro | 150 (packs to 200) | 10 | 1 | Same call sites; rejects attempted 151st member / 11th counted staff |
| Enterprise | 500 (packs to 1,000) | 25 | unlimited | Same call sites; a missing stored limit falls back to the plan default, never unlimited; writes still validate session, role, tenant, and billing rules |

Import validates and reserves the complete active-member count before inserting. The 251st/601st path fails atomically. Archived members do not count. No override bypasses subscription lifecycle or RBAC.

## Super-Admin five-ring and demo safety verification

1. **Network perimeter:** optional exact `SUPER_ADMIN_ALLOWED_IPS`, resolved only through the configured trusted proxy hops; failures are hidden as 404.
2. **Shared access header:** optional `SUPER_ADMIN_ACCESS_HEADER` (`Header-Name:secret`); only safe behind a trusted proxy that overwrites client values and a firewall that blocks direct origin bypass.
3. **Separate identity:** platform admin table/session/cookie is distinct from gym roles/cookies; a `CHAIN_OWNER` cookie does not grant platform access.
4. **Strong authentication:** password plus RFC 6238 TOTP, one-time counter replay store, per-admin/IP rate limiting, and lockout after repeated failures.
5. **Audit and data boundary:** `PlatformAuditLog` update/delete trigger rejection and every governance mutation is logged. Demo reset verifies exact `aimrix-demo` row and `isDemo=true`; demo-owned member seed is reconciled/deleted before bounded deterministic recreation; role preview uses a 30-minute expiry and isolated cookie.

Automated coverage resides in `tests/super-admin-security.test.ts`, `tests/entitlements-core.test.ts`, `tests/step3-lockdown.test.ts`, `tests/step4-demo.test.ts`, `tests/three-layer-lockdown.test.ts`, and the `e2e/saas-control-plane.spec.ts` journey. The two E2E viewports use disposable `fitness_e2e`; tenant provisioning writes an immutable audit entry, so cleanup drops the disposable database as a whole instead of weakening triggers or deleting immutable evidence in `fitness_db`.

Seeded production-like gyms must remain `ENTERPRISE`, `ACTIVE`, `isDemo=false`: `aimrix-thiruvanmiyur-aimrix` and `aimrix-koramangala-defaul`.

## Scale and VPS go-live runbook

Step 5 scale run: all 7 SQL plans used Index/Bitmap Index scans with execution below 5.6ms; 300 requests at 30 concurrency had 0/300 5xx (0%); mixed p50/p95/p99 469.6/648.2/671.8ms; `/api/health` 93.3/171.1/181.6ms, `/join/scale-bench-gym-1` 443.5/528.9/544.1ms, `/retention` 478.5/577.1/582.0ms, `/reports/profit-loss` 478.0/575.6/591.1ms, `/members?page=1` 563.2/648.9/652.2ms, `/` 591.0/680.1/729.8ms. Peak RSS 258.5MiB, heap 146.9MiB, peak active Postgres connections 4 (limit 20). `fitness_scale_bench` was dropped and `.env` remained on `fitness_db`. **Latency gate is still open** (648.2ms p95, target <500ms). With query plans under 5.6ms and pool usage under 20%, there is no evidence of slow SQL or pool starvation; even the health route has 171.1ms p95. This measurement was run on Windows with Docker PostgreSQL published at localhost:5433, not a production-like 4GB Linux VPS, so the remaining Node/runtime/host scheduling cost is not isolated. See `SCALABILITY_AND_E2E_REPORT.md`; do not claim release latency acceptance until a profile-guided fix and passing benchmark.

For a single 4GB VPS and one Node process, begin with `connection_limit=20&pool_timeout=10`; divide the connection budget between workers and leave headroom for migrations/jobs/admin. Use PostgreSQL 15/16 on a private network, Nginx TLS with origin access restricted, Node standalone server bound to loopback, environment file mode 0600, separate random 32+ character `SESSION_SECRET`, `RECEIPT_LINK_SECRET`, and `PLATFORM_ADMIN_SECRET`, and a tested encrypted off-host backup. Run `npx prisma migrate deploy`, `npx prisma validate`, `npm run build`, then start `.next/standalone/server.js`; verify `/api/health`, operator perimeter/MFA, a tenant's lifecycle/tier/role denial, member quota, one test payment/receipt, and a restore rehearsal before live onboarding. Create operators with `npm run platform:create-admin`, use `npm run tenant:create` for tenant provisioning, and never run demo reset against a real gym.
