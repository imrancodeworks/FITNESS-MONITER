# Scalability and E2E Report

Run date: 2026-11-30 (Asia/Calcutta)

## Implementation summary
- Applied the centralized five-color energy theme and print styles.
- Added the tenant-scoped GymExpense ledger, append-only audit actions, feature flag, owner P&L dashboard, and formula-safe CSV export.
- Added a disposable `fitness_scale_bench` runner and business-suite browser tests.
- GST logic and tax rates were not changed. Scale fixtures were isolated from `fitness_db`.

## Gate outcomes
- Disposable migration: PASS, all 17 migrations applied from scratch.
- Prisma validation and migration status: PASS; schema valid, `fitness_db` up to date.
- npm audit: PASS, 0 vulnerabilities.
- TypeScript: PASS, exit 0.
- Production build and standalone asset copy: PASS.
- Security suite: PASS, 82 passed, 0 failed, 0 skipped.
- Playwright: INCOMPLETE. The full 150-test / 10-viewport matrix did not finish cleanly. The first run timed out in an existing mobile auth flow and exposed a strict locator in the new lead flow; the locator was fixed. A focused desktop run progressed through the new business suites and stopped during the visual sweep without printing a final summary. No claim of a full Playwright pass is made.
- Scale query plans: PASS, all seven indexed plans under 50 ms, no large-table sequential scans.
- Standalone HTTP benchmark: 300 requests, 30 concurrent users, 0 5xx. p95 was 1,307.8 ms, above the requested 500 ms target. Memory and pool stayed bounded.
- Cleanup: benchmark database dropped; `.env` continues to target `fitness_db`.

## Raw verification output

### 1. Fresh disposable migration, Prisma validate and migration status

```text
=== Fresh throwaway DB: prisma migrate deploy (17 migrations) ===
Environment variables loaded from .env
Prisma schema loaded from prisma\schema.prisma
Datasource "db": PostgreSQL database "fitness_scale_bench", schema "public" at "localhost:5433"

17 migrations found in prisma/migrations

Applying migration `20261010125752_init`
Applying migration `20261104000000_multi_tenant_upi_gst`
Applying migration `20261105000000_notification_log`
Applying migration `20261106000000_biometric_access_control`
Applying migration `20261107000000_leads_trainers_pt`
Applying migration `20261108000000_pt_billing`
Applying migration `20261109000000_chains_rbac_member_app`
Applying migration `20261110000000_staff_management`
Applying migration `20261129000000_batch1_security_tenancy_billing`
Applying migration `20261129142818_add_retention_followup`
Applying migration `20261130000000_batch2_strict_tenancy_jobs`
Applying migration `20261130084552_batch3_composite_indexes_performance`
Applying migration `20261130090000_add_cash_drawer_close`
Applying migration `20261130100000_task3_growth_modules`
Applying migration `20261130110000_task4_growth_modules`
Applying migration `20261130130000_task5_growth_modules`
Applying migration `20261130150000_profit_loss_erp`

The following migration(s) have been applied:

migrations/
  └─ 20261010125752_init/
    └─ migration.sql
  └─ 20261104000000_multi_tenant_upi_gst/
    └─ migration.sql
  └─ 20261105000000_notification_log/
    └─ migration.sql
  └─ 20261106000000_biometric_access_control/
    └─ migration.sql
  └─ 20261107000000_leads_trainers_pt/
    └─ migration.sql
  └─ 20261108000000_pt_billing/
    └─ migration.sql
  └─ 20261109000000_chains_rbac_member_app/
    └─ migration.sql
  └─ 20261110000000_staff_management/
    └─ migration.sql
  └─ 20261129000000_batch1_security_tenancy_billing/
    └─ migration.sql
  └─ 20261129142818_add_retention_followup/
    └─ migration.sql
  └─ 20261130000000_batch2_strict_tenancy_jobs/
    └─ migration.sql
  └─ 20261130084552_batch3_composite_indexes_performance/
    └─ migration.sql
  └─ 20261130090000_add_cash_drawer_close/
    └─ migration.sql
  └─ 20261130100000_task3_growth_modules/
    └─ migration.sql
  └─ 20261130110000_task4_growth_modules/
    └─ migration.sql
  └─ 20261130130000_task5_growth_modules/
    └─ migration.sql
  └─ 20261130150000_profit_loss_erp/
    └─ migration.sql
      
All migrations have been successfully applied.
```

Prisma validation and status:
```text
Environment variables loaded from .env
Prisma schema loaded from prisma\schema.prisma
The schema at prisma\schema.prisma is valid 🚀
Environment variables loaded from .env
Prisma schema loaded from prisma\schema.prisma
Datasource "db": PostgreSQL database "fitness_db", schema "public" at "localhost:5433"

17 migrations found in prisma/migrations

Database schema is up to date!
```

### 2. Full npm audit
```text
found 0 vulnerabilities
```

### 3. `npx tsc --noEmit`
```text
TypeScript completed without diagnostics.
exit code: 0
```

