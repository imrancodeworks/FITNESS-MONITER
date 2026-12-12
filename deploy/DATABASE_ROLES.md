# Database roles: making the audit trail tamper-proof

The audit tables (`AuditLog`, `PlatformAuditLog`) are append-only: database triggers refuse every `UPDATE`, `DELETE` and `TRUNCATE`. The triggers only protect the trail if the app's own database user can't switch them off. A superuser, or the owner of the tables, can:

- `ALTER TABLE "AuditLog" DISABLE TRIGGER ALL`
- `SET session_replication_role = replica`, which skips every trigger
- drop the trigger function.

So in production the running app must connect as a role that is neither.

| Role | Used by | Rights |
|---|---|---|
| `gymcrm` (owner) | `prisma migrate deploy` only, during a release | Owns the schema and every table. Not a superuser. Never in the app's runtime env. |
| `gymcrm_app` (app) | Web workers, scheduled jobs, the monitor: everything in `/etc/gym-crm/env` | Read and write business tables, and use sequences. On the audit tables, `SELECT` and `INSERT` only. On `_prisma_migrations`, `SELECT` only. Owns nothing. No `CREATE`, `TRUNCATE` or `TRIGGER`. |
| `postgres` (superuser) | You, by hand, through `sudo -u postgres` | Runs `deploy/db-least-privilege.sql`. Never in any env file. |

The setup is in [`db-least-privilege.sql`](db-least-privilege.sql), and the check is `npm run ops:verify-db`. The deep health check (`/api/health/deep`, field `db.runtimeRole`) and `scripts/ops/staging-parity.ts` also report whether the running role is tamper-proof. While it is not, they raise `AUDIT_ROLE_PRIVILEGED`.

## First-time setup (existing install where the app connects as `gymcrm`)

Do this in a maintenance window. The app restarts once.

1. **Take a backup** (`deploy/backup-db.sh`) and copy it off the host.

2. **Make `gymcrm` an ordinary owner.** If it was created as a superuser, remove that:

   ```bash
   sudo -u postgres psql -c 'ALTER ROLE gymcrm NOSUPERUSER NOCREATEROLE NOREPLICATION NOBYPASSRLS;'
   ```

   Check that it owns the tables. If anything is owned by `postgres` (for example, a dump restored as postgres), reassign it:

   ```bash
   sudo -u postgres psql -d fitness_db -c "SELECT tablename, tableowner FROM pg_tables WHERE schemaname='public' AND tableowner <> 'gymcrm';"
   # For each row listed:  ALTER TABLE "<name>" OWNER TO gymcrm;
   ```

   The triggers keep working after this. Only the owner role changes.

3. **Create the app role and its grants:**

   ```bash
   cd /srv/gym-crm
   sudo -u postgres psql -d fitness_db -v ON_ERROR_STOP=1 \
        -v owner_role=gymcrm -v app_role=gymcrm_app \
        -f deploy/db-least-privilege.sql
   sudo -u postgres psql -c '\password gymcrm_app'      # type it; it is not echoed or stored in history
   ```

   The script must print no `WARNING:` lines. It is idempotent.

4. **Split the env files.** In `/etc/gym-crm/env`, both URLs point at the app role:

   ```env
   DATABASE_URL=postgresql://gymcrm_app:REDACTED@127.0.0.1:5432/fitness_db?schema=public&connection_limit=20&pool_timeout=10
   DIRECT_URL=postgresql://gymcrm_app:REDACTED@127.0.0.1:5432/fitness_db?schema=public
   ```

   Create `/etc/gym-crm/migrate.env`, owned by `root`, mode `0600`, readable only by whoever runs releases. It holds only the owner's URLs, quoted so the shell can source the file:

   ```env
   DATABASE_URL="postgresql://gymcrm:REDACTED@127.0.0.1:5432/fitness_db?schema=public"
   DIRECT_URL="postgresql://gymcrm:REDACTED@127.0.0.1:5432/fitness_db?schema=public"
   ```

   The owner password then lives only in `migrate.env`. Nothing the web server or the jobs load can reach it.

5. **Verify, then restart:**

   ```bash
   cd /srv/gym-crm
   sudo -u gymcrm bash -c 'set -a; . /etc/gym-crm/env; set +a; npm run -s ops:verify-db'
   sudo systemctl restart gym-crm-web gym-crm-monitor.timer
   sudo -u gymcrm bash -c 'set -a; . /etc/gym-crm/env; set +a; curl -s -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3060/api/health/deep'
   # expect "runtimeRole":{…"auditTamperProof":true} and no AUDIT_ROLE_PRIVILEGED alert
   ```

   `ops:verify-db` must end with `All … checks passed`. Every probe it runs is rolled back, so it is safe on live data.

For a new install, create `gymcrm` as a plain `LOGIN` role that owns `fitness_db` (`createdb -O gymcrm fitness_db`). Run the first `migrate deploy` with `migrate.env`, then follow steps 3–5.

## Every release

The order matters. New tables have to exist before they are granted, and the app must not start before then.

```bash
cd /srv/gym-crm
npm ci && npx prisma generate
sudo bash -c 'set -a; . /etc/gym-crm/migrate.env; set +a; npm run db:migrate:deploy'   # as the owner
sudo -u postgres psql -d fitness_db -v ON_ERROR_STOP=1 -v owner_role=gymcrm -v app_role=gymcrm_app -f deploy/db-least-privilege.sql
npm run build
sudo -u gymcrm bash -c 'set -a; . /etc/gym-crm/env; set +a; npm run -s ops:verify-db'
sudo systemctl restart gym-crm-web
```

The script sets default privileges, so tables created by `gymcrm` migrations are already granted to the app. Re-running it is a cheap safety net, for example if a migration ran as the wrong role. If `ops:verify-db` reports `read/write on all … business tables` as failed, the release is missing a grant: re-run the script before restarting.

## Adding another append-only table

Write the trigger migration the same way as `audit_log_append_only` and `audit_log_block_truncate`. Then:

- Add the table to steps 4 and 7 of `db-least-privilege.sql`.
- Add its triggers to `AUDIT_TRIGGERS` in `src/backend/ops-health.ts`.
- Add the table to `AUDIT_TABLES` and `TRIGGERS` in `scripts/ops/verify-db-privileges.ts`.

Without these changes the default privileges give the app `UPDATE` and `DELETE` on the new table. The trigger would still refuse those statements, but the app's grant would be wider than intended.

## Backups and restores

- `pg_dump` saves owners and grants, including default privileges. Restoring it as `postgres` into a database created with `createdb -O gymcrm` recreates them, as long as both roles already exist on the target server. Roles belong to the whole PostgreSQL server, not to one database, so a dump does not contain them. On a new server, create `gymcrm` and run `db-least-privilege.sql` before restoring, or restore and then run it.
- After any restore, run `npm run ops:verify-db` against the restored database before you point the app at it.
- Passwords are not in the dump. Set them again with `\password`.

## What this does and does not protect

**It protects against:**

- A bug, SQL injection, or a compromised app or job process rewriting or deleting audit history.
- Someone with only the app's credentials doing the same. Every route to doing so — `UPDATE`, `DELETE`, `TRUNCATE`, disabling triggers, `session_replication_role`, or dropping the function — is refused with `42501` (permission denied).

**It does not protect against** someone with the owner's or `postgres` credentials, or with root on the database host. Keep those off the app server's env, limit who can `sudo`, and keep off-site backups. An old backup is still evidence if the live database is ever altered.
