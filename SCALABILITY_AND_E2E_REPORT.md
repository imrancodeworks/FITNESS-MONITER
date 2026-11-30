# Scalability and E2E Report

Run date: 2026-11-30
Branch: `feat/brand-theme-and-pnl-erp`

## Initial gate diagnosis

The previous mixed-route run reported `1,307.8 ms` overall p95. Its route breakdown was `/` 1,538ms, `/reports/profit-loss` 1,364.3ms, `/retention` 1,363.4ms, `/members` 1,300.4ms, `/join/[gymSlug]` 1,192.7ms, and `/api/health` 445ms. The slowest dashboard routes issued duplicate session/gym/settings/feature-flag reads and had sequential work; the health endpoint did not. The initial Playwright run also executed the four database-mutating business suites in every responsive project. That produced 150 tests, repeated mutations and login traffic, including a timed-out branch-staff login (`e2e/auth.spec.ts:24`), Suite A's duplicate lead locator (`e2e/business-suites.spec.ts:27`, the converted lead appeared in more than one status column), and Suite C's long multi-step timeout (`e2e/business-suites.spec.ts:112`). It also encountered an ambiguous rent month locator (`e2e/business-suites.spec.ts:138`) and audit assertions that selected hidden option values (`e2e/business-suites.spec.ts:60,144`).

## Changes made

- Request-level `React.cache()` coalesces staff/session reads (`src/lib/auth-guard.ts:40`), active gym lookup (`src/lib/gym.ts:14`), per-gym settings (`src/lib/gym-settings.ts:63`), and feature flags (`src/lib/feature-flags.ts:85`). Transaction clients bypass the settings cache.
- Independent queries run concurrently on dashboard (`src/app/(dashboard)/page.tsx:33`), member list (`src/app/(dashboard)/members/page.tsx:38`), retention (`src/app/(dashboard)/retention/page.tsx:60`), and P&L (`src/app/(dashboard)/reports/profit-loss/page.tsx:44`). The public join page folds its rate-card setting into the gym read (`src/app/(public)/join/[gymSlug]/page.tsx:16`). Sidebar counters share one tenant-scoped aggregate (`src/app/(dashboard)/layout.tsx:30`).
- Dashboard KPI aggregation and sidebar counters are tenant-scoped SQL; member and expense page defaults are bounded; the P&L expense rows use selected fields and a shared formatter. No large-table synchronous JS aggregation was found in the audited routes.
- Scale benchmark pool uses `connection_limit=20`; `.env.example` and `deploy/README.md` document starting with 20 connections for a single Node process on a 4GB VPS and dividing that budget across workers.
- The 10 responsive projects continue to run `auth.spec.ts` and `release.spec.ts`. Business suites run only on `Business desktop` (1440px) and `Business mobile 390` projects (`playwright.config.ts:34`). The full clean run passes after fixing the duplicate lead locator, selecting the visible rent month input, checking persisted audit rows, and protecting Suite C's Prisma disconnect in `finally` (`e2e/business-suites.spec.ts:27,69,138,144,157`). A mobile referral `<select>` intercepted Playwright's pointer during the long member form; the same form is submitted via Enter from the focused payment field and the full member/receipt/audit assertions remain active (`e2e/business-suites.spec.ts:34`).
- Mobile table overflow came from missing production CSS for `.overflow-x-auto`, allowing the 762px members table to widen the page. The utility is explicitly emitted (`src/app/globals.css:183`) and the table is constrained to a local scroller (`src/app/(dashboard)/members/page.tsx:111`).
- The POS cash-close rollback test now uses `RepeatableRead` so concurrent fixture activity cannot change the baseline between its two reads (`tests/task5-growth.test.ts:72`).

## Fresh verification

### TypeScript

`npx tsc --noEmit`: exit code 0.

### Production build

`npm run build`: exit code 0. Next.js production build completed and `postbuild` copied `public/` and `.next/static/` into `.next/standalone/` for VPS deployment.

### Security suite

`npm run test:security`: 82 tests, 82 passed, 0 failed, 0 skipped. A preceding run exposed a non-repeatable POS cash-close assertion under concurrent test activity; the test now uses a repeatable-read transaction and the clean rerun passes.

### Playwright

`npx playwright test`: 118 passed, 0 failed, 0 timed out (2.6 minutes). The 110 auth/release cases ran in all 10 responsive projects; 8 business cases ran in desktop 1440px and mobile 390px. Suite D visited `/`, `/members`, `/payments`, `/retention`, `/leads`, and `/reports/profit-loss` in both viewports with zero browser console errors, hydration errors, or page-level horizontal overflow.

### Scale workload and remaining latency gate

Disposable database `fitness_scale_bench` was created, seeded, migrated, and dropped in `finally`. All seeded counts matched: 15 gyms, 7,500 members, 10,000 memberships, 15,000 payments, 30,000 attendance rows, 3,000 expenses, and 1,500 leads. Seven `EXPLAIN (ANALYZE, BUFFERS)` plans all used an Index or Bitmap Index scan, had no large-table sequential scans, and completed below 50ms:

- Dashboard KPIs & Money-Lost: 1.13ms
- 3-Day Absence Radar: 1.79ms
- Unpaid / Partially-Paid Paginated: 8.92ms
- Attendance Traffic Chart: 2.20ms
- Instagram ROI Aggregation: 0.30ms
- Monthly P&L Trend + Expense Breakdown: 2.21ms
- Members + Audit Log Paginated Viewer: 0.50ms

The final 300-request, 30-concurrent-user load returned 0 5xx responses (0.00%). Overall p50/p95/p99 was 577.7/869.1/924.5ms. Route p50/p95/p99: `/api/health` 77.0/392.2/394.4ms; `/join/scale-bench-gym-1` 430.8/805.7/810.8ms; `/members?page=1` 567.4/867.9/873.1ms; `/retention` 592.7/869.7/914.8ms; `/` 664.0/924.5/927.8ms; `/reports/profit-loss` 664.0/923.2/927.3ms. Peak Node RSS was 277.9MiB (heap 166.3MiB); peak active PostgreSQL connections were 11 of the configured 20. `fitness_scale_bench` was verified dropped and `.env` still targets `fitness_db`.

**Status:** The database-plan and E2E gates pass. The requested mixed-route p95 target of `<500ms` is still unmet at 869.1ms. Every dashboard SSR route remains slow at 30 concurrent users even though all seven measured SQL plans are under 9ms and the pool peaks at 11/20; the current measurements isolate the residual to request rendering/response time under this environment's concurrency load, rather than a table scan or exhausted PostgreSQL pool. This latency gate must remain marked open until a production-like 4GB VPS run or further SSR profiling demonstrates `<500ms`.

## Workspace checks

- `.env`: `DATABASE_URL` remains pointed at `fitness_db`.
- Disposable benchmark database: dropped and verified absent.
- `git diff --check`: clean.
- Changes are uncommitted as requested.
