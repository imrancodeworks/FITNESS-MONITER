# Staging that behaves like production

Staging runs the **same build, process model and database rules** as production so that
shared rate-limit windows, the 15-second plan-rule cache, append-only audit triggers and IST
date maths behave exactly as they will for customers.

| Concern | Production | Staging (must match) |
|---|---|---|
| Server | `.next/standalone` via `scripts/cluster-server.cjs` | same, `WEB_CONCURRENCY=2` minimum |
| Proxy | Nginx, overwrites `X-Forwarded-For` | same config, own `server_name` + TLS |
| Client IP trust | `TRUSTED_PROXY_HOPS=1` | `TRUSTED_PROXY_HOPS=1` |
| Clock | `TZ=Asia/Kolkata` (systemd unit) | `TZ=Asia/Kolkata` |
| Database | PostgreSQL 15/16, `prisma migrate deploy` | same major version, separate database |
| Triggers | `audit_log_append_only`, `platform_audit_log_append_only` | present and enforcing |
| Rate limits | shared `RateLimit` table | shared `RateLimit` table |
| Plan rules | `PlatformPlanRule`, 15 s per-worker cache | same |

## Set up

1. Create database `fitness_staging` and a `gymcrm_staging` role (never point staging at production data). Mirror production roles: `gymcrm_staging` owns the tables and runs migrations; the app connects as a separate role set up with `deploy/db-least-privilege.sql` (`-v owner_role=gymcrm_staging -v app_role=gymcrm_staging_app`). See `deploy/DATABASE_ROLES.md`.
2. Deploy the repository to `/srv/gym-crm-staging`; copy `env.staging.example` to `/etc/gym-crm-staging/env` and fill it.
3. `npm ci && npm run ci:verify-migrations && npm run build` (the migration gate also proves the triggers refuse UPDATE/DELETE).
4. Install `gym-crm-web-staging.service`; add an Nginx server block identical to `deploy/nginx.conf.example`
   with `server_name staging.gym.example.com` and `proxy_pass http://127.0.0.1:3061`.
5. Seed or provision test gyms (`npm run tenant:create -- … --tier starter|pro|enterprise`).

## Prove parity after every deploy

```bash
cd /srv/gym-crm-staging
set -a; . /etc/gym-crm-staging/env; set +a
npm run staging:parity                           # read-only
npm run staging:parity -- --plan-rule-roundtrip  # also proves plan-rule propagation (2 audited rule changes)
```

It checks, through Nginx and the cluster: TZ in the shell and every worker, ≥ 2 workers, that a
spoofed `X-Forwarded-For` is ignored, migrations and triggers, one RateLimit window shared by all
workers, and that every worker converges on the same plan rules within the 15 s cache.
`STAGING_PROBES=true` is required for the shared-window probe and must **never** be set in production.

Then run the browser regression against staging:

```bash
PLAYWRIGHT_BASE_URL=https://staging.gym.example.com npm run test:e2e:matrix
```

and complete the physical sign-off in [../BIOMETRIC_SIGNOFF.md](../BIOMETRIC_SIGNOFF.md).

> Running the parity check from Windows (a local rehearsal, not real staging): start the cluster
> from PowerShell, not Git Bash (Git Bash drops `TZ` for Windows programs), and set
> `NODE_CLUSTER_SCHED_POLICY=rr` — Linux uses round-robin by default, Windows does not.