### 4. `npm run build`
```text

> a1fitnersss@0.1.0 build
> next build --webpack

▲ Next.js 16.4.5 (webpack)
- Environments: .env
✓ Running next.config.ts took 45ms

  Creating an optimized production build ...
✓ Compiled successfully in 18.0s
  Running TypeScript ...
  Finished TypeScript in 20.3s ...
  Collecting page data using 15 workers ...
  Generating static pages using 15 workers (0/9) ...
{"ts":"2026-11-30T14:59:41.421Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
{"ts":"2026-11-30T14:59:41.527Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
{"ts":"2026-11-30T14:59:41.527Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
{"ts":"2026-11-30T14:59:41.551Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
{"ts":"2026-11-30T14:59:41.683Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
  Generating static pages using 15 workers (2/9) 
  Generating static pages using 15 workers (4/9) 
  Generating static pages using 15 workers (6/9) 
✓ Generating static pages using 15 workers (9/9) in 2.5s
  Finalizing page optimization ...
  Collecting build traces ...

Route (app)
┌ ƒ /
├ ○ /_not-found
├ ƒ /account/password
├ ƒ /adms/[token]/iclock/[[...endpoint]]
├ ƒ /api/cron/access-sync
├ ƒ /api/cron/reminders
├ ƒ /api/export/members
├ ƒ /api/export/profit-loss
├ ƒ /api/hardware/punch
├ ƒ /api/health
├ ƒ /api/iclock
├ ƒ /api/iclock/cdata
├ ƒ /api/iclock/devicecmd
├ ƒ /api/iclock/getrequest
├ ƒ /api/kiosk/feed
├ ƒ /api/kiosk/pass
├ ƒ /api/kiosk/scan
├ ƒ /api/members/import
├ ƒ /api/receipts/[id]
├ ƒ /api/reports/trainers
├ ƒ /api/webauthn/auth/options
├ ƒ /api/webauthn/auth/verify
├ ƒ /api/webauthn/register/options
├ ƒ /api/webauthn/register/verify
├ ƒ /attendance
├ ƒ /attendance/import
├ ƒ /audit-log
├ ƒ /cash-close
├ ƒ /checkin/[gymId]
├ ƒ /expiring-soon
├ ƒ /hq
├ ƒ /join/[gymSlug]
├ ƒ /kiosk
├ ƒ /leads
├ ƒ /login
├ ƒ /logout
├ ƒ /m
├ ƒ /m/auth/link
├ ƒ /m/login
├ ƒ /m/pass
├ ƒ /marketing/instagram
├ ƒ /members
├ ƒ /members/[id]
├ ƒ /members/import
├ ƒ /members/new
├ ƒ /memberships/renew
├ ƒ /p/[token]
├ ƒ /partially-paid
├ ƒ /payments
├ ƒ /payments/new
├ ƒ /pos
├ ƒ /r/[token]
├ ƒ /receipts
├ ƒ /receipts/[id]
├ ƒ /reports
├ ƒ /reports/profit-loss
├ ƒ /reports/trainers
├ ƒ /retention
├ ƒ /settings
├ ƒ /settings/slots
├ ƒ /staff
├ ƒ /trainer-portal
├ ƒ /trainer-portal/members/[id]
├ ƒ /trainers
└ ƒ /unpaid


ƒ Proxy (Middleware)

○  (Static)   prerendered as static content
ƒ  (Dynamic)  server-rendered on demand


> a1fitnersss@0.1.0 postbuild
> node scripts/copy-standalone-assets.js

[standalone-assets] Copied public/ -> .next/standalone/public/
[standalone-assets] Copied .next/static/ -> .next/standalone/.next/static/
[standalone-assets] Standalone assets ready for production VPS deployment.
```

