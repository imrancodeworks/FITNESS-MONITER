# v1.0.0 Freeze Verification

Captured on 2026-11-30 from branch `feat/growth-modules`. The `.env` `DATABASE_URL` targets database `fitness_db` on localhost:5433 (credentials omitted). `next.config.ts:17` explicitly sets `productionBrowserSourceMaps: false`.

## Part A — Task 6 proof

### `npx tsc --noEmit`

Exit code: 0. No stdout or stderr.

### `npm audit` (full dependency tree) and `npm ls next sharp`

```text
found 0 vulnerabilities
a1fitnersss@0.1.0 C:\Users\mohamed imran\Downloads\FITNESS-MONITER-main\FITNESS-MONITER-main
└─┬ next@16.4.5
  └── sharp@0.35.5
```

### Task 6 fixes (`FINAL_RELEASE_AUDIT.md` lines 129–132)

```text
Attendance phone masking: src/app/(dashboard)/attendance/page.tsx:399
Receipt list/detail/print phone masking: src/app/(dashboard)/receipts/page.tsx:57,194; src/app/(dashboard)/receipts/[id]/page.tsx:50,68; src/app/api/receipts/[id]/route.ts:48,54; src/lib/receipt.ts:82,84
Cash-close concurrency lock: src/lib/cash-close.ts:93
Membership-freeze row lock: src/lib/membership-freeze.ts:65–68
```

## Part B — Mandatory final gates

### 1. Prisma validate and migration status

`npx prisma validate`:
```text
Environment variables loaded from .env
Prisma schema loaded from prisma\schema.prisma
The schema at prisma\schema.prisma is valid 🚀

```

`npx prisma migrate status`:
```text
Environment variables loaded from .env
Prisma schema loaded from prisma\schema.prisma
Datasource "db": PostgreSQL database "fitness_db", schema "public" at "localhost:5433"

16 migrations found in prisma/migrations

Database schema is up to date!
```


### 2. `npx tsc --noEmit`

Exit code: 0. No stdout or stderr.

### 3. `npm audit` and `npm ls next sharp`

```text
found 0 vulnerabilities
a1fitnersss@0.1.0 C:\Users\mohamed imran\Downloads\FITNESS-MONITER-main\FITNESS-MONITER-main
└─┬ next@16.4.5
  └── sharp@0.35.5
```

### 4. `npm run build`

Full raw output:
```text

> a1fitnersss@0.1.0 build
> next build --webpack

▲ Next.js 16.4.5 (webpack)
- Environments: .env
✓ Running next.config.ts took 54ms

  Creating an optimized production build ...
✓ Compiled successfully in 15.3s
  Running TypeScript ...
  Finished TypeScript in 5.2s ...
  Collecting page data using 15 workers ...
  Generating static pages using 15 workers (0/9) ...
{"ts":"2026-11-30T13:29:49.407Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
{"ts":"2026-11-30T13:29:49.511Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
{"ts":"2026-11-30T13:29:49.554Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
{"ts":"2026-11-30T13:29:49.555Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
{"ts":"2026-11-30T13:29:49.671Z","level":"warn","scope":"app.not-found","msg":"Not found boundary rendered"}
  Generating static pages using 15 workers (2/9)
  Generating static pages using 15 workers (4/9)
  Generating static pages using 15 workers (6/9)
✓ Generating static pages using 15 workers (9/9) in 2.4s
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

Full raw output:
```text

> a1fitnersss@0.1.0 test:security
> tsx --test tests/**/*.test.ts

TAP version 13
# Subtest: attendance denied-entry rows apply the staff phone masking setting before rendering
ok 1 - attendance denied-entry rows apply the staff phone masking setting before rendering
  ---
  duration_ms: 1.523
  type: 'test'
  ...
# Subtest: Auth & Session Hardening
    # Subtest: Startup fails when SESSION_SECRET is missing or short (<32 chars) in production
    ok 1 - Startup fails when SESSION_SECRET is missing or short (<32 chars) in production
      ---
      duration_ms: 21.537
      type: 'test'
      ...
    # Subtest: 5 invalid passwords trigger account lockout for 15 minutes
    ok 2 - 5 invalid passwords trigger account lockout for 15 minutes
      ---
      duration_ms: 109.1326
      type: 'test'
      ...
    # Subtest: Changing staff password, role, or active status revokes existing session cookie via sessionVersion
    ok 3 - Changing staff password, role, or active status revokes existing session cookie via sessionVersion
      ---
      duration_ms: 37.2854
      type: 'test'
      ...
    1..3
ok 2 - Auth & Session Hardening
  ---
  duration_ms: 169.9427
  type: 'suite'
  ...
