# Project structure

One Next.js application, one deployment. Frontend and backend are separated by folder.

```
src/
  app/        URLs only: pages, layouts and API route handlers (Next.js requires this folder)
  frontend/   What the browser shows
    components/
    hooks/
  backend/    Runs only on the server
    actions/  Server actions: the only backend code the browser may call
    jobs/     Scheduled jobs
    *.ts      Database, sign-in, billing, plans, super admin
  shared/     Pure rules used by both sides (money, dates, permissions, plan catalogue)
prisma/       Database schema and migrations
deploy/       Server (VPS) setup files
scripts/      Command-line tools
tests/        Business and security tests
e2e/          Browser tests
```

`tests/architecture-boundaries.test.ts` fails if `shared` imports server code, or if a browser
component imports the backend other than through `backend/actions`.

## Database design

All customers share one PostgreSQL database. Every gym-owned row carries a required `gymId`,
and every query is scoped to the signed-in user's gym. Do not create a set of tables per company:
each schema change would then have to be run once per customer, and platform reports, backups and
connection pooling all get harder. A customer who contractually needs their own database can be
given a separate deployment of this same code.

- **Super admin tables:** `PlatformAdmin`, `PlatformAdminPasskey`, `PlatformPlanRule`,
  `PlatformAuditLog`. They share nothing with gym logins (`User`).
- **Companies:** `Gym` is one location. `Organization` groups several locations into a chain.
- **Plans:** `Gym.planTier` decides limits and modules.

| Plan | Price / month | Members | Staff | Branches |
|---|---|---|---|---|
| Starter | ₹299 | 50 | 3 | None: single location only |
| Growth Pro | ₹799 | 150 | 10 | 1 by default |
| Enterprise | ₹1,799 | 500 | 25 | Unlimited |

The super admin can change members, staff, price and modules under **Plan rules**.

## Before upgrading an existing installation

A Starter gym can no longer be added to a chain that has other branches, and a branch cannot be
moved down to Starter. Gyms already in that state keep working; find them with:

```sql
SELECT o."name" AS chain, g."name" AS gym FROM "Gym" g
JOIN "Organization" o ON o."id" = g."organizationId"
WHERE g."planTier" = 'STARTER'
  AND (SELECT count(*) FROM "Gym" x WHERE x."organizationId" = o."id") > 1;
```

## Payroll and counter sales

- **Payroll** (`/reports/trainers`): trainers (fixed salary + PT commission for sessions marked done + bonus) and staff logins (fixed salary + bonus). Managers set salaries and press **Run payroll**; it records payment, it does not move money.
  Table `PayrollPayment` holds one row per employee per month (unique), so nobody is paid twice. **Undo** removes a row and writes it to the audit log.
- The common bonus and the PT % for new trainers are in **Settings → Payroll & Bonus**.
- Staff salaries and bonuses appear in Profit & Loss; do not also record them as expenses.
- **Counter POS**: cart → Cash or GPay/UPI → OK. Each line is saved with its payment method. The methods follow Settings → Payment Methods.

## Database changes to deploy

- `20261212000000_payroll`: `User.monthlySalary` and the `PayrollPayment` table.
- `20261212000100_revoke_public_api_roles`: on Supabase, removes the public Data API roles' access to all tables (the app does not use that API). Does nothing on a plain PostgreSQL server.

## `unwanted_items/`

Old reports, AI-tool files, marketing material and old test output. Ignored by Git, TypeScript, lint and Vercel.
