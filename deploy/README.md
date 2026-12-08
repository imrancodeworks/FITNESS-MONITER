# Gym CRM — Production VPS Deployment

This procedure targets Ubuntu 22.04/24.04, Node.js 20 or 22, PostgreSQL 15/16, Nginx TLS, and the Next.js standalone server. Nineteen ordered Prisma migrations are in `prisma/migrations/`.

## Install and configure

Use a dedicated `gymcrm` account and deploy the repository at `/srv/gym-crm`. Install Node.js, PostgreSQL, Nginx, and TLS tooling. Keep the production environment file outside the repository at `/etc/gym-crm/env`, mode `0600`, owned by the service account.

The app connects as the restricted role `gymcrm_app`, not the table owner `gymcrm`, so it cannot disable the audit-log triggers. The owner's URL lives only in `/etc/gym-crm/migrate.env`, which is used for migrations. Set this up once with [`DATABASE_ROLES.md`](DATABASE_ROLES.md).

Required variables:

```env
DATABASE_URL=postgresql://gymcrm_app:REDACTED@127.0.0.1:5432/fitness_db?schema=public&connection_limit=20&pool_timeout=10
DIRECT_URL=postgresql://gymcrm_app:REDACTED@127.0.0.1:5432/fitness_db?schema=public
SESSION_SECRET=<random secret of at least 32 characters>
RECEIPT_LINK_SECRET=<random secret of at least 32 characters>
APP_BASE_URL=https://gym.example.com
NODE_ENV=production
PORT=3060
HOSTNAME=127.0.0.1
CRON_SECRET=<random secret for cron endpoints>
PLATFORM_ADMIN_SECRET=<separate random secret of at least 32 characters>
SUPER_ADMIN_ALLOWED_IPS=<optional comma-separated operator egress IPs>
SUPER_ADMIN_ACCESS_HEADER=<optional trusted proxy Header-Name:secret>
TRUSTED_PROXY_HOPS=1
```

Optional/configuration-dependent values: `SUPER_ADMIN_ALLOWED_IPS` is an exact comma-separated operator IP allowlist; `SUPER_ADMIN_ACCESS_HEADER` uses `Header-Name:secret` and is safe only when Nginx overwrites the header and direct-origin access is blocked; `TOKEN_ENCRYPTION_KEY` for encrypted Instagram Graph credentials; `WEBAUTHN_RP_ID` (hostname only) and `WEBAUTHN_ORIGIN` (exact HTTPS origin) for WebAuthn; WhatsApp provider secrets only if an already-configured provider is used; `DATABASE_URL`/`DIRECT_URL` must remain private. Never use demo secrets in production.

## Release

### PostgreSQL pool sizing

For a single 4 GB VPS with local PostgreSQL, keep `connection_limit=20&pool_timeout=10` in `DATABASE_URL`. Treat 20 as the **total** budget for the web tier: both the PM2 config and the systemd launcher split it evenly between web workers (`connection_limit` is per process), so 2 workers get 10 each and 4 get 5 each. Set `DB_POOL_TOTAL` to change the budget or `DB_POOL_MIN_PER_WORKER` (default 5) to change the floor. Leave PostgreSQL connections spare for migrations, scheduled jobs and administration, and check `pg_stat_activity` under real load before raising the budget.

```bash
cd /srv/gym-crm
npm ci
npx prisma generate
sudo bash -c 'set -a; . /etc/gym-crm/migrate.env; set +a; npm run db:migrate:deploy'   # as the table owner
sudo -u postgres psql -d fitness_db -v ON_ERROR_STOP=1 -v owner_role=gymcrm -v app_role=gymcrm_app -f deploy/db-least-privilege.sql
npm run build
sudo -u gymcrm bash -c 'set -a; . /etc/gym-crm/env; set +a; npm run -s ops:verify-db'   # must pass before restart
```

Migrations run as the owner, and the grants are re-applied before the app restarts. `ops:verify-db` proves the app role still cannot rewrite the audit trail, and that it can read and write every business table. See [`DATABASE_ROLES.md`](DATABASE_ROLES.md).

`npm run build` invokes `postbuild`, which copies `.next/static` and `public` into `.next/standalone`. Run `.next/standalone/server.js` with the environment above. Keep `prisma/`, migrations, and workspace dependencies available for migrations and `tsx` jobs. Put Nginx in front, proxy to `127.0.0.1:3060`, enable TLS, and allow only required ports.

## Process supervision

The web server runs as several worker processes sharing port 3060, because one Node.js process renders pages on a single CPU core. Sessions are signed cookies and rate limits and idempotency keys are in PostgreSQL, so any worker can serve any request and Nginx needs no change.

- `WEB_CONCURRENCY` sets the worker count. Unset, it is one per CPU core, capped at 4 (each worker uses about 250-300 MB).
- **Recommended:** 2 workers on a 2 vCPU / 4 GB VPS; 3-4 on 4 vCPU / 8 GB.
- Measured with `BENCH_WORKERS=<n> npm run test:scale` (30 concurrent users, mixed dashboard routes): 1 worker p95 629 ms (fails the 500 ms target); 2 workers p50 261 ms, p95 398 ms, p99 498 ms (pass); 4 workers p50 92 ms, p95 400 ms (pass).

### Platform operator access