# Subtest: Blind Cash Drawer Shift Close (Task 2)
    # Subtest: Shift close computes exact variance in SQL, enforces idempotency, and records to AuditLog
    ok 1 - Shift close computes exact variance in SQL, enforces idempotency, and records to AuditLog
      ---
      duration_ms: 136.6859
      type: 'test'
      ...
    # Subtest: Cash close history query is tenant-isolated and paginated
    ok 2 - Cash close history query is tenant-isolated and paginated
      ---
      duration_ms: 44.5017
      type: 'test'
      ...
    # Subtest: serializes concurrent closes with different keys into consecutive shift windows
    ok 3 - serializes concurrent closes with different keys into consecutive shift windows
      ---
      duration_ms: 81.622
      type: 'test'
      ...
    # Subtest: Feature flag cash_drawer_close guards Server Actions when disabled
    ok 4 - Feature flag cash_drawer_close guards Server Actions when disabled
      ---
      duration_ms: 25.0858
      type: 'test'
      ...
    1..4
ok 3 - Blind Cash Drawer Shift Close (Task 2)
  ---
  duration_ms: 290.7069
  type: 'suite'
  ...
# Subtest: Anti-Poaching Staff Phone Masking (Task 2)
    # Subtest: maskPhoneNumber masks middle digits for 10-digit and 12-digit numbers
    ok 1 - maskPhoneNumber masks middle digits for 10-digit and 12-digit numbers
      ---
      duration_ms: 0.7568
      type: 'test'
      ...
    # Subtest: formatMemberPhone respects masking flag
    ok 2 - formatMemberPhone respects masking flag
      ---
      duration_ms: 0.4548
      type: 'test'
      ...
    # Subtest: shouldMaskPhones enforces role boundaries and setting toggle
    ok 3 - shouldMaskPhones enforces role boundaries and setting toggle
      ---
      duration_ms: 21.5993
      type: 'test'
      ...
    1..3
ok 4 - Anti-Poaching Staff Phone Masking (Task 2)
  ---
  duration_ms: 23.5014
  type: 'suite'
  ...
# Subtest: Manager Audit Log Viewer (Task 2)
    # Subtest: sanitizeAuditJson recursively redacts sensitive tokens and passwords
    ok 1 - sanitizeAuditJson recursively redacts sensitive tokens and passwords
      ---
      duration_ms: 0.4242
      type: 'test'
      ...
    # Subtest: getAuditLogs returns paginated, tenant-scoped audit records
    ok 2 - getAuditLogs returns paginated, tenant-scoped audit records
      ---
      duration_ms: 9.6363
      type: 'test'
      ...
    1..2
ok 5 - Manager Audit Log Viewer (Task 2)
  ---
  duration_ms: 10.7388
  type: 'suite'
  ...
# Subtest: Feature Flags, Biometric & Receipt Security
    # Subtest: Disabled feature flag guards reject API access with 403 and block Server Actions
    ok 1 - Disabled feature flag guards reject API access with 403 and block Server Actions
      ---
      duration_ms: 98.2941
      type: 'test'
      ...
    # Subtest: Forged public receipt token is strictly rejected, while authentic token verifies
    ok 2 - Forged public receipt token is strictly rejected, while authentic token verifies
      ---
      duration_ms: 7.9154
      type: 'test'
      ...
    # Subtest: HTML receipt output strictly entity-escapes XSS payloads in all interpolated fields
    ok 3 - HTML receipt output strictly entity-escapes XSS payloads in all interpolated fields
      ---
      duration_ms: 22.5098
      type: 'test'
      ...
    # Subtest: Client IP helper strictly resolves client IP behind trusted proxy and resists spoofed headers
    ok 4 - Client IP helper strictly resolves client IP behind trusted proxy and resists spoofed headers
      ---
      duration_ms: 1.5444
      type: 'test'
      ...
    1..4
ok 6 - Feature Flags, Biometric & Receipt Security
  ---
  duration_ms: 132.5482
  type: 'suite'
  ...
# Subtest: Financial Integrity & Audit Immutability
    # Subtest: Overpayment beyond outstanding balance is strictly rejected
    ok 1 - Overpayment beyond outstanding balance is strictly rejected
      ---
      duration_ms: 188.9013
      type: 'test'
      ...
    # Subtest: Double-submit renewal idempotency creates exactly 1 membership and 1 payment
    ok 2 - Double-submit renewal idempotency creates exactly 1 membership and 1 payment
      ---
      duration_ms: 94.511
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
      duration_ms: 142.0025
      type: 'test'
      ...
    # Subtest: Front Desk discount above maxFrontDeskDiscountPercent is rejected while Manager succeeds
    ok 4 - Front Desk discount above maxFrontDeskDiscountPercent is rejected while Manager succeeds
      ---
      duration_ms: 74.9345
      type: 'test'
      ...
    # Subtest: Manager void marks payment reversed, clears utrKey, and writes append-only AuditLog row
    ok 5 - Manager void marks payment reversed, clears utrKey, and writes append-only AuditLog row
      ---
      duration_ms: 49.1847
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
      duration_ms: 15.0577
      type: 'test'
      ...
    1..6
