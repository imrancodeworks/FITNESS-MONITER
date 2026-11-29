# Gym CRM & Multi-Tenant Management Platform

Production-grade, multi-tenant gym management, membership billing, biometric access control, and staff operations platform built with **Next.js 16 (App Router)**, **PostgreSQL**, and **Prisma ORM**.

Designed for robust self-hosted deployment on standard 2–4 GB RAM Linux VPS environments without cloud vendor lock-in or third-party SaaS dependencies.

---

## Key Capabilities & Security Architecture

- **Multi-Tenant Isolation:** Complete isolation leading with `gymId` across all data models, queries, and composite database indexes.
- **GST-Compliant Invoicing:** Indian GST calculation (CGST + SGST, SAC 999723) with strict HTML escaping against stored XSS and responsive print-to-PDF formatting.
- **Financial Integrity & Double-Submit Protection:** Strict idempotency keys on memberships and payments, duplicate UTR detection per gym, overpayment prevention, and role-based discount caps.
- **Append-Only Immutable Audit Log:** Database trigger-enforced immutability (`BEFORE UPDATE OR DELETE ON "AuditLog"`) guaranteeing forensic traceability.
- **Biometric Device Integration (ADMS):** Native Push SDK / ADMS protocol support for eSSL and ZKTeco devices (`/adms/:token/iclock/cdata`) with IP validation and push tokens.
- **Per-Gym Feature Flags:** Toggleable module gates (`multi_branch_hq`, `member_app_otp`, `trainer_payroll`, `biometric_sync`, `leads_board`) enforced at both UI navigation and server boundaries.
- **IST Timezone Correctness:** Single source of truth for Indian Standard Time (`Asia/Kolkata`, UTC+05:30) date arithmetic, preventing boundary errors between 00:00 and 05:30 IST.

---

## 1. Local Development Setup

### Prerequisites
- **Node.js:** `v20.x` or `v22.x` (LTS recommended)
- **PostgreSQL:** `15.x` or `16.x` (or Docker)
- **npm:** `v10.x+`

### Step 1: Clone & Install Dependencies
```bash
git clone <repo-url>
cd FITNESS-MONITER-main
npm install
```

### Step 2: Environment Configuration
Create a local `.env` file from the example template:
```bash
cp .env.example .env
```

Generate strong cryptographically random keys for `SESSION_SECRET` and `RECEIPT_LINK_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Configure the connection string and secrets in `.env`:
```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5433/fitness_db?schema=public&connection_limit=10&pool_timeout=10"
SESSION_SECRET="<generated-random-base64url-secret-at-least-32-chars>"
RECEIPT_LINK_SECRET="<generated-random-base64url-secret-at-least-32-chars>"
NODE_ENV="development"
APP_BASE_URL="http://localhost:3060"
TRUSTED_PROXY_HOPS="1"
```

### Step 3: Run Database Migrations & Seed Data
```bash
# Apply Prisma migrations
npx prisma migrate dev

# Seed test gyms, plans, staff roles, and members
npx prisma db seed
```

### Step 4: Start Development Server
```bash
npm run dev
```
The dashboard will be available at [http://localhost:3060](http://localhost:3060).

---

## 2. Running Test Suites

### Automated Security, Tenancy & Financial Test Suite
Runs 21 comprehensive automated tests covering multi-tenant isolation, RBAC capability checks, session revocation, database trigger immutability, and billing integrity:
```bash
npm run test:security
```

### Full Playwright Responsive E2E Suite
Runs 70 end-to-end tests across 10 responsive device viewports:
```bash
npx playwright test
```

---

## 3. Production Linux VPS Deployment (Ubuntu 22.04 / 24.04 LTS)

The application is tuned to run on a single 2–4 GB RAM Linux VPS (Hetzner, DigitalOcean, Linode, AWS EC2).

### Step 1: System Packages & Node.js
```bash
sudo apt update && sudo apt install -y curl git build-essential nginx certbot python3-certbot-nginx postgresql postgresql-contrib

# Install Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

