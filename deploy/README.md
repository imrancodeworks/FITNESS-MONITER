# Gym CRM — Production VPS Deployment Guide

This guide describes the standard Linux VPS layout for running Gym CRM with Next.js standalone mode, PostgreSQL, Systemd/PM2, and Nginx.

## Production Directory & Release Layout

Standard root path: `/srv/gym-crm`

```text
/srv/gym-crm/
├── .next/
│   ├── standalone/          # Created by Next.js standalone build
│   │   ├── server.js        # Entry point for Node.js server
│   │   ├── node_modules/    # Bundled minimal production dependencies
│   │   └── package.json
│   └── static/              # Must be copied to .next/standalone/.next/static
├── public/                  # Must be copied to .next/standalone/public
├── prisma/
│   ├── schema.prisma        # Database schema
│   └── migrations/          # SQL migrations
├── scripts/
│   └── jobs/
│       └── run-job.ts       # VPS background job runner
├── deploy/                  # Production configurations (nginx, systemd, pm2, backup)
├── package.json
└── node_modules/            # Installed workspace dependencies (needed for prisma migrate & tsx jobs)
```

## Environment File

Stored securely at `/etc/gym-crm/env` (permissions `0600`, owned by `gymcrm:gymcrm`):

```bash
DATABASE_URL="postgresql://gymcrm:SECURE_PASS@127.0.0.1:5432/fitness_db?schema=public&connection_limit=10&pool_timeout=10"
DIRECT_URL="postgresql://gymcrm:SECURE_PASS@127.0.0.1:5432/fitness_db?schema=public"
SESSION_SECRET="GENERATE_48_BYTES_BASE64_URL_SECRET"
APP_BASE_URL="https://gym.example.com"
TRUSTED_PROXY_HOPS="1"
CRON_SECRET="GENERATE_CRON_SECRET"
NODE_ENV="production"
PORT="3060"
HOSTNAME="127.0.0.1"
```

## Deployment / Release Commands

When releasing a new build:

```bash
# 1. Pull latest code
cd /srv/gym-crm
git pull origin master

# 2. Install dependencies & generate prisma client
npm ci
npx prisma generate

# 3. Apply database migrations
npx prisma migrate deploy

# 4. Build Next.js standalone
npm run build

# 5. Copy static assets to standalone directory (required by Next.js standalone)
cp -r public .next/standalone/
cp -r .next/static .next/standalone/.next/

# 6. Restart web service
sudo systemctl restart gym-crm-web.service
# OR if using PM2:
# pm2 reload deploy/ecosystem.config.cjs --env production
```

## Running VPS Background Jobs

Jobs run directly from the workspace root using `tsx scripts/jobs/run-job.ts` without relying on HTTP endpoints:

```bash
# Daily maintenance (00:05 IST)
npm run job:daily-maintenance

# Hourly biometric sync
npm run job:biometric-sync
```

These are managed via `deploy/systemd/gym-crm-daily-maintenance.timer` and `deploy/systemd/gym-crm-biometric-sync.timer`.