ok 7 - Financial Integrity & Audit Immutability
  ---
  duration_ms: 567.3812
  type: 'suite'
  ...
# Subtest: IST Timezone & Job Idempotency
    # Subtest: IST date helper accurately handles 00:30 IST under UTC runtime and clamps month additions
    ok 1 - IST date helper accurately handles 00:30 IST under UTC runtime and clamps month additions
      ---
      duration_ms: 19.3703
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
# {"ts":"2026-11-30T13:30:31.352Z","level":"info","scope":"job.daily-maintenance","msg":"Skipped","runKey":"test-idem-run-1796045431140","reason":"already succeeded at 2026-11-30T13:30:31.328Z (use --force to re-run)"}
    # Subtest: Job-run claim lock strictly prevents duplicate same-day execution
    ok 2 - Job-run claim lock strictly prevents duplicate same-day execution
      ---
      duration_ms: 216.9774
      type: 'test'
      ...
    1..2
ok 8 - IST Timezone & Job Idempotency
  ---
  duration_ms: 238.4343
  type: 'suite'
  ...
# Subtest: Multi-Tenant Isolation
    # Subtest: Branch A manager cannot query or access Branch B members, payments, receipts, or leads
    ok 1 - Branch A manager cannot query or access Branch B members, payments, receipts, or leads
      ---
      duration_ms: 104.7633
      type: 'test'
      ...
    # Subtest: Updating Gym A settings leaves Gym B settings completely unchanged
    ok 2 - Updating Gym A settings leaves Gym B settings completely unchanged
      ---
      duration_ms: 32.0083
      type: 'test'
      ...
    1..2
ok 9 - Multi-Tenant Isolation
  ---
  duration_ms: 138.9269
  type: 'suite'
  ...
# Subtest: Final Day-1 Onboarding & Launch Polish
    # Subtest: normalizes Indian phones and neutralizes formula-leading cells
    ok 1 - normalizes Indian phones and neutralizes formula-leading cells
      ---
      duration_ms: 16.6659
      type: 'test'
      ...
    # Subtest: previews CSV and XLSX, normalizes phones/dates, and marks duplicate phones to skip
    ok 2 - previews CSV and XLSX, normalizes phones/dates, and marks duplicate phones to skip
      ---
      duration_ms: 223.4231
      type: 'test'
      ...
    # Subtest: rejects files over 2 MB and CSV files over 2,000 data rows
    ok 3 - rejects files over 2 MB and CSV files over 2,000 data rows
      ---
      duration_ms: 920.0496
      type: 'test'
      ...
    # Subtest: creates member, IST membership, opening payment and one audit row transactionally, then rolls back the fixture
    ok 4 - creates member, IST membership, opening payment and one audit row transactionally, then rolls back the fixture
      ---
      duration_ms: 70.4124
      type: 'test'
      ...
    # Subtest: returns 403 for Front Desk and Trainer on finance-only routes
    ok 5 - returns 403 for Front Desk and Trainer on finance-only routes
      ---
      duration_ms: 5.2338
      type: 'test'
      ...
    # Subtest: dry-run provisions nothing; real provisioning is idempotent, tiered, and tenant-isolated
    ok 6 - dry-run provisions nothing; real provisioning is idempotent, tiered, and tenant-isolated
      ---
      duration_ms: 83.5474
      type: 'test'
      ...
    # Subtest: streams formula-safe CSV cells, scopes export rows by gym, and records the export audit
    ok 7 - streams formula-safe CSV cells, scopes export rows by gym, and records the export audit
      ---
      duration_ms: 57.0798
      type: 'test'
      ...
    1..7
ok 10 - Final Day-1 Onboarding & Launch Polish
  ---
  duration_ms: 1378.8463
  type: 'suite'
  ...
# Subtest: RBAC Enforcement
    # Subtest: Trainer role is strictly limited to pt.punch and blocked from desk, billing, settings and finance
    ok 1 - Trainer role is strictly limited to pt.punch and blocked from desk, billing, settings and finance
      ---
      duration_ms: 1.6285
      type: 'test'
      ...
    # Subtest: Front Desk role is blocked from settings.manage, finance.view, payroll.view, devices and staff
    ok 2 - Front Desk role is blocked from settings.manage, finance.view, payroll.view, devices and staff
      ---
      duration_ms: 0.355
      type: 'test'
      ...
    # Subtest: Branch Manager possesses desk, billing, settings and finance view capabilities
    ok 3 - Branch Manager possesses desk, billing, settings and finance view capabilities
      ---
      duration_ms: 0.194
      type: 'test'
      ...
    # Subtest: Payment voiding and financial reporting strictly require finance.view capability
    ok 4 - Payment voiding and financial reporting strictly require finance.view capability
      ---
      duration_ms: 0.2944
      type: 'test'
      ...
    1..4
