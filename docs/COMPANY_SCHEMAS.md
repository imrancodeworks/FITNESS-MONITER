# Separate tables per company

With `TENANT_SCHEMAS=1`, each company (a single gym, or a chain with its branches) gets its own PostgreSQL schema holding a full copy of the tables. The shared `public` schema keeps the platform tables: super admins, plan rules, platform audit log, rate limits, job runs, member login codes, `Company` (the list of company schemas) and `CompanyLogin` (which company an email belongs to).

Without the variable, every gym shares the `public` tables as before.

## How a request finds its company

| Request | Company comes from |
|---|---|
| Staff screens | signed staff session |
| Member Pass | signed member session or sign-in link |
| Join page, check-in page, pay link, receipt link | the gym, membership or payment named in the link |
| Door devices | device serial number (the device still has to authenticate) |
| Kiosk and fingerprint check-in | the gym named in the signed request |
| Super admin | reads all companies; each change runs inside the one company |
| Scheduled jobs | every company in turn |

## Hostinger VPS setup

Follow [`deploy/README.md`](../deploy/README.md), with these additions:

1. Add `TENANT_SCHEMAS=1` to `/etc/gym-crm/env` **and** `/etc/gym-crm/migrate.env`.
2. Connections: all web workers share a budget of 60 for companies (`TENANT_CONNECTIONS_TOTAL`), 2 per open company, plus the shared pool of 20. When the budget is spent, requests wait for a free slot, so more companies means slower pages rather than errors. PostgreSQL's default `max_connections = 100` covers this; for many busy companies raise both (for example 200 and 150).
3. In `postgresql.conf` set `max_locks_per_transaction = 512` and restart PostgreSQL. A backup locks every table of every company at once: with the default, `deploy/backup-db.sh` worked at 100 companies and failed with "out of shared memory" at 300; with 512 it worked at 300.
4. On every release, as the database owner and in this order:

```bash
sudo bash -c 'set -a; . /etc/gym-crm/migrate.env; set +a; npm run db:migrate:deploy && npm run db:migrate:companies && npm run company:prepare'
sudo -u postgres psql -d fitness_db -v ON_ERROR_STOP=1 -v owner_role=gymcrm -v app_role=gymcrm_app -f deploy/db-least-privilege.sql
```

`company:prepare` keeps 10 empty table sets ready (`npm run company:prepare -- 30` for more). The running app may not create tables, so when none are left, adding a company from the panel says so; run the two commands above again.

## Adding companies

From **Super admin → Gyms → create**, or `npm run company:create` (password in `TENANT_OWNER_PASSWORD`). Gym web address, owner email, staff email and device serial are unique across all companies.

## Chains

Create the chain, then add gyms as branches. A gym's rows are copied into the chain's tables and its old table set is retired (kept, not deleted). Staff of that gym sign in again.

A branch can be removed from a chain. It then runs on its own inside the same set of tables, its data still kept apart by gym, and it can rejoin that chain but not a different one.

## Not covered

- **Moving gyms that already live in the shared tables** into their own. Start production with an empty database.
- A transaction-mode connection pooler (PgBouncer, Supabase port 6543) is untested. Connect to PostgreSQL directly.

## Tests

```bash
TENANT_SCHEMAS=1 npx playwright test --project="Company schemas"
```

Load test, against a throwaway database with the app running: `scripts/load-companies.ts seed`, then `run`.

In code, use `$transaction(async (tx) => …)`; the array form does not work through the company router. A new table that is shared by all companies must be added to `SHARED_MODELS` in `src/backend/tenancy/router.ts` and `SHARED_TABLES` in `src/backend/tenancy/move.ts`.
