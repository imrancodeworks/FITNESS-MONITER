# Back end map: which server file is behind each screen, and where a problem is most likely

Read with [FRONTEND_MAP.md](FRONTEND_MAP.md). Paths are under `src/backend` unless stated.

**Actions** (`actions/`) receive what a form sends and check who is allowed. **The files beside them** do the work.

## Page to server file

| Screen | Server files behind it |
|---|---|
| `/` | `retention`, `feature-flags`, `gym-settings` |
| `/members`, `/members/new`, `/members/import`, `/members/[id]`, `/members/[id]/edit` | `actions/member`, `actions/membership`, `actions/payment`, `actions/freeze`, `actions/task5`, `actions/referrals`, `billing`, `membership-freeze`, `member-import`, `member-export`, `diet-engine` |
| `/memberships/renew` | `actions/membership` → `billing` |
| `/payments`, `/payments/new`, `/receipts`, `/receipts/[id]`, `/api/receipts/[id]`, `/r/[token]` | `actions/payment`, `actions/pay-claim`, `billing`, `receipt`, `receipt-link`, `whatsapp` |
| `/unpaid`, `/partially-paid`, `/expiring-soon`, `/reports` | Queries in the page itself; balance rule in `src/shared/payments.ts` |
| `/attendance`, `/attendance/import`, `/kiosk`, `/checkin/[gymId]`, `/api/kiosk/*`, `/api/hardware/punch`, `/api/webauthn/*` | `actions/attendance`, `actions/attendance-import`, `actions/devices`, `punch`, `devices`, `kiosk`, `kiosk-feed`, `roaming`, `slot-access`, `webauthn` |
| `/adms/[token]/iclock/*`, `/api/iclock/*` | `adms-handlers`, `adms`, `iclock-http` (biometric machines) |
| `/cash-close` | `actions/cash-close` → `cash-close` |
| `/pos` | `actions/task5` → `task5` |
| `/leads`, `/join/[gymSlug]`, `/api/export/leads` | `actions/leads`, `actions/lead-capture`, `lead-export` |
| `/marketing/instagram`, `/retention` | `actions/instagram`, `instagram`, `actions/retention`, `retention` |
| `/reports/profit-loss`, `/api/export/profit-loss` | `actions/profit-loss`, `profit-loss` |
| `/reports/trainers`, `/trainers`, `/trainer-portal`, `/api/reports/trainers` | `actions/payroll`, `payroll`, `actions/trainers`, `trainer-stats` |
| `/staff`, `/settings`, `/settings/slots`, `/hq`, `/audit-log`, `/locked` | `actions/staff`, `staff-quota`, `actions/settings`, `gym-settings`, `feature-settings`, `hq`, `actions/branch`, `audit-viewer`, `entitlements` |
| `/m`, `/m/login`, `/m/auth/link`, `/m/pass`, `/p/[token]` | `actions/member-app`, `member-app`, `member-auth`, `pay` |
| `/login`, `/logout`, `/account/password`, `/forgot-password`, `/subscription-paused` | `actions/auth`, `session`, `auth-guard`, `rate-limit` |
| `/super-admin/*` and `/super-admin/api/*` | `platform-*`, `plan-rules`, `demo-sandbox`, `tenant-provisioning`, `totp` |
| `/api/export/members` | `member-export` |
| `/api/cron/reminders`, `/api/cron/access-sync` | `cron-auth`, `jobs/*`, `notifications` |
| `/api/health`, `/api/health/deep` | `ops-health` |

## Where problems are most likely

### Money and dates (check these first)

| File | Holds | One-line reason it can break |
|---|---|---|
| `billing.ts` | Plans, payments, void, cancel, carry-over | Every balance and end date starts here. |
| `membership-freeze.ts` | Pause and resume | Moves end dates and any booked renewal. |
| `payroll.ts`, `actions/payroll.ts`, `src/shared/payroll.ts` | Salary, part month, daily rate, commission | Depends on joining date, last working day and days entered. |
| `profit-loss.ts` | Profit report | Adds recorded money and estimated unpaid salary. |
| `cash-close.ts` | Day close | Counts by the time an entry was recorded, not the date typed on it. |
| `task5.ts` | Counter sales, steam/sauna credits | Expiry and double-sale protection. |
| `src/shared/ist-date.ts` | Indian calendar days, plan end | A change here moves dates everywhere. |
| `src/shared/payments.ts` | Balance rule | The same rule is also written in SQL in some reports; change both together. |

### Access and safety

| File | Holds | One-line reason it can break |
|---|---|---|
| `auth-guard.ts`, `session.ts`, `src/shared/permissions.ts` | Who may do what | A new action without a check would be open to the wrong role. |
| `tenancy/*` | One set of tables per company | Code run outside a request must say which company it is for. |
| `platform-*`, `platform-chains.ts`, `tenancy/move.ts` | Super admin and chains | Moving a gym into a chain copies all its rows in one step. |
| `rate-limit.ts`, `client-ip.ts`, `cron-auth.ts`, `signing.ts`, `crypto.ts`, `env.ts` | Protection and secrets | A wrong or missing server setting stops sign-in or jobs. |
| `audit.ts`, `platform-audit.ts`, `logger.ts`, `safe-error.ts` | History and error messages | Check the server log with the time of the problem. |

### Outside services

| File | Depends on |
|---|---|
| `whatsapp.ts`, `notifications.ts`, `jobs/reminders.ts` | A WhatsApp account and its templates. |
| `adms*.ts`, `devices.ts`, `punch.ts`, `jobs/access-sweep.ts` | The biometric machine and its network. |
| `instagram.ts` | Instagram's token and limits. |

### Remaining server files

`attendance-import`, `member-import`, `member-export`, `lead-export` (file formats); `feature-flags`, `entitlements`, `plan-rules`, `staff-quota` (what a subscription allows); `gym`, `prisma`, `form-data`, `route-schemas`, `webauthn-errors`, `phone-mask` (helpers); `demo-sandbox` (fake demo data).

## Database rules that protect the figures

- Money, quantities and session counts cannot be negative; a plan cannot end before it starts.
- A branch's plans, payments, pauses and PT packages can only point at that branch's own members, plans and trainers.
- One salary record per person per month; one-time keys stop a double-tapped sale or payment being saved twice.
- A message mentioning a "constraint" means one of these rules refused the data: report it, it is not expected in normal use.

## Known limits

- A gym removed from a chain stays in the chain's data space: it works on its own and can rejoin that chain, but cannot join a different one.
- Cash paid from money that was not in the drawer should not be recorded as "Cash", or the day close will show a surplus.
- Someone switched off and back on after more than two days gets a new joining date; salary not recorded in payroll for the earlier stretch drops out of the profit report, so run payroll first.
- After an update, run `npm run db:migrate:companies` as well as `prisma migrate deploy` when separate company tables are on.