ok 11 - RBAC Enforcement
  ---
  duration_ms: 4.439
  type: 'suite'
  ...
# Subtest: Retention & Revenue-Leak Command Center (Task 1)
    # Subtest: buildWhatsAppLink formats valid Indian numbers with template variables and handles invalid numbers
    ok 1 - buildWhatsAppLink formats valid Indian numbers with template variables and handles invalid numbers
      ---
      duration_ms: 17.0178
      type: 'test'
      ...
    # Subtest: Money-Lost Meter SQL summary computes total INR at risk cleanly for a gym
    ok 2 - Money-Lost Meter SQL summary computes total INR at risk cleanly for a gym
      ---
      duration_ms: 83.0332
      type: 'test'
      ...
    # Subtest: 3-Day Absence Radar returns active members absent >= 3 days with pagination
    ok 3 - 3-Day Absence Radar returns active members absent >= 3 days with pagination
      ---
      duration_ms: 27.7396
      type: 'test'
      ...
    # Subtest: Win-Back Queue filters by dormant buckets (30d, 60d, 90d, all)
    ok 4 - Win-Back Queue filters by dormant buckets (30d, 60d, 90d, all)
      ---
      duration_ms: 47.4577
      type: 'test'
      ...
    # Subtest: Retention follow-up creation writes to RetentionFollowUp and appends to AuditLog
    ok 5 - Retention follow-up creation writes to RetentionFollowUp and appends to AuditLog
      ---
      duration_ms: 55.7369
      type: 'test'
      ...
    # Subtest: Feature flag retention_radar blocks actions when disabled and allows when enabled
    ok 6 - Feature flag retention_radar blocks actions when disabled and allows when enabled
      ---
      duration_ms: 23.8148
      type: 'test'
      ...
    1..6
ok 12 - Retention & Revenue-Leak Command Center (Task 1)
  ---
  duration_ms: 257.7369
  type: 'suite'
  ...
# Subtest: all staff attendance and receipt views enforce phone masking before exposing WhatsApp links
ok 13 - all staff attendance and receipt views enforce phone masking before exposing WhatsApp links
  ---
  duration_ms: 7.4404
  type: 'test'
  ...
# Subtest: Task 3: Growth Modules Test Suite
    # Subtest: Part 1: Membership Freeze / Pause Ledger
        # Subtest: freezes an active membership, extends endDate, prevents duplicates & logs audit
        ok 1 - freezes an active membership, extends endDate, prevents duplicates & logs audit
          ---
          duration_ms: 234.6494
          type: 'test'
          ...
        # Subtest: rejects retroactive start date or invalid date range
        ok 2 - rejects retroactive start date or invalid date range
          ---
          duration_ms: 8.0958
          type: 'test'
          ...
        # Subtest: serializes overlapping freezes so the end date extends only once
        ok 3 - serializes overlapping freezes so the end date extends only once
          ---
          duration_ms: 78.1465
          type: 'test'
          ...
        1..3
    ok 1 - Part 1: Membership Freeze / Pause Ledger
      ---
      duration_ms: 323.9067
      type: 'suite'
      ...
    # Subtest: Part 2: Short-Term Day Passes
        # Subtest: creates day-pass plans and calculates expiry using exact IST days
        ok 1 - creates day-pass plans and calculates expiry using exact IST days
          ---
          duration_ms: 63.1748
          type: 'test'
          ...
        1..1
    ok 2 - Part 2: Short-Term Day Passes
      ---
      duration_ms: 63.8521
      type: 'suite'
      ...
    # Subtest: Part 3: Biometric Bulk Import (CSV / Excel)
        # Subtest: sanitizes CSV/Excel formula injection characters
        ok 1 - sanitizes CSV/Excel formula injection characters
          ---
          duration_ms: 0.6572
          type: 'test'
          ...
        # Subtest: parses diverse machine timestamp formats cleanly
        ok 2 - parses diverse machine timestamp formats cleanly
          ---
          duration_ms: 1.0567
          type: 'test'
          ...
        # Subtest: parses CSV punch files and auto-pairs IN/OUT attendance punches
        ok 3 - parses CSV punch files and auto-pairs IN/OUT attendance punches
          ---
          duration_ms: 101.2466
          type: 'test'
          ...
        # Subtest: rejects files exceeding 2 MB size limit
        ok 4 - rejects files exceeding 2 MB size limit
          ---
          duration_ms: 0.5976
          type: 'test'
          ...
        1..4
    ok 3 - Part 3: Biometric Bulk Import (CSV / Excel)
      ---
      duration_ms: 104.4121
      type: 'suite'
      ...
    # Subtest: Part 4: Mobile Fingerprint Check-In (WebAuthn)
        # Subtest: feature flag mobile_fingerprint_checkin defaults to false and blocks API when disabled
        ok 1 - feature flag mobile_fingerprint_checkin defaults to false and blocks API when disabled
          ---
          duration_ms: 16.6596
          type: 'test'
          ...
        # Subtest: creates challenges with 5-minute TTL and consumes them atomically
        ok 2 - creates challenges with 5-minute TTL and consumes them atomically
          ---
          duration_ms: 23.1668
          type: 'test'
          ...
        # Subtest: generates authentication options when feature flag is enabled
        ok 3 - generates authentication options when feature flag is enabled
          ---
          duration_ms: 18.3611
          type: 'test'
          ...
        1..3
    ok 4 - Part 4: Mobile Fingerprint Check-In (WebAuthn)
      ---
      duration_ms: 58.7257
      type: 'suite'
      ...
    1..4