Set a dedicated `PLATFORM_ADMIN_SECRET`; never reuse `SESSION_SECRET`. Optionally set `SUPER_ADMIN_ALLOWED_IPS` to comma-separated operator source IPs or configure `SUPER_ADMIN_ACCESS_HEADER` with a header that Nginx overwrites from the trusted Cloudflare Access identity. The application returns 404 when a configured perimeter check fails. For Cloudflare Access, require MFA, include `/super-admin/*` (including `/super-admin/api/*`) in the protected path policy, and firewall the origin so clients cannot bypass the proxy. Bootstrap the first operator once using `npm run platform:create-admin -- --email admin@example.com --name "Platform Admin"`; securely save the printed TOTP setup URI in an authenticator, then remove any bootstrap password from the service environment.

The commercial catalog is ₹299/month Starter (50 active members, extra packs up to 100, 3 staff, 1 branch), ₹799/month Growth Pro (150 active members, packs up to 200, 10 staff, 1 branch), and ₹1,799/month Enterprise (500 active members, packs up to 1,000, 25 staff, unlimited branches). Super-Admin can set any gym's member and staff limits on the gym detail page. Tier eligibility is checked separately from a gym's operational module setting and user capability. No customer tier or module setting grants Super-Admin access. For Demo Mode, verify the `aimrix-demo` row has `isDemo=true` before any reset; its sandbox reset is bounded and rejects every non-demo gym. Tier preview is temporary operational state, and manager role preview expires after 2 hours. Do not place customer records in the demo tenant. Keep append-only `AuditLog` and `PlatformAuditLog` triggers enabled and include both tables in encrypted backups.

Provided configs are `deploy/systemd/gym-crm-web.service` (runs `scripts/cluster-server.cjs`, a Node cluster launcher that restarts crashed workers) and `deploy/ecosystem.config.cjs` (PM2 cluster mode). Use one or the other, not both:

```bash
sudo cp deploy/systemd/gym-crm-web.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now gym-crm-web
```

Alternatively, with PM2 (reads `/etc/gym-crm/env`, or the file named by `GYM_CRM_ENV_FILE`): `pm2 start deploy/ecosystem.config.cjs --env production && pm2 save`. After each new build, `pm2 reload gym-crm-web` restarts workers one at a time with no downtime. With systemd, use `sudo systemctl restart gym-crm-web` (a brief restart). Configure Nginx TLS and confirm `/api/health` through the reverse proxy after restart.

## Scheduled jobs

Use the supplied systemd timer/service units. Dry-run before enabling:

```bash
npm run job:daily-maintenance -- --dry-run
npm run job:biometric-sync -- --dry-run
```

Daily maintenance is scheduled for 00:05 IST and biometric sync on its configured timer. For installations using cron, run the same job commands as the `gymcrm` account with the production env loaded; monitor logs and job-run records. Protect `/api/cron/*` with `CRON_SECRET`.

## Backups and restore

`deploy/backup-db.sh` creates compressed PostgreSQL dumps, checks gzip integrity, and prunes according to its retention configuration. Schedule it (and copy backups off-host):

```cron
30 2 * * * /srv/gym-crm/deploy/backup-db.sh >> /var/log/gymcrm-backup.log 2>&1
```

To restore, first stop the app, create an empty database with the expected owner, restore the dump, then restart and check health:

```bash
sudo systemctl stop gym-crm-web
sudo -u postgres createdb -O gymcrm fitness_db_restore
zcat /secure-backups/gymcrm_fitness_db_YYYYMMDD_HHMMSS.sql.gz | sudo -u postgres psql fitness_db_restore
sudo -u postgres psql -d fitness_db_restore -v ON_ERROR_STOP=1 -v owner_role=gymcrm -v app_role=gymcrm_app -f deploy/db-least-privilege.sql
# Point the service DATABASE_URL (as gymcrm_app) at the restored DB, run npm run ops:verify-db, then restart.
sudo systemctl start gym-crm-web
```

Do not drop the current production database as the first restore step. Test restores against a separate database and retain encrypted off-site copies.

## First gym tenant onboarding

1. Deploy and apply all 19 migrations before opening the service.
2. Create the gym tenant and its first owner/branch-manager using the supported staff onboarding/admin flow; assign only the capabilities that role requires. Do not share the bootstrap password; require password change.
3. Configure gym profile, timezone/business details, plans, GST/receipt settings, UPI and front-desk policy in Settings.
4. Verify the starter defaults: core desk, plans/day passes, renewals, payments, receipts, attendance/kiosk, leads, retention, and cash close ON. Optional `mobile_fingerprint_checkin`, `instagram_roi`, `diet_plans`, `beginner_onboarding`, `micro_pos`, `amenity_credits`, and `slot_booking` default OFF. `multi_branch_hq`, `member_app_otp`, `trainer_payroll`, and `biometric_sync` default ON; disable these for a starter single-gym tenant if not required. Other flags `leads_board`, `public_rate_card`, and `referral_program` default ON.
5. Check direct URL and server action/API denial after disabling each optional feature, then test re-enabling. Register biometric devices only after HTTPS, serial/device token, and IP policy are configured.
6. Make a test member/payment/receipt, check staff phone masking and role visibility, perform a test cash close, and complete a backup/restore rehearsal before launch.

For the complete route, server-action, API, quota, and role matrix, see the repository root `THREE_LAYER_SAAS_AUDIT.md`.
