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
- **Three-Layer SaaS Entitlements:** Subscription lifecycle (ACTIVE/TRIAL/GRACE), tier entitlements and explicit module settings, then role capabilities are checked at page and server boundaries.
- **IST Timezone Correctness:** Single source of truth for Indian Standard Time (`Asia/Kolkata`, UTC+05:30) date arithmetic, preventing boundary errors between 00:00 and 05:30 IST.

---

## Per-Gym Feature Flags and Day-One Defaults

Feature flags are controlled in Settings and are enforced at page and server-action/API boundaries. New gyms receive core desk features, plans/day passes, renewals, payments, receipts, attendance/kiosk, leads, retention, and cash close enabled.

| Flag | New-gym default |
|---|---:|
| multi_branch_hq, member_app_otp, trainer_payroll, biometric_sync | ON (disable unused single-gym modules) |
| leads_board, retention_radar, cash_drawer_close, public_rate_card, referral_program | ON |
| mobile_fingerprint_checkin, instagram_roi, diet_plans, beginner_onboarding, micro_pos, amenity_credits, slot_booking | OFF |
| mask_member_phones_for_staff | OFF (enable to mask phone values and WhatsApp links for staff) |

Nineteen ordered Prisma migrations currently live under prisma/migrations. Run `npx prisma migrate deploy` in production; do not edit migration history after deployment. For WebAuthn set WEBAUTHN_RP_ID to the site hostname and WEBAUTHN_ORIGIN to the exact HTTPS origin. Set TOKEN_ENCRYPTION_KEY only when storing encrypted Instagram tokens.

## SaaS plans and platform operations

Commercial tiers are ₹299/month Starter (one branch, 50 active members, 3 staff), ₹799/month Growth Pro (one branch, 150 active members, 10 staff), and ₹1,799/month Enterprise (unlimited branches, 500 active members, 25 staff). Member limits are never unlimited: a gym can buy extra member packs up to a plan ceiling (Starter +50 for ₹149/month up to 100; Growth Pro +50 for ₹199/month up to 200; Enterprise +100 for ₹249/month up to 1,000), after which it should upgrade. The Super-Admin can set any gym's member and staff limits from the gym detail page (audited as `PLATFORM_GYM_LIMITS_CHANGED`); these defaults live in `src/shared/plan-catalog.ts` and can be changed there. Starter includes core operations and Leads CRM; Growth Pro adds the Growth modules; Enterprise adds HQ, payroll, member OTP, amenity credits, and slot booking. A tier grants eligibility, while each entitled module's operational setting remains independently controlled. Staff roles and capabilities apply after both subscription and module checks. An explicit Super-Admin feature override applies only to its named module.

The isolated platform control plane requires a distinct `PLATFORM_ADMIN_SECRET` (32+ random characters in production). `SUPER_ADMIN_ALLOWED_IPS` optionally constrains operator IPs; `SUPER_ADMIN_ACCESS_HEADER` optionally verifies a trusted reverse-proxy header that the proxy must overwrite. Bootstrap an operator with `npm run platform:create-admin -- --email admin@example.com --name "Platform Admin"`; save the one-time TOTP setup URI securely. Restrict `/super-admin/*` at the edge, require MFA, and firewall direct origin access. Demo Mode operates only on the verified `aimrix-demo` sandbox tenant, with tier preview and a 30-minute manager role preview; never use it as a live customer reset workflow. See [deploy/README.md](deploy/README.md) and [THREE_LAYER_SAAS_AUDIT.md](THREE_LAYER_SAAS_AUDIT.md).

## Day-One Gym Onboarding and Data Portability

### Provision a paying gym on the VPS

After deploying migrations, provision a gym without using development seed data. Enter the initial password without echoing it into terminal history, then run:

```bash
read -rsp "Initial manager password: " TENANT_OWNER_PASSWORD; echo
export TENANT_OWNER_PASSWORD
npm run tenant:create -- --name "Northside Fitness" --slug northside-fitness --owner-email owner@example.in --owner-name "Gym Owner" --tier starter
unset TENANT_OWNER_PASSWORD
```

Use `--tier starter`, `--tier pro`, or `--tier enterprise`. `--dry-run` checks inputs and uniqueness and prints the planned defaults without writing to Postgres; a dry run does not require a password. Repeating the exact gym slug and owner email is idempotent. The command never prints the initial password. It creates a manager login that must change its password on first sign-in, the five starter plans, tier feature flags, and a `GYM_PROVISIONED` audit entry. Starter plan prices are set to ₹0 placeholders; set each plan price in Settings before selling memberships.

### Import and export members

Managers and owners can open **Members → Import members** (`/members/import`), download the sample CSV, fill the required columns, upload CSV/XLSX (maximum 2 MB and 2,000 rows), review validation and duplicate rows, then explicitly commit. Phone duplicates are skipped. Membership dates are interpreted as IST. Imported opening payments use the non-cash `NETBANKING` mode because the file has no collection-date/method fields; GST is not recalculated and imported amounts do not enter cash drawer totals. Set the correct collection details separately if required by your accounting process.

Managers and owners can download **Export CSV** from the Members page or GET `/api/export/members`. The export is scoped to the signed-in gym and contains member details, active membership expiry, and balance due. Spreadsheet formula prefixes are neutralized, the streamed export is capped at 20,000 rows, and export access is audit logged.

Unhandled app and dashboard errors display a recovery view. Server logs record a structured scope and Next error digest, without sending stack traces or database messages to the browser.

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
TOKEN_ENCRYPTION_KEY="<optional independent 32-byte base64 key for Instagram tokens>"
WEBAUTHN_RP_ID="localhost"
WEBAUTHN_ORIGIN="http://localhost:3060"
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
Runs the security and tenancy suite covering multi-tenant isolation, RBAC capability checks, tier and quota boundaries, session revocation, database trigger immutability, and billing integrity:
```bash
npm run test:security
```

### Full Playwright Responsive E2E Suite
Runs auth and release flows across 10 responsive viewports, with heavier business and SaaS lifecycle journeys on desktop and 390px mobile projects:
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

# 2. Restore into a separate database and validate it before changing the live service
sudo -u postgres createdb -O gymcrm fitness_db_restore
gunzip -c /var/backups/postgres/gymcrm_fitness_db_YYYYMMDD_HHMMSS.sql.gz | sudo -u postgres psql fitness_db_restore
# Point DATABASE_URL at the restored database after validation.

# 3. Restart web service after DATABASE_URL is updated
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
Set gym profile, discount cap, admission fee, receipt footer, and flags from the Settings screen. For SQL onboarding, explicitly insert the same state as the Settings UI; defaults for a new gym are shown in the table above. Opt-in modules should remain false until configured.

```sql
INSERT INTO "Setting" ("id", "gymId", "key", "value", "updatedAt") VALUES
  (gen_random_uuid()::text, 'aimrix-omr', 'maxFrontDeskDiscountPercent', '10', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'admissionFeeEnabled', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'admissionFeeAmount', '500', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'receiptFooter', 'Thank you for choosing Aimrix Fitness!', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'multi_branch_hq', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'member_app_otp', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'trainer_payroll', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'biometric_sync', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'leads_board', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'retention_radar', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'cash_drawer_close', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'public_rate_card', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'referral_program', 'true', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'mobile_fingerprint_checkin', 'false', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'instagram_roi', 'false', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'diet_plans', 'false', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'beginner_onboarding', 'false', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'micro_pos', 'false', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'amenity_credits', 'false', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'slot_booking', 'false', NOW()),
  (gen_random_uuid()::text, 'aimrix-omr', 'mask_member_phones_for_staff', 'false', NOW());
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