ok 14 - Task 3: Growth Modules Test Suite
  ---
  duration_ms: 551.8792
  type: 'suite'
  ...
# Subtest: Task 4: Growth Modules Test Suite
    # Subtest: Part 1: Public Rate-Card QR & Walk-In Capture (/join/[gymSlug])
        # Subtest: gym has a unique slug and allows lead capture when feature enabled
        ok 1 - gym has a unique slug and allows lead capture when feature enabled
          ---
          duration_ms: 97.002
          type: 'test'
          ...
        # Subtest: honeypot anti-spam blocks bot submissions
        ok 2 - honeypot anti-spam blocks bot submissions
          ---
          duration_ms: 3.1455
          type: 'test'
          ...
        # Subtest: blocks submission when public_rate_card feature flag is disabled
        ok 3 - blocks submission when public_rate_card feature flag is disabled
          ---
          duration_ms: 15.0136
          type: 'test'
          ...
        1..3
    ok 1 - Part 1: Public Rate-Card QR & Walk-In Capture (/join/[gymSlug])
      ---
      duration_ms: 116.89
      type: 'suite'
      ...
    # Subtest: Part 2: Walk-In Lead CRM Upgrade (/leads)
        # Subtest: supports extended sources and flags followUpDueDate correctly
        ok 1 - supports extended sources and flags followUpDueDate correctly
          ---
          duration_ms: 0.571
          type: 'test'
          ...
        # Subtest: respects mask_member_phones_for_staff: masked phone returns null waMeLink
        ok 2 - respects mask_member_phones_for_staff: masked phone returns null waMeLink
          ---
          duration_ms: 0.6186
          type: 'test'
          ...
        # Subtest: converting a lead creates member, links convertedMemberId, sets WON, and logs LEAD_CONVERTED
        ok 3 - converting a lead creates member, links convertedMemberId, sets WON, and logs LEAD_CONVERTED
          ---
          duration_ms: 42.923
          type: 'test'
          ...
        1..3
    ok 2 - Part 2: Walk-In Lead CRM Upgrade (/leads)
      ---
      duration_ms: 44.6227
      type: 'suite'
      ...
    # Subtest: Part 3: Referral Tracker & Google Review Booster
        # Subtest: links referring member in same gym and initializes referralRewardStatus PENDING
        ok 1 - links referring member in same gym and initializes referralRewardStatus PENDING
          ---
          duration_ms: 15.3787
          type: 'test'
          ...
        # Subtest: Google Review Booster: validates safe https URL
        ok 2 - Google Review Booster: validates safe https URL
          ---
          duration_ms: 0.9158
          type: 'test'
          ...
        # Subtest: identifies active members with 30+ days active or renewals, not yet asked for review
        ok 3 - identifies active members with 30+ days active or renewals, not yet asked for review
          ---
          duration_ms: 73.5969
          type: 'test'
          ...
        1..3
    ok 3 - Part 3: Referral Tracker & Google Review Booster
      ---
      duration_ms: 90.8375
      type: 'suite'
      ...
    # Subtest: Part 4: Instagram Post/Reel ROI Attribution
        # Subtest: AES-256-GCM encryption and decryption roundtrip cleanly
        ok 1 - AES-256-GCM encryption and decryption roundtrip cleanly
          ---
          duration_ms: 2.6999
          type: 'test'
          ...
        # Subtest: computes Views -> Leads -> Converted -> Revenue in SQL without duplication
        ok 2 - computes Views -> Leads -> Converted -> Revenue in SQL without duplication
          ---
          duration_ms: 42.1993
          type: 'test'
          ...
        # Subtest: Graph API sync degrades cleanly to UNCONFIGURED when credentials are not set
        ok 3 - Graph API sync degrades cleanly to UNCONFIGURED when credentials are not set
          ---
          duration_ms: 11.0812
          type: 'test'
          ...
        1..3
    ok 4 - Part 4: Instagram Post/Reel ROI Attribution
      ---
      duration_ms: 56.2924
      type: 'suite'
      ...
    1..4
ok 15 - Task 4: Growth Modules Test Suite
  ---
  duration_ms: 309.5844
  type: 'suite'
  ...