### Step 2: Dedicated Service User
```bash
sudo useradd -m -s /bin/bash gymcrm
sudo su - gymcrm
```

### Step 3: Clone & Build Standalone Server
```bash
git clone <repo-url> /home/gymcrm/app
cd /home/gymcrm/app
npm ci

# Configure production .env
cp .env.example .env
# Edit .env with production database credentials, strong secrets, and APP_BASE_URL
nano .env

# Deploy database schema
npm run db:migrate:deploy

# Build production standalone package (automatically copies static assets)
npm run build:vps
```

### Step 4: Process Supervision

#### Option A: PM2 Process Manager (Recommended)
Install PM2 globally and start via the included configuration:
```bash
sudo npm install -g pm2
pm2 start deploy/ecosystem.config.cjs
pm2 save
pm2 startup
```

#### Option B: Systemd Service Unit
Copy and enable the provided systemd service:
```bash
sudo cp deploy/systemd/gym-crm-web.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now gym-crm-web
```

### Step 5: Nginx Reverse Proxy & TLS Certificate
Copy the pre-configured Nginx reverse proxy configuration:
```bash
sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/gymcrm
sudo nano /etc/nginx/sites-available/gymcrm   # Replace yourdomain.com with your actual domain
sudo ln -s /etc/nginx/sites-available/gymcrm /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# Provision Let's Encrypt TLS certificate
sudo certbot --nginx -d gym.yourdomain.com
```

### Step 6: Systemd Scheduled Jobs (IST Timers)
Set up automated daily maintenance and biometric access synchronization:
```bash
# Add systemd service and timer files for jobs:
# 1. Daily maintenance runs at 00:05 IST:
#    /usr/bin/node /home/gymcrm/app/node_modules/tsx/dist/cli.mjs /home/gymcrm/app/scripts/jobs/run-job.ts daily-maintenance
# 2. Biometric sync runs every 15 minutes:
#    /usr/bin/node /home/gymcrm/app/node_modules/tsx/dist/cli.mjs /home/gymcrm/app/scripts/jobs/run-job.ts biometric-sync
```

---

## 4. Automated Database Backups & Disaster Recovery

### Automated Daily Backups
The script `deploy/backup-db.sh` performs automated compressed `pg_dump` with:
- Strict error checking (`set -euo pipefail`)
- Gzip compression (`.sql.gz`)
- 14-day rolling retention pruning
- Backup archive integrity verification (`gzip -t`)

Schedule in root or postgres crontab (`crontab -e`):
```cron
# Run backup daily at 02:30 IST
30 2 * * * /home/gymcrm/app/deploy/backup-db.sh >> /var/log/gymcrm-backup.log 2>&1
```

### Database Restore Procedure
To restore from a backup:
```bash
# 1. Stop web service
sudo systemctl stop gym-crm-web

# 2. Restore database
sudo -u postgres dropdb fitness_db
sudo -u postgres createdb -O gymcrm fitness_db
gunzip -c /var/backups/postgres/gymcrm_fitness_db_YYYYMMDD_HHMMSS.sql.gz | sudo -u postgres psql fitness_db

# 3. Restart web service
sudo systemctl start gym-crm-web
```

---

## 5. Onboarding a New Gym Tenant

Follow these steps to configure a new independent gym branch:

### 1. Insert Gym Record in PostgreSQL
```sql
INSERT INTO "Gym" ("id", "name", "branchCode", "phone", "email", "address", "city", "state", "pincode", "gstin", "upiId", "createdAt", "updatedAt")
VALUES (
  'aimrix-omr',
  'Aimrix Fitness OMR',
  'OMR',
  '9876543210',
  'omr@aimrixfitness.com',
  'Plot 45, Rajiv Gandhi Salai, Navalur',
  'Chennai',
  'Tamil Nadu',
  '600130',
  '33AAAAA0000A1Z5',
  'aimrixomr@okicici',
  NOW(),
  NOW()
);
```