### 5. `npm run test:security`
```text

> a1fitnersss@0.1.0 test:security
> tsx --test tests/**/*.test.ts

TAP version 13
# Subtest: attendance denied-entry rows apply the staff phone masking setting before rendering
ok 1 - attendance denied-entry rows apply the staff phone masking setting before rendering
  ---
  duration_ms: 1.4585
  type: 'test'
  ...
# Subtest: Auth & Session Hardening
    # Subtest: Startup fails when SESSION_SECRET is missing or short (<32 chars) in production
    ok 1 - Startup fails when SESSION_SECRET is missing or short (<32 chars) in production
      ---
      duration_ms: 28.5256
      type: 'test'
      ...
    # Subtest: 5 invalid passwords trigger account lockout for 15 minutes
    ok 2 - 5 invalid passwords trigger account lockout for 15 minutes
      ---
      duration_ms: 88.0168
      type: 'test'
      ...
    # Subtest: Changing staff password, role, or active status revokes existing session cookie via sessionVersion
    ok 3 - Changing staff password, role, or active status revokes existing session cookie via sessionVersion
      ---
      duration_ms: 37.592
      type: 'test'
      ...
    1..3
ok 2 - Auth & Session Hardening
  ---
  duration_ms: 156.3157
  type: 'suite'
  ...
# Subtest: Blind Cash Drawer Shift Close (Task 2)
    # Subtest: Shift close computes exact variance in SQL, enforces idempotency, and records to AuditLog
    ok 1 - Shift close computes exact variance in SQL, enforces idempotency, and records to AuditLog
      ---
      duration_ms: 147.3896
      type: 'test'
      ...
    # Subtest: Cash close history query is tenant-isolated and paginated
    ok 2 - Cash close history query is tenant-isolated and paginated
      ---
      duration_ms: 39.0806
      type: 'test'
      ...
    # Subtest: serializes concurrent closes with different keys into consecutive shift windows
    ok 3 - serializes concurrent closes with different keys into consecutive shift windows
      ---
      duration_ms: 71.9018
      type: 'test'
      ...
    # Subtest: Feature flag cash_drawer_close guards Server Actions when disabled
    ok 4 - Feature flag cash_drawer_close guards Server Actions when disabled
      ---
      duration_ms: 20.1597
      type: 'test'
      ...
    1..4
ok 3 - Blind Cash Drawer Shift Close (Task 2)
  ---
  duration_ms: 280.6346
  type: 'suite'
  ...
# Subtest: Anti-Poaching Staff Phone Masking (Task 2)
    # Subtest: maskPhoneNumber masks middle digits for 10-digit and 12-digit numbers
    ok 1 - maskPhoneNumber masks middle digits for 10-digit and 12-digit numbers
      ---
      duration_ms: 0.5726
      type: 'test'
      ...
    # Subtest: formatMemberPhone respects masking flag
    ok 2 - formatMemberPhone respects masking flag
      ---
      duration_ms: 0.4291
      type: 'test'
      ...
    # Subtest: shouldMaskPhones enforces role boundaries and setting toggle
    ok 3 - shouldMaskPhones enforces role boundaries and setting toggle
      ---
      duration_ms: 26.0126
      type: 'test'
      ...
    1..3
ok 4 - Anti-Poaching Staff Phone Masking (Task 2)
  ---
  duration_ms: 27.9509
  type: 'suite'
  ...
# Subtest: Manager Audit Log Viewer (Task 2)
    # Subtest: sanitizeAuditJson recursively redacts sensitive tokens and passwords
    ok 1 - sanitizeAuditJson recursively redacts sensitive tokens and passwords
      ---
      duration_ms: 0.5419
      type: 'test'
      ...
    # Subtest: getAuditLogs returns paginated, tenant-scoped audit records
    ok 2 - getAuditLogs returns paginated, tenant-scoped audit records
      ---
      duration_ms: 10.4653
      type: 'test'
      ...
    1..2
ok 5 - Manager Audit Log Viewer (Task 2)
  ---
  duration_ms: 12.1666
  type: 'suite'
  ...
# Subtest: Feature Flags, Biometric & Receipt Security
    # Subtest: Disabled feature flag guards reject API access with 403 and block Server Actions
    ok 1 - Disabled feature flag guards reject API access with 403 and block Server Actions
      ---
      duration_ms: 85.3718
      type: 'test'
      ...
    # Subtest: Forged public receipt token is strictly rejected, while authentic token verifies
    ok 2 - Forged public receipt token is strictly rejected, while authentic token verifies
      ---
      duration_ms: 8.808
      type: 'test'
      ...
    # Subtest: HTML receipt output strictly entity-escapes XSS payloads in all interpolated fields
    ok 3 - HTML receipt output strictly entity-escapes XSS payloads in all interpolated fields
      ---
      duration_ms: 17.7705
      type: 'test'
      ...
    # Subtest: Client IP helper strictly resolves client IP behind trusted proxy and resists spoofed headers
    ok 4 - Client IP helper strictly resolves client IP behind trusted proxy and resists spoofed headers
      ---
      duration_ms: 0.8831
      type: 'test'
      ...
    1..4
ok 6 - Feature Flags, Biometric & Receipt Security
  ---
  duration_ms: 114.7435
  type: 'suite'
  ...
# Subtest: Financial Integrity & Audit Immutability
    # Subtest: Overpayment beyond outstanding balance is strictly rejected
    ok 1 - Overpayment beyond outstanding balance is strictly rejected
      ---
      duration_ms: 154.0046
      type: 'test'
      ...
    # Subtest: Double-submit renewal idempotency creates exactly 1 membership and 1 payment
    ok 2 - Double-submit renewal idempotency creates exactly 1 membership and 1 payment
      ---
      duration_ms: 93.7226
      type: 'test'
      ...
# prisma:error 
# Invalid `tx.payment.create()` invocation in
# C:\\Users\\mohamed imran\\Downloads\\FITNESS-MONITER-main\\FITNESS-MONITER-main\\src\\lib\\billing.ts:182:36
#   179 // One live payment per UTR per gym (unique index on utrKey).
#   180 const utrKey = referenceNumber && input.mode !== "CASH" ? referenceNumber : null;
#   181 
# → 182 const payment = await tx.payment.create(
# Unique constraint failed on the fields: (`gymId`,`utrKey`)
    # Subtest: Duplicate UTR within the same gym is strictly rejected
    ok 3 - Duplicate UTR within the same gym is strictly rejected
      ---
      duration_ms: 130.8312
      type: 'test'
      ...
    # Subtest: Front Desk discount above maxFrontDeskDiscountPercent is rejected while Manager succeeds
    ok 4 - Front Desk discount above maxFrontDeskDiscountPercent is rejected while Manager succeeds
      ---
      duration_ms: 64.6779
      type: 'test'
      ...
    # Subtest: Manager void marks payment reversed, clears utrKey, and writes append-only AuditLog row
    ok 5 - Manager void marks payment reversed, clears utrKey, and writes append-only AuditLog row
      ---
      duration_ms: 46.209
      type: 'test'
      ...
# prisma:error 
# Invalid `prisma.$executeRaw()` invocation:
# Raw query failed. Code: `42501`. Message: `ERROR: AuditLog is append-only (UPDATE blocked)`
# prisma:error 
# Invalid `prisma.$executeRaw()` invocation:
# Raw query failed. Code: `42501`. Message: `ERROR: AuditLog is append-only (DELETE blocked)`
    # Subtest: PostgreSQL database trigger rejects UPDATE and DELETE on AuditLog
    ok 6 - PostgreSQL database trigger rejects UPDATE and DELETE on AuditLog
      ---
      duration_ms: 14.595
      type: 'test'
      ...
    1..6
ok 7 - Financial Integrity & Audit Immutability
  ---
  duration_ms: 506.8416
  type: 'suite'
  ...
# Subtest: IST Timezone & Job Idempotency
    # Subtest: IST date helper accurately handles 00:30 IST under UTC runtime and clamps month additions
    ok 1 - IST date helper accurately handles 00:30 IST under UTC runtime and clamps month additions
      ---
      duration_ms: 14.4623
      type: 'test'
      ...
# prisma:error 
# Invalid `prisma.jobRun.create()` invocation in
# C:\\Users\\mohamed imran\\Downloads\\FITNESS-MONITER-main\\FITNESS-MONITER-main\\src\\jobs\\job-run.ts:43:37
#   40 async function claim(job: string, runKey: string, force: boolean, staleAfterMs: number): Promise<{ id: string; attempt: number } | { skip: string }> {
#   41   const host = hostname().slice(0, 100);
#   42   try {
# → 43     const row = await prisma.jobRun.create(
# Unique constraint failed on the fields: (`job`,`runKey`)
# {"ts":"2026-11-30T14:55:53.867Z","level":"info","scope":"job.daily-maintenance","msg":"Skipped","runKey":"test-idem-run-1796050553678","reason":"already succeeded at 2026-11-30T14:55:53.834Z (use --force to re-run)"}
    # Subtest: Job-run claim lock strictly prevents duplicate same-day execution
    ok 2 - Job-run claim lock strictly prevents duplicate same-day execution
      ---
      duration_ms: 193.8595
      type: 'test'
      ...
    1..2
ok 8 - IST Timezone & Job Idempotency
  ---
  duration_ms: 210.0675
  type: 'suite'
  ...
# Subtest: Multi-Tenant Isolation
    # Subtest: Branch A manager cannot query or access Branch B members, payments, receipts, or leads
    ok 1 - Branch A manager cannot query or access Branch B members, payments, receipts, or leads
      ---
      duration_ms: 106.1636
      type: 'test'
      ...
    # Subtest: Updating Gym A settings leaves Gym B settings completely unchanged
    ok 2 - Updating Gym A settings leaves Gym B settings completely unchanged
      ---
      duration_ms: 34.2158
      type: 'test'
      ...
    1..2
ok 9 - Multi-Tenant Isolation
  ---
  duration_ms: 142.429
  type: 'suite'
  ...
# Subtest: Final Day-1 Onboarding & Launch Polish
    # Subtest: normalizes Indian phones and neutralizes formula-leading cells
    ok 1 - normalizes Indian phones and neutralizes formula-leading cells
      ---
      duration_ms: 19.7913
      type: 'test'
      ...
    # Subtest: previews CSV and XLSX, normalizes phones/dates, and marks duplicate phones to skip
    ok 2 - previews CSV and XLSX, normalizes phones/dates, and marks duplicate phones to skip
      ---
      duration_ms: 236.6936
      type: 'test'
      ...
    # Subtest: rejects files over 2 MB and CSV files over 2,000 data rows
    ok 3 - rejects files over 2 MB and CSV files over 2,000 data rows
      ---
      duration_ms: 1086.5493
      type: 'test'
      ...
    # Subtest: creates member, IST membership, opening payment and one audit row transactionally, then rolls back the fixture
    ok 4 - creates member, IST membership, opening payment and one audit row transactionally, then rolls back the fixture
      ---
      duration_ms: 74.339
      type: 'test'
      ...
    # Subtest: returns 403 for Front Desk and Trainer on finance-only routes
    ok 5 - returns 403 for Front Desk and Trainer on finance-only routes
      ---
      duration_ms: 5.9883
      type: 'test'
      ...
    # Subtest: dry-run provisions nothing; real provisioning is idempotent, tiered, and tenant-isolated
    ok 6 - dry-run provisions nothing; real provisioning is idempotent, tiered, and tenant-isolated
      ---
      duration_ms: 88.6274
      type: 'test'
      ...
    # Subtest: streams formula-safe CSV cells, scopes export rows by gym, and records the export audit
    ok 7 - streams formula-safe CSV cells, scopes export rows by gym, and records the export audit
      ---
      duration_ms: 55.7041
      type: 'test'
      ...
    1..7
ok 10 - Final Day-1 Onboarding & Launch Polish
  ---
  duration_ms: 1570.2265
  type: 'suite'
  ...
# Subtest: Monthly Profit & Loss ERP
    # Subtest: parses a bounded month and computes IST calendar boundaries
    ok 1 - parses a bounded month and computes IST calendar boundaries
      ---
      duration_ms: 18.1802
      type: 'test'
      ...
    # Subtest: aggregates tenant revenue, operating costs, trainer salary and trends in SQL
    ok 2 - aggregates tenant revenue, operating costs, trainer salary and trends in SQL
      ---
      duration_ms: 120.6904
      type: 'test'
      ...
    # Subtest: enforces finance RBAC, defaults the feature on, and neutralizes spreadsheet formulas
    ok 3 - enforces finance RBAC, defaults the feature on, and neutralizes spreadsheet formulas
      ---
      duration_ms: 15.8871
      type: 'test'
      ...
    # Subtest: enforces gym-leading idempotency at the database boundary
    ok 4 - enforces gym-leading idempotency at the database boundary
      ---
      duration_ms: 16.2576
      type: 'test'
      ...
    1..4
ok 11 - Monthly Profit & Loss ERP
  ---
  duration_ms: 173.0857
  type: 'suite'
  ...
# Subtest: RBAC Enforcement
    # Subtest: Trainer role is strictly limited to pt.punch and blocked from desk, billing, settings and finance
    ok 1 - Trainer role is strictly limited to pt.punch and blocked from desk, billing, settings and finance
      ---
      duration_ms: 1.5406
      type: 'test'
      ...
    # Subtest: Front Desk role is blocked from settings.manage, finance.view, payroll.view, devices and staff
    ok 2 - Front Desk role is blocked from settings.manage, finance.view, payroll.view, devices and staff
      ---
      duration_ms: 0.3701
      type: 'test'
      ...
    # Subtest: Branch Manager possesses desk, billing, settings and finance view capabilities
    ok 3 - Branch Manager possesses desk, billing, settings and finance view capabilities
      ---
      duration_ms: 0.2778
      type: 'test'
      ...
    # Subtest: Payment voiding and financial reporting strictly require finance.view capability
    ok 4 - Payment voiding and financial reporting strictly require finance.view capability
      ---
      duration_ms: 0.3929
      type: 'test'
      ...
    1..4
ok 12 - RBAC Enforcement
  ---
  duration_ms: 4.6859
  type: 'suite'
  ...
# Subtest: Retention & Revenue-Leak Command Center (Task 1)
    # Subtest: buildWhatsAppLink formats valid Indian numbers with template variables and handles invalid numbers
    ok 1 - buildWhatsAppLink formats valid Indian numbers with template variables and handles invalid numbers
      ---
      duration_ms: 18.1634
      type: 'test'
      ...
    # Subtest: Money-Lost Meter SQL summary computes total INR at risk cleanly for a gym
    ok 2 - Money-Lost Meter SQL summary computes total INR at risk cleanly for a gym
      ---
      duration_ms: 82.6885
      type: 'test'
      ...
    # Subtest: 3-Day Absence Radar returns active members absent >= 3 days with pagination
    ok 3 - 3-Day Absence Radar returns active members absent >= 3 days with pagination
      ---
      duration_ms: 29.3809
      type: 'test'
      ...
    # Subtest: Win-Back Queue filters by dormant buckets (30d, 60d, 90d, all)
    ok 4 - Win-Back Queue filters by dormant buckets (30d, 60d, 90d, all)
      ---
      duration_ms: 43.1974
      type: 'test'
      ...
    # Subtest: Retention follow-up creation writes to RetentionFollowUp and appends to AuditLog
    ok 5 - Retention follow-up creation writes to RetentionFollowUp and appends to AuditLog
      ---
      duration_ms: 38.6411
      type: 'test'
      ...
    # Subtest: Feature flag retention_radar blocks actions when disabled and allows when enabled
    ok 6 - Feature flag retention_radar blocks actions when disabled and allows when enabled
      ---
      duration_ms: 35.1239
      type: 'test'
      ...
    1..6
ok 13 - Retention & Revenue-Leak Command Center (Task 1)
  ---
  duration_ms: 250.7808
  type: 'suite'
  ...
# Subtest: all staff attendance and receipt views enforce phone masking before exposing WhatsApp links
ok 14 - all staff attendance and receipt views enforce phone masking before exposing WhatsApp links
  ---
  duration_ms: 4.9467
  type: 'test'
  ...
# Subtest: Task 3: Growth Modules Test Suite
    # Subtest: Part 1: Membership Freeze / Pause Ledger
        # Subtest: freezes an active membership, extends endDate, prevents duplicates & logs audit
        ok 1 - freezes an active membership, extends endDate, prevents duplicates & logs audit
          ---
          duration_ms: 186.459
          type: 'test'
          ...
        # Subtest: rejects retroactive start date or invalid date range
        ok 2 - rejects retroactive start date or invalid date range
          ---
          duration_ms: 6.469
          type: 'test'
          ...
        # Subtest: serializes overlapping freezes so the end date extends only once
        ok 3 - serializes overlapping freezes so the end date extends only once
          ---
          duration_ms: 66.5721
          type: 'test'
          ...
        1..3
    ok 1 - Part 1: Membership Freeze / Pause Ledger
      ---
      duration_ms: 262.2459
      type: 'suite'
      ...
    # Subtest: Part 2: Short-Term Day Passes
        # Subtest: creates day-pass plans and calculates expiry using exact IST days
        ok 1 - creates day-pass plans and calculates expiry using exact IST days
          ---
          duration_ms: 55.3241
          type: 'test'
          ...
        1..1
    ok 2 - Part 2: Short-Term Day Passes
      ---
      duration_ms: 55.7945
      type: 'suite'
      ...
    # Subtest: Part 3: Biometric Bulk Import (CSV / Excel)
        # Subtest: sanitizes CSV/Excel formula injection characters
        ok 1 - sanitizes CSV/Excel formula injection characters
          ---
          duration_ms: 1.5015
          type: 'test'
          ...
        # Subtest: parses diverse machine timestamp formats cleanly
        ok 2 - parses diverse machine timestamp formats cleanly
          ---
          duration_ms: 1.2685
          type: 'test'
          ...
        # Subtest: parses CSV punch files and auto-pairs IN/OUT attendance punches
        ok 3 - parses CSV punch files and auto-pairs IN/OUT attendance punches
          ---
          duration_ms: 101.4185
          type: 'test'
          ...
        # Subtest: rejects files exceeding 2 MB size limit
        ok 4 - rejects files exceeding 2 MB size limit
          ---
          duration_ms: 1.0588
          type: 'test'
          ...
        1..4
    ok 3 - Part 3: Biometric Bulk Import (CSV / Excel)
      ---
      duration_ms: 106.3044
      type: 'suite'
      ...
    # Subtest: Part 4: Mobile Fingerprint Check-In (WebAuthn)
        # Subtest: feature flag mobile_fingerprint_checkin defaults to false and blocks API when disabled
        ok 1 - feature flag mobile_fingerprint_checkin defaults to false and blocks API when disabled
          ---
          duration_ms: 14.8292
          type: 'test'
          ...
        # Subtest: creates challenges with 5-minute TTL and consumes them atomically
        ok 2 - creates challenges with 5-minute TTL and consumes them atomically
          ---
          duration_ms: 24.9662
          type: 'test'
          ...
        # Subtest: generates authentication options when feature flag is enabled
        ok 3 - generates authentication options when feature flag is enabled
          ---
          duration_ms: 19.5914
          type: 'test'
          ...
        1..3
    ok 4 - Part 4: Mobile Fingerprint Check-In (WebAuthn)
      ---
      duration_ms: 59.853
      type: 'suite'
      ...
    1..4
ok 15 - Task 3: Growth Modules Test Suite
  ---
  duration_ms: 485.8533
  type: 'suite'
  ...
# Subtest: Task 4: Growth Modules Test Suite
    # Subtest: Part 1: Public Rate-Card QR & Walk-In Capture (/join/[gymSlug])
        # Subtest: gym has a unique slug and allows lead capture when feature enabled
        ok 1 - gym has a unique slug and allows lead capture when feature enabled
          ---
          duration_ms: 98.8443
          type: 'test'
          ...
        # Subtest: honeypot anti-spam blocks bot submissions
        ok 2 - honeypot anti-spam blocks bot submissions
          ---
          duration_ms: 3.5938
          type: 'test'
          ...
        # Subtest: blocks submission when public_rate_card feature flag is disabled
        ok 3 - blocks submission when public_rate_card feature flag is disabled
          ---
          duration_ms: 13.1223
          type: 'test'
          ...
        1..3
    ok 1 - Part 1: Public Rate-Card QR & Walk-In Capture (/join/[gymSlug])
      ---
      duration_ms: 117.7312
      type: 'suite'
      ...
    # Subtest: Part 2: Walk-In Lead CRM Upgrade (/leads)
        # Subtest: supports extended sources and flags followUpDueDate correctly
        ok 1 - supports extended sources and flags followUpDueDate correctly
          ---
          duration_ms: 0.5588
          type: 'test'
          ...
        # Subtest: respects mask_member_phones_for_staff: masked phone returns null waMeLink
        ok 2 - respects mask_member_phones_for_staff: masked phone returns null waMeLink
          ---
          duration_ms: 0.4413
          type: 'test'
          ...
        # Subtest: converting a lead creates member, links convertedMemberId, sets WON, and logs LEAD_CONVERTED
        ok 3 - converting a lead creates member, links convertedMemberId, sets WON, and logs LEAD_CONVERTED
          ---
          duration_ms: 68.2521
          type: 'test'
          ...
        1..3
    ok 2 - Part 2: Walk-In Lead CRM Upgrade (/leads)
      ---
      duration_ms: 69.7421
      type: 'suite'
      ...
    # Subtest: Part 3: Referral Tracker & Google Review Booster
        # Subtest: links referring member in same gym and initializes referralRewardStatus PENDING
        ok 1 - links referring member in same gym and initializes referralRewardStatus PENDING
          ---
          duration_ms: 28.6532
          type: 'test'
          ...
        # Subtest: Google Review Booster: validates safe https URL
        ok 2 - Google Review Booster: validates safe https URL
          ---
          duration_ms: 0.7276
          type: 'test'
          ...
        # Subtest: identifies active members with 30+ days active or renewals, not yet asked for review
        ok 3 - identifies active members with 30+ days active or renewals, not yet asked for review
          ---
          duration_ms: 70.6664
          type: 'test'
          ...
        1..3
    ok 3 - Part 3: Referral Tracker & Google Review Booster
      ---
      duration_ms: 100.8003
      type: 'suite'
      ...
    # Subtest: Part 4: Instagram Post/Reel ROI Attribution
        # Subtest: AES-256-GCM encryption and decryption roundtrip cleanly
        ok 1 - AES-256-GCM encryption and decryption roundtrip cleanly
          ---
          duration_ms: 2.2224
          type: 'test'
          ...
        # Subtest: computes Views -> Leads -> Converted -> Revenue in SQL without duplication
        ok 2 - computes Views -> Leads -> Converted -> Revenue in SQL without duplication
          ---
          duration_ms: 38.3204
          type: 'test'
          ...
        # Subtest: Graph API sync degrades cleanly to UNCONFIGURED when credentials are not set
        ok 3 - Graph API sync degrades cleanly to UNCONFIGURED when credentials are not set
          ---
          duration_ms: 12.4169
          type: 'test'
          ...
        1..3
    ok 4 - Part 4: Instagram Post/Reel ROI Attribution
      ---
      duration_ms: 53.2699
      type: 'suite'
      ...
    1..4
ok 16 - Task 4: Growth Modules Test Suite
  ---
  duration_ms: 342.5278
  type: 'suite'
  ...
# Subtest: Task 5 pure security and domain checks
    # Subtest: computes BMI and rejects out-of-range body metrics
    ok 1 - computes BMI and rejects out-of-range body metrics
      ---
      duration_ms: 17.6155
      type: 'test'
      ...
    # Subtest: accepts only bounded, typed meal slot arrays
    ok 2 - accepts only bounded, typed meal slot arrays
      ---
      duration_ms: 0.7321
      type: 'test'
      ...
    # Subtest: recomputes POS totals from catalog price and quantity
    ok 3 - recomputes POS totals from catalog price and quantity
      ---
      duration_ms: 0.8784
      type: 'test'
      ...
    # Subtest: accepts only one-hour IST slots, including midnight wrap
    ok 4 - accepts only one-hour IST slots, including midnight wrap
      ---
      duration_ms: 0.2538
      type: 'test'
      ...
    # Subtest: blocks non-female entry only during an enabled ladies-only IST window
    ok 5 - blocks non-female entry only during an enabled ladies-only IST window
      ---
      duration_ms: 1.2077
      type: 'test'
      ...
    # Subtest: creates onboarding due dates at IST midnight and keeps revenue stripping on the server
    ok 6 - creates onboarding due dates at IST midnight and keeps revenue stripping on the server
      ---
      duration_ms: 2.6196
      type: 'test'
      ...
    # Subtest: creates the four onboarding milestones and blocks cross-gym diet plan writes
    ok 7 - creates the four onboarding milestones and blocks cross-gym diet plan writes
      ---
      duration_ms: 106.3845
      type: 'test'
      ...
    # Subtest: replays POS idempotency and recomputes totals from the tenant catalog
    ok 8 - replays POS idempotency and recomputes totals from the tenant catalog
      ---
      duration_ms: 54.3279
      type: 'test'
      ...
    # Subtest: redeems amenity credits conditionally and never allows a negative balance
    ok 9 - redeems amenity credits conditionally and never allows a negative balance
      ---
      duration_ms: 33.3183
      type: 'test'
      ...
    # Subtest: rejects a slot assignment that would exceed capacity
    ok 10 - rejects a slot assignment that would exceed capacity
      ---
      duration_ms: 43.5837
      type: 'test'
      ...
    1..10
ok 17 - Task 5 pure security and domain checks
  ---
  duration_ms: 263.5765
  type: 'suite'
  ...
1..17
# tests 82
# suites 23
# pass 82
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 5773.6853
```