# Subtest: Task 5 pure security and domain checks
    # Subtest: computes BMI and rejects out-of-range body metrics
    ok 1 - computes BMI and rejects out-of-range body metrics
      ---
      duration_ms: 26.7096
      type: 'test'
      ...
    # Subtest: accepts only bounded, typed meal slot arrays
    ok 2 - accepts only bounded, typed meal slot arrays
      ---
      duration_ms: 1.2875
      type: 'test'
      ...
    # Subtest: recomputes POS totals from catalog price and quantity
    ok 3 - recomputes POS totals from catalog price and quantity
      ---
      duration_ms: 0.862
      type: 'test'
      ...
    # Subtest: accepts only one-hour IST slots, including midnight wrap
    ok 4 - accepts only one-hour IST slots, including midnight wrap
      ---
      duration_ms: 0.3901
      type: 'test'
      ...
    # Subtest: blocks non-female entry only during an enabled ladies-only IST window
    ok 5 - blocks non-female entry only during an enabled ladies-only IST window
      ---
      duration_ms: 1.0994
      type: 'test'
      ...
    # Subtest: creates onboarding due dates at IST midnight and keeps revenue stripping on the server
    ok 6 - creates onboarding due dates at IST midnight and keeps revenue stripping on the server
      ---
      duration_ms: 3.4402
      type: 'test'
      ...
    # Subtest: creates the four onboarding milestones and blocks cross-gym diet plan writes
    ok 7 - creates the four onboarding milestones and blocks cross-gym diet plan writes
      ---
      duration_ms: 127.0237
      type: 'test'
      ...
    # Subtest: replays POS idempotency and recomputes totals from the tenant catalog
    ok 8 - replays POS idempotency and recomputes totals from the tenant catalog
      ---
      duration_ms: 62.5418
      type: 'test'
      ...
    # Subtest: redeems amenity credits conditionally and never allows a negative balance
    ok 9 - redeems amenity credits conditionally and never allows a negative balance
      ---
      duration_ms: 35.2105
      type: 'test'
      ...
    # Subtest: rejects a slot assignment that would exceed capacity
    ok 10 - rejects a slot assignment that would exceed capacity
      ---
      duration_ms: 60.0013
      type: 'test'
      ...
    1..10
ok 16 - Task 5 pure security and domain checks
  ---
  duration_ms: 323.2731
  type: 'suite'
  ...
1..16
# tests 78
# suites 22
# pass 78
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 5844.6614
```

### 6. `npx playwright test`

Full raw output:
```text

Running 110 tests using 1 worker



(node:36804) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)
[1/110] [Small mobile] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[2/110] [Small mobile] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[3/110] [Small mobile] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard
[4/110] [Small mobile] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[5/110] [Small mobile] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[6/110] [Small mobile] › e2e\release.spec.ts:8:7 › Release Verification › Task 5: Diet plan and onboarding work from a member profile
[7/110] [Small mobile] › e2e\release.spec.ts:36:7 › Release Verification › Task 5: POS is hidden when its feature flag is off
[8/110] [Small mobile] › e2e\release.spec.ts:48:7 › Release Verification › Capture screenshots of all key routes
[9/110] [Small mobile] › e2e\release.spec.ts:131:7 › Release Verification › Task 4: Public rate card loads without login
[10/110] [Small mobile] › e2e\release.spec.ts:139:7 › Release Verification › Task 4: Instagram ROI page loads when feature enabled
[11/110] [Small mobile] › e2e\release.spec.ts:154:7 › Release Verification › Receipt opens as a printable receipt

(node:33460) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)

[12/110] [Mobile 360] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[13/110] [Mobile 360] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[14/110] [Mobile 360] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard
[15/110] [Mobile 360] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[16/110] [Mobile 360] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[17/110] [Mobile 360] › e2e\release.spec.ts:8:7 › Release Verification › Task 5: Diet plan and onboarding work from a member profile
[18/110] [Mobile 360] › e2e\release.spec.ts:36:7 › Release Verification › Task 5: POS is hidden when its feature flag is off
[19/110] [Mobile 360] › e2e\release.spec.ts:48:7 › Release Verification › Capture screenshots of all key routes
[20/110] [Mobile 360] › e2e\release.spec.ts:131:7 › Release Verification › Task 4: Public rate card loads without login
[21/110] [Mobile 360] › e2e\release.spec.ts:139:7 › Release Verification › Task 4: Instagram ROI page loads when feature enabled
[22/110] [Mobile 360] › e2e\release.spec.ts:154:7 › Release Verification › Receipt opens as a printable receipt
(node:14772) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)