### 2. Create Initial Branch Manager Account
Hash the initial password using `bcryptjs` (salt rounds: 12) and create the staff user:
```sql
INSERT INTO "User" ("id", "gymId", "name", "email", "password", "role", "isActive", "mustChangePassword", "createdAt", "updatedAt")
VALUES (
  gen_random_uuid()::text,
  'aimrix-omr',
  'Manager OMR',
  'manager.omr@aimrixfitness.com',
  '<bcrypt-hashed-password>',
  'BRANCH_MANAGER',
  true,
  true,
  NOW(),
  NOW()
);
```

### 3. Configure Initial Gym Settings & Feature Flags
Insert default settings for the gym in the `Setting` table:
```sql
INSERT INTO "Setting" ("id", "gymId", "key", "value", "updatedAt") VALUES
  (gen_random_uuid()::text, 'aimrix-omr', 'maxFrontDeskDiscountPercent', '10', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'admissionFeeEnabled', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'admissionFeeAmount', '500', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'receiptFooter', 'Thank you for choosing Aimrix Fitness!', NOW()),
  -- Feature flags (set to 'true' or 'false')
  (gen_random_uuid()::text, 'aimrix-omr', 'multi_branch_hq', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'member_app_otp', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'trainer_payroll', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'biometric_sync', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'leads_board', 'true', NOW());
```

### 4. Configure ZKTeco / eSSL Biometric Devices
1. In the Gym CRM dashboard under **Access & Attendance -> Devices**, click **Add Device** to register the device serial number.
2. Note the generated **Push Token** for the gym/device.
3. On the physical biometric device (or in its web interface):
   - **ADMS / Cloud Server IP:** Enter your VPS IP / domain (e.g. `gym.yourdomain.com`).
   - **Port:** `80` (or `443` if using TLS proxy).
   - **Server Path:** `/adms/<device-push-token>/iclock/cdata.aspx`
4. The device will automatically establish contact, synchronize user lists, and push check-in events in real time.

---

## 6. Project Structure Overview

```
├── deploy/                        # Production deployment kit
│   ├── backup-db.sh               # Daily compressed pg_dump script
│   ├── ecosystem.config.cjs       # PM2 standalone configuration
│   ├── nginx.conf.example         # Production Nginx reverse proxy
│   └── systemd/gym-crm-web.service # Systemd service unit
├── prisma/                        # Database schema & migrations
│   ├── migrations/                # Version-controlled SQL migrations
│   ├── schema.prisma              # Data models with composite indexes
│   └── seed.js                    # Test tenant seeding script
├── scripts/
│   ├── copy-standalone-assets.js  # Automated standalone static asset copier
│   └── jobs/run-job.ts            # Scheduled cron job runner
├── src/
│   ├── app/                       # Next.js App Router (pages & route handlers)
│   ├── components/                # UI components
│   ├── jobs/                      # Scheduled tasks (maintenance, sweep, sync)
│   ├── lib/                       # Core domain logic
│   │   ├── access.ts              # Turnstile & gate access rules
│   │   ├── audit.ts               # AuditLog writing & metadata capture
│   │   ├── billing.ts             # Billing, payments, idempotency & voiding
│   │   ├── feature-flags.ts       # Module guards & feature toggles
│   │   ├── gym-settings.ts        # Per-gym configuration
│   │   ├── ist-date.ts            # IST timezone arithmetic
│   │   ├── permissions.ts         # Role capability map (RBAC)
│   │   ├── prisma.ts              # Global singleton Prisma client
│   │   ├── receipt.ts             # HTML tax invoices with XSS escaping
│   │   └── session.ts             # JWT sessions & version revocation
│   └── proxy.ts                   # Edge middleware convenience redirects
└── tests/                         # Permanent automated test suite
    ├── auth-session.test.ts       # Secrets & session hardening tests
    ├── features-receipts-biometrics.test.ts # Feature flags & receipt XSS tests
    ├── financial-audit.test.ts    # Billing, idempotency & audit immutability
    ├── ist-jobs.test.ts           # IST arithmetic & job idempotency
    ├── multi-tenant.test.ts       # Tenant isolation tests
    └── rbac.test.ts               # RBAC capability assertions
```
