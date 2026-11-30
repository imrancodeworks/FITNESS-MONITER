# Final Release Audit — Task 6

Date: 2026-11-30 (Asia/Kolkata)  
Repository: feat/growth-modules, baseline commit f6dadbc (Task 5).  
Scope: complete src/app/, shared domain libraries, migrations, and Tasks 1–5 integration.  
Release result: **conditional go** after applying the checks below to the target VPS; source privacy fixes are included here. No GST calculations, WhatsApp provider/API integrations, or cloud AI behavior were changed.

## Final scorecard

| Area | Score / 10 | Evidence and remaining boundary |
|---|---:|---|
| Security | 8.5 | Auth/RBAC, feature gates, append-only audit trigger, security headers, secret validation, dependency audit clean; target-VPS configuration still needs client-specific validation. |
| Multi-Tenant Isolation | 8.5 | Tenant IDs are present in reviewed page/action query patterns; fresh migration and existing isolation regression suite pass. |
| Financial Integrity | 8.5 | Transactional server-side totals and database idempotency indexes; close/void records remain append-only and auditable. |
| Performance / Scalability | 7.5 | Explicit page caps and tenant indexes; live seeded-database EXPLAIN plans below are small-fixture measurements, not a load test. |
| VPS Readiness | 8.5 | Standalone build, static copy, health/header check, secrets, and both job dry-runs passed on this host. Linux service/TLS/backup restore still need client VPS rehearsal. |
| Automated Test Coverage | 8.0 | Security suite 71/71 passed; standalone production Playwright passed all 110 cases across ten viewports with no hydration warnings. |

## Verification evidence

- 16 migrations were applied to a new disposable database from scratch; it was dropped afterward. prisma validate passed and the configured database reports “Database schema is up to date!”.
- npm audit: found 0 vulnerabilities. npm ls next sharp: next@16.4.5, nested sharp@0.35.5.
- npx tsc --noEmit: passed after source edits.
- npm run build: passed; postbuild copied public/ and .next/static/ into .next/standalone.
- Production standalone smoke: /api/health 200; CSP, Permissions-Policy, X-Frame-Options, nosniff, Referrer-Policy, and HSTS present; login CSS 200; enabled public join routes 200; disabled WebAuthn auth options 403.
- Standalone startup with missing and short production SESSION_SECRET exited 1 in both cases.
- Both VPS jobs with --dry-run: SUCCEEDED, dryRun true, zero job errors.
- Security tests after fixes: 71 passed, 0 failed, 0 skipped. Standalone production Playwright: 110 passed, 0 failed, 0 skipped; 0 hydration warning lines.

## Route and capability / feature security matrix

All dashboard pages perform a page-level requirePageCapability(...) (the dashboard layout/proxy are not relied on as the only boundary). Listed query access is tenant-scoped by the selected gym/context. Feature-sensitive routes repeat their flag guard at page and action/API boundary where mutation or data access exists.