[23/110] [Mobile 390] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[24/110] [Mobile 390] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[25/110] [Mobile 390] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard
[26/110] [Mobile 390] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[27/110] [Mobile 390] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[28/110] [Mobile 390] › e2e\release.spec.ts:8:7 › Release Verification › Task 5: Diet plan and onboarding work from a member profile
[29/110] [Mobile 390] › e2e\release.spec.ts:36:7 › Release Verification › Task 5: POS is hidden when its feature flag is off
[30/110] [Mobile 390] › e2e\release.spec.ts:48:7 › Release Verification › Capture screenshots of all key routes
[31/110] [Mobile 390] › e2e\release.spec.ts:131:7 › Release Verification › Task 4: Public rate card loads without login
[32/110] [Mobile 390] › e2e\release.spec.ts:139:7 › Release Verification › Task 4: Instagram ROI page loads when feature enabled
[33/110] [Mobile 390] › e2e\release.spec.ts:154:7 › Release Verification › Receipt opens as a printable receipt
(node:40940) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)


[34/110] [Large mobile] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[35/110] [Large mobile] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[36/110] [Large mobile] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard
[37/110] [Large mobile] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[38/110] [Large mobile] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[39/110] [Large mobile] › e2e\release.spec.ts:8:7 › Release Verification › Task 5: Diet plan and onboarding work from a member profile
[40/110] [Large mobile] › e2e\release.spec.ts:36:7 › Release Verification › Task 5: POS is hidden when its feature flag is off
[41/110] [Large mobile] › e2e\release.spec.ts:48:7 › Release Verification › Capture screenshots of all key routes
[42/110] [Large mobile] › e2e\release.spec.ts:131:7 › Release Verification › Task 4: Public rate card loads without login
[43/110] [Large mobile] › e2e\release.spec.ts:139:7 › Release Verification › Task 4: Instagram ROI page loads when feature enabled
[44/110] [Large mobile] › e2e\release.spec.ts:154:7 › Release Verification › Receipt opens as a printable receipt
(node:34820) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)


[45/110] [Tablet portrait] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[46/110] [Tablet portrait] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[47/110] [Tablet portrait] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard
[48/110] [Tablet portrait] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[49/110] [Tablet portrait] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[50/110] [Tablet portrait] › e2e\release.spec.ts:8:7 › Release Verification › Task 5: Diet plan and onboarding work from a member profile
[51/110] [Tablet portrait] › e2e\release.spec.ts:36:7 › Release Verification › Task 5: POS is hidden when its feature flag is off
[52/110] [Tablet portrait] › e2e\release.spec.ts:48:7 › Release Verification › Capture screenshots of all key routes
[53/110] [Tablet portrait] › e2e\release.spec.ts:131:7 › Release Verification › Task 4: Public rate card loads without login
[54/110] [Tablet portrait] › e2e\release.spec.ts:139:7 › Release Verification › Task 4: Instagram ROI page loads when feature enabled
[55/110] [Tablet portrait] › e2e\release.spec.ts:154:7 › Release Verification › Receipt opens as a printable receipt
(node:27456) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)


[56/110] [Tablet landscape] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[57/110] [Tablet landscape] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[58/110] [Tablet landscape] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard
[59/110] [Tablet landscape] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[60/110] [Tablet landscape] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[61/110] [Tablet landscape] › e2e\release.spec.ts:8:7 › Release Verification › Task 5: Diet plan and onboarding work from a member profile
[62/110] [Tablet landscape] › e2e\release.spec.ts:36:7 › Release Verification › Task 5: POS is hidden when its feature flag is off
[63/110] [Tablet landscape] › e2e\release.spec.ts:48:7 › Release Verification › Capture screenshots of all key routes
[64/110] [Tablet landscape] › e2e\release.spec.ts:131:7 › Release Verification › Task 4: Public rate card loads without login
[65/110] [Tablet landscape] › e2e\release.spec.ts:139:7 › Release Verification › Task 4: Instagram ROI page loads when feature enabled
[66/110] [Tablet landscape] › e2e\release.spec.ts:154:7 › Release Verification › Receipt opens as a printable receipt

(node:41852) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)

[67/110] [Small laptop] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[68/110] [Small laptop] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[69/110] [Small laptop] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard
[70/110] [Small laptop] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[71/110] [Small laptop] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[72/110] [Small laptop] › e2e\release.spec.ts:8:7 › Release Verification › Task 5: Diet plan and onboarding work from a member profile
[73/110] [Small laptop] › e2e\release.spec.ts:36:7 › Release Verification › Task 5: POS is hidden when its feature flag is off
[74/110] [Small laptop] › e2e\release.spec.ts:48:7 › Release Verification › Capture screenshots of all key routes
[75/110] [Small laptop] › e2e\release.spec.ts:131:7 › Release Verification › Task 4: Public rate card loads without login
[76/110] [Small laptop] › e2e\release.spec.ts:139:7 › Release Verification › Task 4: Instagram ROI page loads when feature enabled
[77/110] [Small laptop] › e2e\release.spec.ts:154:7 › Release Verification › Receipt opens as a printable receipt