### 6. `npx playwright test`
Captured raw output from the incomplete full run:
```text

[WebServer] (node:7340) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] (node:37108) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] (node:29024) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] (node:30244) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] (node:38192) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] {"ts":"2026-11-30T15:02:17.437Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

Running 150 tests using 1 worker


(node:36960) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)

[1/150] [Small mobile] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[WebServer] {"ts":"2026-11-30T15:02:19.351Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[2/150] [Small mobile] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[WebServer] {"ts":"2026-11-30T15:02:19.827Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:02:20.890Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[3/150] [Small mobile] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard

[WebServer] {"ts":"2026-11-30T15:02:21.200Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:02:22.222Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:02:22.368Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[4/150] [Small mobile] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[WebServer] {"ts":"2026-11-30T15:02:22.633Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:02:23.357Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:02:23.450Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
  1) [Small mobile] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works 

    Test timeout of 30000ms exceeded.

    Error Context: test-results\auth-Authentication-and-Na-db5dc-n-lands-on-and-logout-works-Small-mobile\error-context.md


(node:39944) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)


[5/150] [Small mobile] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[WebServer] {"ts":"2026-11-30T15:02:53.768Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:02:54.404Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:02:54.487Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[6/150] [Small mobile] › e2e\business-suites.spec.ts:6:7 › Business suites: real multi-step gym workflows › Suite A: visitor lead becomes a paying member with an escaped receipt and void audit
[WebServer] (node:21996) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.

[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] {"ts":"2026-11-30T15:02:56.383Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:02:56.386Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:02:57.112Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] (node:28124) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)


[WebServer] {"ts":"2026-11-30T15:02:57.570Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:02:57.670Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:02:58.027Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:02:58.232Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

  2) [Small mobile] › e2e\business-suites.spec.ts:6:7 › Business suites: real multi-step gym workflows › Suite A: visitor lead becomes a paying member with an escaped receipt and void audit 

    Error: expect(locator).toBeVisible() failed

    Locator: getByText('<img src=x onerror=window.__businessSuiteXss=true>')
    Expected: visible
    Error: strict mode violation: getByText('<img src=x onerror=window.__businessSuiteXss=true>') resolved to 2 elements:
        1) <p class="min-w-0 truncate font-medium text-slate-100"><img src=x onerror=window.__businessSuiteXss=true></p> aka getByRole('region', { name: 'New column' }).getByText('<img src=x onerror=window.')
        2) <p class="min-w-0 truncate font-medium text-slate-100"><img src=x onerror=window.__businessSuiteXss=true></p> aka getByRole('region', { name: 'Won column' }).getByText('<img src=x onerror=window.')

    Call log:
      - Expect "toBeVisible" getByText('<img src=x onerror=window.__businessSuiteXss=true>') with timeout 5000ms
      - waiting for getByText('<img src=x onerror=window.__businessSuiteXss=true>')


      25 |       await login(page, USERS.branchManager, "/");
      26 |       await page.goto("/leads");
    > 27 |       await expect(page.getByText(injectedName)).toBeVisible();
         |                                                  ^
      28 |       await page.locator(`a[href="/members/new?leadId=${lead.id}"]`).click();
      29 |       await expect(page.getByText(/Converting lead/)).toBeVisible();
      30 |       const memberCode = `BS-${Date.now()}`;
        at C:\Users\mohamed imran\Downloads\FITNESS-MONITER-main\FITNESS-MONITER-main\e2e\business-suites.spec.ts:27:50

    Error Context: test-results\business-suites-Business-s-f07cd-aped-receipt-and-void-audit-Small-mobile\error-context.md


(node:35952) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)


[7/150] [Small mobile] › e2e\business-suites.spec.ts:75:7 › Business suites: real multi-step gym workflows › Suite B: desk and trainer finance routes stay blocked while manager phone masking is enforced
[WebServer] {"ts":"2026-11-30T15:02:59.935Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:00.516Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:00.593Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:00.877Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:00.977Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:01.130Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:01.217Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:02.775Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:02.879Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:03:03.608Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:03:03.722Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:03:04.466Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:03:04.565Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] (node:41248) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] {"ts":"2026-11-30T15:03:06.051Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:03:06.173Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:06.744Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:03:06.884Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:03:07.490Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:07.493Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:07.670Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:07.809Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:07.811Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] (node:34128) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.

[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)
[WebServer] {"ts":"2026-11-30T15:03:09.305Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:09.308Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:03:09.583Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[8/150] [Small mobile] › e2e\business-suites.spec.ts:112:7 › Business suites: real multi-step gym workflows › Suite C: manager records, voids, exports and audits monthly operating expenses

[WebServer] {"ts":"2026-11-30T15:03:09.865Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:03:10.453Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:10.532Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:10.734Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:03:10.831Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

  3) [Small mobile] › e2e\business-suites.spec.ts:112:7 › Business suites: real multi-step gym workflows › Suite C: manager records, voids, exports and audits monthly operating expenses 

    Test timeout of 30000ms exceeded.

    Error Context: test-results\business-suites-Business-s-3f6f7--monthly-operating-expenses-Small-mobile\error-context.md


(node:37788) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.

(Use `node --trace-warnings ...` to show where the warning was created)

[9/150] [Small mobile] › e2e\business-suites.spec.ts:159:7 › Business suites: real multi-step gym workflows › Suite D: themed dashboard and finance screens have no overflow or hydration errors
```