| Route | Boundary / capability | Tenant or feature scope |
|---|---|---|
| / | staff session + desk.operate | active gym; finance fields withheld from non-finance role |
| /members, /members/new, /members/[id] | staff session + desk.operate | active gym; phone masking applied |
| /memberships/renew, /payments, /payments/new, /partially-paid, /unpaid, /expiring-soon | staff session + desk/billing capability | active gym; financial actions capability-checked; masked phone/links |
| /receipts, /receipts/[id] | staff session + desk.operate | payment lookup includes active gymId; share URL suppressed when staff masking is enabled |
| /reports | staff session + finance reporting capability | active gym |
| /reports/trainers | staff session + payroll.view | trainer_payroll page gate; active gym |
| /attendance | staff session + desk.operate | attendance gymId; denied-entry phones masked server-side |
| /attendance/import | staff session + device/attendance capability | biometric sync feature gate on action; gym-scoped import |
| /kiosk | staff session + kiosk capability | current gym |
| /cash-close | staff session + desk.operate | cash_drawer_close; expected cash/variance withheld from non-finance roles |
| /pos | staff session + desk.operate | micro_pos; active gym |
| /settings, /settings/slots | staff session + settings.manage | slot_booking page/action gate on slot manager |
| /staff | staff session + staff.manage | active gym; assigned roles constrained |
| /trainers | staff session + pt.sell | payroll fields require capability and trainer_payroll |
| /trainer-portal | trainer session + pt.punch | home gym and assigned active PT packages; onboarding flag-gated |
| /trainer-portal/members/[id] | trainer session + pt.punch | member lookup scoped by home gym and active package assigned to trainer; diet/onboarding/amenity sections individually gated; phone not selected |
| /leads | staff session + lead capability | leads_board; active gym; phones normalized/masked; masked WhatsApp links null |
| /retention | staff session + desk.operate | retention_radar; active gym; phone masking and WhatsApp suppression |
| /marketing/instagram | staff session + finance.view for revenue | instagram_roi; gym-scoped query; totalRevenue serialized null for non-finance roles |
| /hq | chain capability | multi_branch_hq; authorized organization/branch scope |
| /audit-log | staff session + finance.view | active gym; sensitive JSON sanitized and paginated |
| /account/password | authenticated staff session | current account only |
| /login, /logout | credentials authenticate; logout destroys session | public login; no tenant data exposed unauthenticated |
| /m/login, /m, /m/pass, /m/auth/link | member OTP/signed-link/pass session | member gym; member_app_otp enforced on page, action, and pass route |
| /r/[token], /p/[token] | signed short-lived receipt/pay token | token resolves one payment/membership; no staff session assumed |
| /checkin/[gymId] | signed kiosk/scan flow | supplied gym; signed token; fingerprint API separately gated |
| /join/[gymSlug] | intentional public whitelist; Postgres-backed lead rate limiting/honeypot | slug selects gym; public_rate_card page/action guard |
| /api/health | intentional public health check | DB probe only; no customer fields returned |
| /api/cron/reminders, /api/cron/access-sync | intentional public whitelist with Bearer CRON_SECRET | worker scopes each tenant |
| /adms/[token]/iclock/[[...endpoint]], /api/iclock/*, /iclock* | intentional device whitelist; push token/serial/IP validation | registered device gym; biometric_sync gate |
| /api/hardware/punch | intentional LAN bridge key | device/gym authenticated and scoped |
| /api/kiosk/feed, /api/kiosk/pass, /api/kiosk/scan | kiosk/member signed token | gym and short-lived session; scan is self-authenticated |
| /api/receipts/[id] | signed receipt access or staff auth | payment lookup scoped to token/payment gym |
| /api/reports/trainers | authenticated staff + finance/payroll access | trainer_payroll, active gym |
| /api/webauthn/auth/options, /auth/verify, /register/options, /register/verify | intentional public member-auth endpoints; member/staff auth where registration applies; Postgres rate limits | mobile_fingerprint_checkin guard; gym+member scoping |

### Server Action coverage

All modules below are use server; each exported mutation re-resolves staff/member context and capability instead of trusting client identifiers. Tenant queries use the session’s active/home gym and verify referenced entities belong to that gym.

| Action module | Exported action family | Server boundary |
|---|---|---|
| auth.ts | logout | clears staff session |
| attendance.ts | checkIn, checkOut | authenticated desk/session; active gym |
| attendance-import.ts | importAttendanceAction | device/attendance permission; import gym and bounded input |
| branch.ts | switchBranch | staff role + branch membership; multi_branch_hq |
| cash-close.ts | submitCashCloseAction | capability; cash_drawer_close; transaction and unique idempotency key |
| devices.ts | addDevice, toggleDevice, rotateDeviceKey, pushAccessListToDevice, updateMemberAccess | device capability, active gym; biometric_sync on device mutations |
| freeze.ts | freezeMembershipAction, unfreezeMembershipAction | finance capability, gym-scoped membership, idempotency and audit transaction |
| instagram.ts | createInstagramPostAction, syncInstagramPostsAction | finance/settings capability; instagram_roi; gym-scoped |
| lead-capture.ts | submitRateCardLead | public action; slug-to-gym, public_rate_card, rate limit/honeypot |
| leads.ts | createLead, updateLeadStatus, markLeadContacted, assignLeadTrainer | lead capability; leads_board; gym-scoped |
| member.ts | createMember | desk capability; active gym and validation |
| member-app.ts | OTP request/verify, account pick, member logout | member OTP/signed-token lifecycle; member_app_otp; rate-limited OTP |
| membership.ts | renewMembership | desk/billing capability; transaction and idempotency key |
| pay-claim.ts | submitPaymentClaim, rejectPaymentClaim | member or staff auth as applicable; gym-scoped claim |
| payment.ts | recordPayment, voidPayment | capability, transaction, tenant, idempotency and audit |
| referrals.ts | markReferralRewardCreditedAction, getMemberReferrals | referral_program, authenticated member/staff, gym scope |
| retention.ts | logRetentionFollowUpAction, markGoogleReviewAskedAction | retention_radar, staff role and active gym |
| settings.ts | profile/fees/payment/plans/feature/growth/templates/discount changes | settings.manage; updateFeatureSettings persists every UI switch |
| staff.ts | createStaff, updateStaff, resetStaffPassword, setStaffActive, changeOwnPassword | staff capability, same-gym user, session revocation |
| task5.ts | diet/metrics/onboarding/POS/amenity/slot actions | staff/trainer permission, same-gym member, per-feature guard |
| trainers.ts | trainer/PT package/session actions | PT capabilities; same gym and active package |
| Inline page actions | login credential form, member metrics, slot assignment | login uses the rate-limited credential action; forms delegate to guarded Task 5 actions; slot page additionally checks settings.manage and slot_booking |

### Feature switch matrix

Every toggle rendered in /settings is persisted by updateFeatureSettings (settings.manage). Defaults and guarded surfaces:

| Switch | New-tenant default | Direct page/API/action guard |
|---|---:|---|
| multi_branch_hq | ON | /hq; switchBranch |
| member_app_otp | ON | /m, /m/pass, OTP/account pick |
| trainer_payroll | ON | /reports/trainers; payroll section on /trainers |
| biometric_sync | ON | device sync APIs/actions, attendance import |
| leads_board | ON | /leads; lead CRM actions |
| retention_radar | ON | /retention; follow-up actions |
| cash_drawer_close | ON | /cash-close; close action |
| mask_member_phones_for_staff | OFF | phone display and WhatsApp link gates |
| mobile_fingerprint_checkin | OFF | /api/webauthn/*, public check-in fingerprint controls |
| public_rate_card | ON | /join/[gymSlug]; public lead action |
| referral_program | ON | referral actions |
| instagram_roi | OFF | /marketing/instagram; create/sync actions |
| diet_plans | OFF | trainer/member profile panels and diet actions |
| beginner_onboarding | OFF | dashboard/trainer onboarding queries and milestone actions |
| micro_pos | OFF | /pos; POS sale/item/void actions |
| amenity_credits | OFF | member panels and grant/redeem actions |
| slot_booking | OFF | /settings/slots; create/assign actions and access rule |

The feature helper fails closed for opt-in flags. Existing default-ON modules can be disabled with false, 0, or disabled. Existing automated tests cover representative direct page/action/API blocks; deployment qualification should smoke-test each tenant’s chosen switch state.

## Bugs / gaps found and fixed during Task 6

1. Attendance denied-entry table bypassed mask_member_phones_for_staff and rendered raw phone numbers. Fixed by resolving the setting with current role and formatting server-side in src/app/(dashboard)/attendance/page.tsx (page boundary around lines 67, 172, 346, 399). Regression test: tests/attendance-phone-mask.test.ts:6.
2. Receipt list/detail WhatsApp shares and the authenticated print endpoint bypassed staff phone masking. Share links now return null for masked staff; the print HTML masks the customer phone in src/app/(dashboard)/receipts/page.tsx:56,194, src/app/(dashboard)/receipts/[id]/page.tsx:49,68, src/app/api/receipts/[id]/route.ts (mask lookup and renderer option), and src/lib/receipt.ts (masked staff variant). Regression tests: tests/staff-phone-privacy-routes.test.ts:7 and tests/features-receipts-biometrics.test.ts (masked HTML assertion).
3. Concurrent cash closes with different idempotency keys could snapshot one window twice. Added a per-gym PostgreSQL transaction advisory lock in src/lib/cash-close.ts:93 before reading the last close; the two close windows now chain without overlapping. Regression: tests/cash-close-phone-mask-audit.test.ts:98.
4. Concurrent overlapping membership freezes could both extend from the same stale endDate. Added SELECT FOR UPDATE on the tenant-scoped membership in src/lib/membership-freeze.ts:65; regression at tests/task3-growth.test.ts:180.
5. Mobile logout E2E selected the button from both the drawer and desktop rail. Scoped the locator to the active surface in e2e/auth.spec.ts:28; production suite now passes all viewport projects.
6. Root setup documentation had stale test counts and omitted Tasks 3–5 flags/environment values; VPS restore dropped the target database before demonstrating restore. Replaced with current feature/default/env guidance and a safe restore-to-separate-database flow in README.md and deploy/README.md.

No change was made to GST computation or external WhatsApp APIs. Source search found no dangerouslySetInnerHTML or raw console.log calls exposing member data/tokens; receipt HTML is escaped and Google review links are constrained to HTTPS (validation in src/app/actions/settings.ts).

## Database performance proof

The following are real EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) plans from the configured PostgreSQL database (existing seeded fixture). The full planner output follows; timing and row counts describe this fixture only. Money-Lost Meter has three SQL aggregations, all shown. The absent query includes freeze exclusion and follow-up lookup; cash close includes membership CASH payments and POS CASH sales; onboarding and active freeze are separate indexed lookups.



## MoneyLost unpaid balance
Aggregate  (cost=19.08..19.09 rows=1 width=8) (actual time=0.260..0.262 rows=1 loops=1)
  Buffers: shared hit=12
  ->  Hash Left Join  (cost=9.74..18.42 rows=53 width=32) (actual time=0.156..0.250 rows=135 loops=1)
        Hash Cond: (m.id = a."membershipId")
        Filter: ((((m.fee + COALESCE(m."admissionFee", '0'::double precision)) - COALESCE(m.discount, '0'::double precision)) - COALESCE(a.paid, '0'::double precision)) > '0'::double precision)
        Rows Removed by Filter: 30
        Buffers: shared hit=12
        ->  Seq Scan on "Membership" m  (cost=0.00..8.24 rows=158 width=61) (actual time=0.009..0.075 rows=165 loops=1)
              Filter: ("gymId" = 'aimrix-tvm'::text)
              Rows Removed by Filter: 21
              Buffers: shared hit=6
        ->  Hash  (cost=9.38..9.38 rows=29 width=40) (actual time=0.123..0.124 rows=56 loops=1)
              Buckets: 1024  Batches: 1  Memory Usage: 13kB
              Buffers: shared hit=6
              ->  Subquery Scan on a  (cost=8.80..9.38 rows=29 width=40) (actual time=0.102..0.110 rows=56 loops=1)
                    Buffers: shared hit=6
                    ->  HashAggregate  (cost=8.80..9.09 rows=29 width=40) (actual time=0.101..0.106 rows=56 loops=1)
                          Group Key: pa."membershipId"
                          Batches: 1  Memory Usage: 24kB
                          Buffers: shared hit=6
                          ->  Hash Join  (cost=6.08..8.66 rows=29 width=40) (actual time=0.072..0.089 rows=56 loops=1)
                                Hash Cond: (pa."paymentId" = p.id)
                                Buffers: shared hit=6
                                ->  Seq Scan on "PaymentAllocation" pa  (cost=0.00..2.46 rows=46 width=72) (actual time=0.003..0.011 rows=73 loops=1)
                                      Buffers: shared hit=2
                                ->  Hash  (cost=5.28..5.28 rows=64 width=37) (actual time=0.048..0.048 rows=66 loops=1)
                                      Buckets: 1024  Batches: 1  Memory Usage: 13kB
                                      Buffers: shared hit=4
                                      ->  Seq Scan on "Payment" p  (cost=0.00..5.28 rows=64 width=37) (actual time=0.005..0.029 rows=66 loops=1)
                                            Filter: ((NOT "isReversed") AND ("gymId" = 'aimrix-tvm'::text))
                                            Rows Removed by Filter: 44
                                            Buffers: shared hit=4
Planning:
  Buffers: shared hit=429
Planning Time: 2.657 ms
Execution Time: 0.410 ms

## MoneyLost expiring membership
Aggregate  (cost=15.68..15.69 rows=1 width=8) (actual time=0.089..0.090 rows=1 loops=1)
  Buffers: shared hit=10
  ->  Hash Join  (cost=6.45..15.64 rows=16 width=8) (actual time=0.087..0.088 rows=0 loops=1)
        Hash Cond: (m."memberId" = mem.id)
        Buffers: shared hit=10
        ->  Seq Scan on "Membership" m  (cost=0.00..9.13 rows=21 width=45) (actual time=0.021..0.040 rows=17 loops=1)
              Filter: (("endDate" >= '2026-11-29 18:30:00+00'::timestamp with time zone) AND ("endDate" <= '2026-12-06 18:30:00+00'::timestamp with time zone) AND ("gymId" = 'aimrix-tvm'::text))
              Rows Removed by Filter: 169
              Buffers: shared hit=6
        ->  Hash  (cost=5.26..5.26 rows=95 width=37) (actual time=0.041..0.041 rows=105 loops=1)
              Buckets: 1024  Batches: 1  Memory Usage: 16kB
              Buffers: shared hit=4
              ->  Seq Scan on "Member" mem  (cost=0.00..5.26 rows=95 width=37) (actual time=0.003..0.018 rows=105 loops=1)
                    Filter: (NOT "isArchived")
                    Rows Removed by Filter: 35
                    Buffers: shared hit=4
Planning:
  Buffers: shared hit=209
Planning Time: 1.808 ms
Execution Time: 0.114 ms

## MoneyLost absent active member
Aggregate  (cost=22.91..22.92 rows=1 width=8) (actual time=0.234..0.236 rows=1 loops=1)
  Buffers: shared hit=14
  ->  Merge Left Join  (cost=21.33..22.85 rows=25 width=8) (actual time=0.214..0.233 rows=23 loops=1)
        Merge Cond: (m."memberId" = lp."memberId")
        Filter: ((lp."lastCheckIn" IS NULL) OR (lp."lastCheckIn" < '2026-11-26 18:30:00+00'::timestamp with time zone))
        Buffers: shared hit=14
        ->  Unique  (cost=20.02..20.60 rows=73 width=53) (actual time=0.184..0.198 rows=23 loops=1)
              Buffers: shared hit=13
              ->  Sort  (cost=20.02..20.31 rows=117 width=53) (actual time=0.184..0.188 rows=132 loops=1)
                    Sort Key: m."memberId", m."endDate" DESC
                    Sort Method: quicksort  Memory: 35kB
                    Buffers: shared hit=13
                    ->  Hash Join  (cost=6.45..16.00 rows=117 width=53) (actual time=0.064..0.123 rows=132 loops=1)
                          Hash Cond: (m."memberId" = mem.id)
                          Buffers: shared hit=10
                          ->  Seq Scan on "Membership" m  (cost=0.00..9.13 rows=155 width=53) (actual time=0.010..0.048 rows=165 loops=1)
                                Filter: (("endDate" >= '2026-11-29 18:30:00+00'::timestamp with time zone) AND ("startDate" <= '2026-11-29 18:30:00+00'::timestamp with time zone) AND ("gymId" = 'aimrix-tvm'::text))
                                Rows Removed by Filter: 21
                                Buffers: shared hit=6
                          ->  Hash  (cost=5.26..5.26 rows=95 width=37) (actual time=0.042..0.043 rows=105 loops=1)
                                Buckets: 1024  Batches: 1  Memory Usage: 16kB
                                Buffers: shared hit=4
                                ->  Seq Scan on "Member" mem  (cost=0.00..5.26 rows=95 width=37) (actual time=0.005..0.020 rows=105 loops=1)
                                      Filter: (NOT "isArchived")
                                      Rows Removed by Filter: 35
                                      Buffers: shared hit=4
        ->  Sort  (cost=1.31..1.32 rows=1 width=40) (actual time=0.028..0.028 rows=4 loops=1)
              Sort Key: lp."memberId"
              Sort Method: quicksort  Memory: 25kB
              Buffers: shared hit=1
              ->  Subquery Scan on lp  (cost=1.28..1.30 rows=1 width=40) (actual time=0.010..0.012 rows=4 loops=1)
                    Buffers: shared hit=1
                    ->  HashAggregate  (cost=1.28..1.29 rows=1 width=40) (actual time=0.010..0.011 rows=4 loops=1)
                          Group Key: "Attendance"."memberId"
                          Batches: 1  Memory Usage: 24kB
                          Buffers: shared hit=1
                          ->  Seq Scan on "Attendance"  (cost=0.00..1.28 rows=1 width=40) (actual time=0.005..0.006 rows=4 loops=1)
                                Filter: (("gymId" = 'aimrix-tvm'::text) AND ("verifiedStatus" = 'ALLOWED'::text) AND ("punchDirection" = 'IN'::text))
                                Rows Removed by Filter: 14
                                Buffers: shared hit=1
Planning:
  Buffers: shared hit=139
Planning Time: 1.297 ms
Execution Time: 0.356 ms

## Absent-active radar
Limit  (cost=49.14..49.20 rows=25 width=98) (actual time=0.488..0.492 rows=20 loops=1)
  Buffers: shared hit=36
  ->  Sort  (cost=49.14..49.20 rows=25 width=98) (actual time=0.487..0.490 rows=20 loops=1)
        Sort Key: lp."lastCheckIn" NULLS FIRST
        Sort Method: quicksort  Memory: 27kB
        Buffers: shared hit=36
        ->  WindowAgg  (cost=46.60..48.56 rows=25 width=98) (actual time=0.456..0.461 rows=20 loops=1)
              Buffers: shared hit=36
              ->  Merge Left Join  (cost=46.60..48.25 rows=25 width=90) (actual time=0.424..0.448 rows=20 loops=1)
                    Merge Cond: (m."memberId" = rf."memberId")
                    Buffers: shared hit=36
                    ->  Merge Left Join  (cost=37.31..38.82 rows=25 width=82) (actual time=0.353..0.373 rows=20 loops=1)
                          Merge Cond: (m."memberId" = lp."memberId")
                          Filter: ((lp."lastCheckIn" IS NULL) OR (lp."lastCheckIn" < '2026-11-26 18:30:00+00'::timestamp with time zone))
                          Buffers: shared hit=13
                          ->  Unique  (cost=36.00..36.58 rows=73 width=202) (actual time=0.321..0.335 rows=20 loops=1)
                                Buffers: shared hit=12
                                ->  Sort  (cost=36.00..36.29 rows=116 width=202) (actual time=0.320..0.325 rows=129 loops=1)
                                      Sort Key: m."memberId", m."endDate" DESC
                                      Sort Method: quicksort  Memory: 40kB
                                      Buffers: shared hit=12
                                      ->  Nested Loop Anti Join  (cost=6.59..32.02 rows=116 width=202) (actual time=0.090..0.205 rows=129 loops=1)
                                            Join Filter: (mf."membershipId" = m.id)
                                            Rows Removed by Join Filter: 390
                                            Buffers: shared hit=12
                                            ->  Hash Join  (cost=6.45..16.00 rows=117 width=82) (actual time=0.070..0.137 rows=132 loops=1)
                                                  Hash Cond: (m."memberId" = mem.id)
                                                  Buffers: shared hit=10
                                                  ->  Seq Scan on "Membership" m  (cost=0.00..9.13 rows=155 width=119) (actual time=0.011..0.054 rows=165 loops=1)
                                                        Filter: (("endDate" >= '2026-11-29 18:30:00+00'::timestamp with time zone) AND ("startDate" <= '2026-11-29 18:30:00+00'::timestamp with time zone) AND ("gymId" = 'aimrix-tvm'::text))
                                                        Rows Removed by Filter: 21
                                                        Buffers: shared hit=6
                                                  ->  Hash  (cost=5.26..5.26 rows=95 width=37) (actual time=0.039..0.039 rows=105 loops=1)
                                                        Buckets: 1024  Batches: 1  Memory Usage: 16kB
                                                        Buffers: shared hit=4
                                                        ->  Seq Scan on "Member" mem  (cost=0.00..5.26 rows=95 width=37) (actual time=0.004..0.019 rows=105 loops=1)
                                                              Filter: (NOT "isArchived")
                                                              Rows Removed by Filter: 35
                                                              Buffers: shared hit=4
                                            ->  Materialize  (cost=0.15..14.27 rows=1 width=32) (actual time=0.000..0.000 rows=3 loops=132)
                                                  Buffers: shared hit=2
                                                  ->  Index Scan using "MembershipFreeze_gymId_status_idx" on "MembershipFreeze" mf  (cost=0.15..14.26 rows=1 width=32) (actual time=0.012..0.013 rows=3 loops=1)
                                                        Index Cond: (status = 'ACTIVE'::text)
                                                        Filter: (("startDate" <= '2026-11-29 18:30:00+00'::timestamp with time zone) AND ("endDate" >= '2026-11-29 18:30:00+00'::timestamp with time zone))
                                                        Buffers: shared hit=2
                          ->  Sort  (cost=1.31..1.32 rows=1 width=40) (actual time=0.030..0.030 rows=4 loops=1)
                                Sort Key: lp."memberId"
                                Sort Method: quicksort  Memory: 25kB
                                Buffers: shared hit=1
                                ->  Subquery Scan on lp  (cost=1.28..1.30 rows=1 width=40) (actual time=0.011..0.013 rows=4 loops=1)
                                      Buffers: shared hit=1
                                      ->  HashAggregate  (cost=1.28..1.29 rows=1 width=40) (actual time=0.011..0.012 rows=4 loops=1)
                                            Group Key: "Attendance"."memberId"
                                            Batches: 1  Memory Usage: 24kB
                                            Buffers: shared hit=1
                                            ->  Seq Scan on "Attendance"  (cost=0.00..1.28 rows=1 width=40) (actual time=0.006..0.007 rows=4 loops=1)
                                                  Filter: (("gymId" = 'aimrix-tvm'::text) AND ("verifiedStatus" = 'ALLOWED'::text) AND ("punchDirection" = 'IN'::text))
                                                  Rows Removed by Filter: 14
                                                  Buffers: shared hit=1
                    ->  Unique  (cost=9.29..9.34 rows=1 width=72) (actual time=0.069..0.072 rows=1 loops=1)
                          Buffers: shared hit=23
                          ->  Incremental Sort  (cost=9.29..9.34 rows=2 width=72) (actual time=0.069..0.070 rows=21 loops=1)
                                Sort Key: rf."memberId", rf."followedUpAt" DESC
                                Presorted Key: rf."memberId"
                                Full-sort Groups: 1  Sort Method: quicksort  Average Memory: 26kB  Peak Memory: 26kB
                                Buffers: shared hit=23
                                ->  Nested Loop  (cost=0.15..9.28 rows=1 width=72) (actual time=0.020..0.045 rows=21 loops=1)
                                      Join Filter: (u.id = rf."userId")
                                      Rows Removed by Join Filter: 42
                                      Buffers: shared hit=23
                                      ->  Index Scan using "RetentionFollowUp_gymId_memberId_followedUpAt_idx" on "RetentionFollowUp" rf  (cost=0.15..8.17 rows=1 width=72) (actual time=0.015..0.023 rows=21 loops=1)
                                            Index Cond: ("gymId" = 'aimrix-tvm'::text)
                                            Filter: (type = 'ABSENCE'::text)
                                            Rows Removed by Filter: 14
                                            Buffers: shared hit=2
                                      ->  Seq Scan on "User" u  (cost=0.00..1.05 rows=5 width=37) (actual time=0.000..0.000 rows=3 loops=21)
                                            Buffers: shared hit=21
Planning:
  Buffers: shared hit=309
Planning Time: 2.381 ms
Execution Time: 0.663 ms

## Instagram ROI
Limit  (cost=12.73..29.90 rows=2 width=64) (actual time=0.326..0.766 rows=14 loops=1)
  Buffers: shared hit=88
  ->  Result  (cost=12.73..29.90 rows=2 width=64) (actual time=0.325..0.763 rows=14 loops=1)
        Buffers: shared hit=88
        ->  Sort  (cost=12.73..12.74 rows=2 width=88) (actual time=0.246..0.248 rows=14 loops=1)
              Sort Key: p."postedAt" DESC
              Sort Method: quicksort  Memory: 26kB
              Buffers: shared hit=4
              ->  GroupAggregate  (cost=12.68..12.72 rows=2 width=88) (actual time=0.096..0.234 rows=14 loops=1)
                    Group Key: p.id
                    Buffers: shared hit=4
                    ->  Sort  (cost=12.68..12.69 rows=2 width=146) (actual time=0.077..0.079 rows=28 loops=1)
                          Sort Key: p.id, l.id
                          Sort Method: quicksort  Memory: 28kB
                          Buffers: shared hit=4
                          ->  Hash Right Join  (cost=9.53..12.67 rows=2 width=146) (actual time=0.042..0.056 rows=28 loops=1)
                                Hash Cond: (l."instagramPostId" = p.id)
                                Buffers: shared hit=4
                                ->  Seq Scan on "Lead" l  (cost=0.00..2.98 rows=64 width=122) (actual time=0.004..0.009 rows=48 loops=1)
                                      Filter: ("gymId" = 'aimrix-tvm'::text)
                                      Rows Removed by Filter: 7
                                      Buffers: shared hit=2
                                ->  Hash  (cost=9.50..9.50 rows=2 width=72) (actual time=0.026..0.026 rows=14 loops=1)
                                      Buckets: 1024  Batches: 1  Memory Usage: 10kB
                                      Buffers: shared hit=2
                                      ->  Bitmap Heap Scan on "InstagramPost" p  (cost=4.16..9.50 rows=2 width=72) (actual time=0.014..0.016 rows=14 loops=1)
                                            Recheck Cond: ("gymId" = 'aimrix-tvm'::text)
                                            Heap Blocks: exact=1
                                            Buffers: shared hit=2
                                            ->  Bitmap Index Scan on "InstagramPost_gymId_postedAt_idx"  (cost=0.00..4.16 rows=2 width=0) (actual time=0.007..0.007 rows=14 loops=1)
                                                  Index Cond: ("gymId" = 'aimrix-tvm'::text)
                                                  Buffers: shared hit=1
        SubPlan 1
          ->  Aggregate  (cost=8.56..8.57 rows=1 width=8) (actual time=0.036..0.036 rows=1 loops=14)
                Buffers: shared hit=84
                ->  Hash Join  (cost=3.18..8.56 rows=1 width=8) (actual time=0.030..0.032 rows=1 loops=14)
                      Hash Cond: (pay."memberId" = sl."convertedMemberId")
                      Buffers: shared hit=84
                      ->  Seq Scan on "Payment" pay  (cost=0.00..5.28 rows=38 width=45) (actual time=0.002..0.013 rows=66 loops=14)
                            Filter: ((NOT "isReversed") AND ("gymId" = p."gymId"))
                            Rows Removed by Filter: 44
                            Buffers: shared hit=56
                      ->  Hash  (cost=3.17..3.17 rows=1 width=37) (actual time=0.013..0.013 rows=1 loops=14)
                            Buckets: 1024  Batches: 1  Memory Usage: 9kB
                            Buffers: shared hit=28
                            ->  Seq Scan on "Lead" sl  (cost=0.00..3.17 rows=1 width=37) (actual time=0.004..0.007 rows=1 loops=14)
                                  Filter: (("convertedMemberId" IS NOT NULL) AND ("gymId" = p."gymId") AND ("instagramPostId" = p.id))
                                  Rows Removed by Filter: 54
                                  Buffers: shared hit=28
Planning:
  Buffers: shared hit=254
Planning Time: 2.007 ms
Execution Time: 0.935 ms

## Cash-close expected cash
Result  (cost=14.28..14.29 rows=1 width=8) (actual time=0.074..0.075 rows=1 loops=1)
  Buffers: shared hit=8
  InitPlan 1 (returns $0)
    ->  Aggregate  (cost=6.09..6.10 rows=1 width=8) (actual time=0.028..0.029 rows=1 loops=1)
          Buffers: shared hit=4
          ->  Seq Scan on "Payment" p  (cost=0.00..6.04 rows=20 width=8) (actual time=0.015..0.026 rows=24 loops=1)
                Filter: ((NOT "isReversed") AND ("createdAt" >= '2026-11-29 18:30:00+00'::timestamp with time zone) AND ("createdAt" <= '2026-11-30 11:34:28.243+00'::timestamp with time zone) AND ("gymId" = 'aimrix-tvm'::text) AND (mode = 'CASH'::"PaymentMode"))
                Rows Removed by Filter: 86
                Buffers: shared hit=4
  InitPlan 2 (returns $1)
    ->  Aggregate  (cost=8.17..8.18 rows=1 width=8) (actual time=0.044..0.044 rows=1 loops=1)
          Buffers: shared hit=4
          ->  Index Scan using "PosSale_gymId_soldAt_idx" on "PosSale" s  (cost=0.14..8.17 rows=1 width=8) (actual time=0.044..0.044 rows=0 loops=1)
                Index Cond: (("gymId" = 'aimrix-tvm'::text) AND ("soldAt" >= '2026-11-29 18:30:00+00'::timestamp with time zone) AND ("soldAt" <= '2026-11-30 11:34:28.243+00'::timestamp with time zone))
                Filter: ((NOT "isReversed") AND ("paymentMode" = 'CASH'::"PosPaymentMode"))
                Buffers: shared hit=4
Planning:
  Buffers: shared hit=109
Planning Time: 1.130 ms
Execution Time: 0.136 ms

## Onboarding due milestones
Limit  (cost=1.04..1.05 rows=1 width=45) (actual time=0.020..0.020 rows=1 loops=1)
  Buffers: shared hit=1
  ->  Sort  (cost=1.04..1.05 rows=1 width=45) (actual time=0.019..0.019 rows=1 loops=1)
        Sort Key: "dueDate"
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=1
        ->  Seq Scan on "OnboardingMilestone"  (cost=0.00..1.03 rows=1 width=45) (actual time=0.008..0.009 rows=1 loops=1)
              Filter: (("dueDate" <= '2026-11-30 11:34:28.243+00'::timestamp with time zone) AND ("gymId" = 'aimrix-tvm'::text) AND (status = 'PENDING'::"OnboardingStatus"))
              Rows Removed by Filter: 1
              Buffers: shared hit=1
Planning:
  Buffers: shared hit=79
Planning Time: 0.555 ms
Execution Time: 0.035 ms

## Active freeze lookup
Limit  (cost=0.20..8.23 rows=1 width=32) (actual time=0.029..0.030 rows=0 loops=1)
  Buffers: shared hit=3
  InitPlan 1 (returns $0)
    ->  Limit  (cost=0.00..0.05 rows=1 width=37) (actual time=0.008..0.008 rows=1 loops=1)
          Buffers: shared hit=1
          ->  Seq Scan on "Membership"  (cost=0.00..8.24 rows=158 width=37) (actual time=0.007..0.008 rows=1 loops=1)
                Filter: ("gymId" = 'aimrix-tvm'::text)
                Rows Removed by Filter: 20
                Buffers: shared hit=1
  ->  Index Scan using "MembershipFreeze_gymId_status_idx" on "MembershipFreeze"  (cost=0.15..8.18 rows=1 width=32) (actual time=0.029..0.029 rows=0 loops=1)
        Index Cond: (("gymId" = 'aimrix-tvm'::text) AND (status = 'ACTIVE'::text))
        Filter: (("startDate" <= '2026-11-29 18:30:00+00'::timestamp with time zone) AND ("endDate" >= '2026-11-29 18:30:00+00'::timestamp with time zone) AND ("membershipId" = $0))
        Rows Removed by Filter: 3
        Buffers: shared hit=3
Planning Time: 0.094 ms
Execution Time: 0.064 ms


## Go-live checklist — Client #1, 4 GB India Linux VPS

- [ ] Ubuntu LTS, Node 20/22, PostgreSQL 15/16, 4 GB RAM; configure swap if appropriate.
- [ ] Dedicated service user; secrets in /etc/gym-crm/env mode 0600, outside Git.
- [ ] Set unique production SESSION_SECRET and RECEIPT_LINK_SECRET; configure DATABASE_URL, DIRECT_URL, APP_BASE_URL, CRON_SECRET, trusted proxy hops, and exact WebAuthn RP ID/origin if enabled.
- [ ] Run npm ci, Prisma client generation, migrate deploy (16 migrations), standalone build, and verify asset-copy log.
- [ ] Configure Nginx TLS, forwarding headers, import upload limits, and restrict direct Node/PostgreSQL ports.
- [ ] Enable systemd or PM2; verify restart policy, memory limits, logs, health, and security headers.
- [ ] Dry-run both VPS jobs before enabling timers; monitor job status/errors.
- [ ] Configure backups and encrypted off-host copies; restore into a separate database and verify before launch.
- [ ] Create owner/manager; force password change, least-privilege staff roles, confirm branch scope and phone masking.
- [ ] Decide each optional flag; test URL and action/API denial after toggling.
- [ ] Configure gym profile, plans/day passes, GST settings, receipt footer, UPI, kiosk, and biometric devices as required.
- [ ] Test member/payment/receipt, renewal/void, cash close, optional POS/amenity/slot, and Audit Log.
- [ ] Run mobile/desktop smoke tests on the production build; confirm no overflow, broken assets, console errors, or hydration mismatch.
- [ ] Agree retention, support, incident response, and restore owner with the client.