(node:35764) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)

[78/110] [Standard desktop] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[79/110] [Standard desktop] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[80/110] [Standard desktop] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard
[81/110] [Standard desktop] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[82/110] [Standard desktop] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[83/110] [Standard desktop] › e2e\release.spec.ts:8:7 › Release Verification › Task 5: Diet plan and onboarding work from a member profile
[84/110] [Standard desktop] › e2e\release.spec.ts:36:7 › Release Verification › Task 5: POS is hidden when its feature flag is off
[85/110] [Standard desktop] › e2e\release.spec.ts:48:7 › Release Verification › Capture screenshots of all key routes
[86/110] [Standard desktop] › e2e\release.spec.ts:131:7 › Release Verification › Task 4: Public rate card loads without login
[87/110] [Standard desktop] › e2e\release.spec.ts:139:7 › Release Verification › Task 4: Instagram ROI page loads when feature enabled
[88/110] [Standard desktop] › e2e\release.spec.ts:154:7 › Release Verification › Receipt opens as a printable receipt
(node:40048) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)


[89/110] [Large desktop] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[90/110] [Large desktop] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[91/110] [Large desktop] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard
[92/110] [Large desktop] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[93/110] [Large desktop] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[94/110] [Large desktop] › e2e\release.spec.ts:8:7 › Release Verification › Task 5: Diet plan and onboarding work from a member profile
[95/110] [Large desktop] › e2e\release.spec.ts:36:7 › Release Verification › Task 5: POS is hidden when its feature flag is off
[96/110] [Large desktop] › e2e\release.spec.ts:48:7 › Release Verification › Capture screenshots of all key routes
[97/110] [Large desktop] › e2e\release.spec.ts:131:7 › Release Verification › Task 4: Public rate card loads without login
[98/110] [Large desktop] › e2e\release.spec.ts:139:7 › Release Verification › Task 4: Instagram ROI page loads when feature enabled
[99/110] [Large desktop] › e2e\release.spec.ts:154:7 › Release Verification › Receipt opens as a printable receipt

(node:38604) Warning: The 'NO_COLOR' env is ignored due to the 'FORCE_COLOR' env being set.
(Use `node --trace-warnings ...` to show where the warning was created)

[100/110] [Ultrawide] › e2e\auth.spec.ts:5:7 › Authentication and Navigation › Unauthenticated user is redirected to login
[101/110] [Ultrawide] › e2e\auth.spec.ts:10:7 › Authentication and Navigation › Invalid login shows error
[102/110] [Ultrawide] › e2e\auth.spec.ts:20:7 › Authentication and Navigation › Chain owner lands on the HQ dashboard
[103/110] [Ultrawide] › e2e\auth.spec.ts:24:7 › Authentication and Navigation › Branch staff login lands on / and logout works
[104/110] [Ultrawide] › e2e\auth.spec.ts:41:7 › Authentication and Navigation › Navigation drawer opens and closes on small screens
[105/110] [Ultrawide] › e2e\release.spec.ts:8:7 › Release Verification › Task 5: Diet plan and onboarding work from a member profile
[106/110] [Ultrawide] › e2e\release.spec.ts:36:7 › Release Verification › Task 5: POS is hidden when its feature flag is off
[107/110] [Ultrawide] › e2e\release.spec.ts:48:7 › Release Verification › Capture screenshots of all key routes
[108/110] [Ultrawide] › e2e\release.spec.ts:131:7 › Release Verification › Task 4: Public rate card loads without login
[109/110] [Ultrawide] › e2e\release.spec.ts:139:7 › Release Verification › Task 4: Instagram ROI page loads when feature enabled
[110/110] [Ultrawide] › e2e\release.spec.ts:154:7 › Release Verification › Receipt opens as a printable receipt
  110 passed (2.3m)
PLAYWRIGHT_EXIT=0
```

### 7. Git status and diff check

The working tree contains the intended v1.0.0 implementation and verification report; no temporary audit or browser-cache files are tracked. `git diff --check` exits 0 with no whitespace errors.
```text
## feat/growth-modules
 M README.md
 M next.config.ts
 M package.json
 M src/app/(dashboard)/members/page.tsx
 M src/lib/auth-guard.ts
?? FINAL_V1_FREEZE_VERIFICATION.md
?? scripts/onboard-gym.ts
?? src/app/(dashboard)/error.tsx
?? src/app/(dashboard)/members/import/
?? src/app/actions/error-report.ts
?? src/app/api/export/
?? src/app/api/members/
?? src/app/error.tsx
?? src/app/not-found.tsx
?? src/components/members/
?? src/lib/member-export.ts
?? src/lib/member-import.ts
?? src/lib/tenant-provisioning.ts
?? tests/onboarding-kit.test.ts

git diff --check: exit 0 (no whitespace errors)