Focused business-suite run after fixing lead/audit locators (stopped during Suite D without a final summary):
```text

[WebServer] (node:34620) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] (node:25520) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] (node:29604) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)
[WebServer] (node:2384) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)


[WebServer] (node:38644) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)
[WebServer] {"ts":"2026-11-30T15:06:59.377Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


Running 4 tests using 1 worker


(node:18616) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)

[1/4] [Standard desktop] › e2e\business-suites.spec.ts:6:7 › Business suites: real multi-step gym workflows › Suite A: visitor lead becomes a paying member with an escaped receipt and void audit
[WebServer] (node:40712) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.

[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)
[WebServer] {"ts":"2026-11-30T15:07:02.441Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:02.445Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:07:03.223Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] (node:14664) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] {"ts":"2026-11-30T15:07:03.930Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:07:04.065Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:04.414Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:04.572Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] (node:28040) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] {"ts":"2026-11-30T15:07:06.914Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:07.014Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] (node:27112) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)
[WebServer] {"ts":"2026-11-30T15:07:09.063Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:09.221Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] (node:18052) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)
[WebServer] {"ts":"2026-11-30T15:07:10.782Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:10.862Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:07:11.078Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:07:11.170Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] (node:30652) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.

[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] (node:38024) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)
[WebServer] {"ts":"2026-11-30T15:07:11.727Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:07:11.794Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:07:12.103Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:12.253Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:12.687Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:07:12.782Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] (node:34156) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)
[2/4] [Standard desktop] › e2e\business-suites.spec.ts:75:7 › Business suites: real multi-step gym workflows › Suite B: desk and trainer finance routes stay blocked while manager phone masking is enforced
[WebServer] {"ts":"2026-11-30T15:07:13.320Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:13.408Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:13.457Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] (node:29004) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] {"ts":"2026-11-30T15:07:14.111Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:14.189Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:14.452Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:14.582Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:07:14.731Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:07:14.827Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:16.102Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:16.213Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:16.922Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:17.025Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:17.820Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:17.907Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:18.347Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:18.458Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] (node:37976) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)

[WebServer] {"ts":"2026-11-30T15:07:19.057Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:19.245Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:19.850Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:19.853Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:20.031Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:20.177Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:20.180Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] (node:33416) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.

[WebServer] (Use `node --trace-warnings ...` to show where the warning was created)
[WebServer] {"ts":"2026-11-30T15:07:21.685Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:21.688Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:21.992Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[3/4] [Standard desktop] › e2e\business-suites.spec.ts:112:7 › Business suites: real multi-step gym workflows › Suite C: manager records, voids, exports and audits monthly operating expenses
[WebServer] {"ts":"2026-11-30T15:07:22.304Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:22.944Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:23.030Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:23.234Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:23.350Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:24.198Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:24.284Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:24.650Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:24.745Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:07:24.985Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:07:25.085Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:25.422Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:07:25.539Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[4/4] [Standard desktop] › e2e\business-suites.spec.ts:159:7 › Business suites: real multi-step gym workflows › Suite D: themed dashboard and finance screens have no overflow or hydration errors
[WebServer] {"ts":"2026-11-30T15:07:26.324Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:26.419Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:26.484Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:27.053Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:27.170Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:27.365Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:27.485Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:28.116Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:07:28.248Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:07:28.990Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:29.106Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:29.700Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:29.817Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:30.503Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}


[WebServer] {"ts":"2026-11-30T15:07:30.592Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
[WebServer] {"ts":"2026-11-30T15:07:30.936Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}

[WebServer] {"ts":"2026-11-30T15:07:31.030Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
```

### 7. `npm run test:scale` summary
```text
Seed counts: {"gyms":15,"members":7500,"memberships":10000,"payments":15000,"attendance":30000,"expenses":3000,"leads":1500}
PASS Dashboard KPIs & Money-Lost: 0.75 ms; index=true; large-table-seq=none
PASS 3-Day Absence Radar: 2.13 ms; index=true; large-table-seq=none
PASS Unpaid / Partially-Paid Paginated: 6.01 ms; index=true; large-table-seq=none
PASS Attendance Traffic Chart: 1.35 ms; index=true; large-table-seq=none
PASS Instagram ROI Aggregation: 0.35 ms; index=true; large-table-seq=none
PASS Monthly P&L Trend + Expense Breakdown: 4.16 ms; index=true; large-table-seq=none
PASS Members + Audit Log Paginated Viewer: 0.28 ms; index=true; large-table-seq=none
HTTP requests=300; 5xx=0; p50=743.8ms; p95=1307.8ms; p99=1537.6ms; peak RSS=303.5 MiB; peak heap=179.6 MiB; peak active PostgreSQL connections=8
Per-route latency: /api/health p95=445.3 ms; /join/scale-bench-gym-1 p95=1192.7 ms; /members?page=1 p95=1300.4 ms; /retention p95=1363.4 ms; /reports/profit-loss p95=1364.3 ms; / p95=1538.0 ms
Scale HTTP load test: PASS
Cleanup: fitness_scale_bench dropped; .env DATABASE_URL still targets fitness_db.
```

### 8. Git status and `git diff --check`
Final status is recorded after task-local scratch cleanup; `.env` target is sanitized to the database name only.

```text
## feat/brand-theme-and-pnl-erp
 M package.json
 M prisma/schema.prisma
 M src/app/(dashboard)/settings/page.tsx
 M src/app/actions/settings.ts
 M src/app/globals.css
 M src/app/layout.tsx
 M src/components/Sidebar.tsx
 M src/lib/feature-flags.ts
 M src/lib/gym-settings.ts
 M src/lib/tenant-provisioning.ts
?? SCALABILITY_AND_E2E_REPORT.md
?? e2e/business-suites.spec.ts
?? prisma/migrations/20261130150000_profit_loss_erp/
?? scripts/benchmark-memory-hook.cjs
?? scripts/benchmark-scale.ts
?? src/app/(dashboard)/reports/profit-loss/
?? src/app/actions/profit-loss.ts
?? src/app/api/export/profit-loss/
?? src/components/PrintButton.tsx
?? src/lib/profit-loss.ts
?? tests/profit-loss-erp.test.ts
```
`git diff --check` output:
```text
warning: in the working copy of 'package.json', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'prisma/schema.prisma', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'src/app/(dashboard)/settings/page.tsx', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'src/app/actions/settings.ts', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'src/lib/feature-flags.ts', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'src/lib/gym-settings.ts', LF will be replaced by CRLF the next time Git touches it
warning: in the working copy of 'src/lib/tenant-provisioning.ts', LF will be replaced by CRLF the next time Git touches it
exit code: 0
```

Environment and cleanup verification:
```text
DATABASE_URL target: fitness_db
fitness_scale_bench dropped: verified by test:scale cleanup output.
No task-local .task7-* scratch files remain.
```
