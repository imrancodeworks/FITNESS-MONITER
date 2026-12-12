# Front end map: every screen, and where a problem is most likely

Read with [BACKEND_MAP.md](BACKEND_MAP.md). Risk: **High** = money, dates, sign-in or a physical device; **Medium** = forms that change records; **Low** = read-only.

## How to report a bug

Send these five things:

1. The page address (the part after the domain, e.g. `/members/abc123`).
2. Who was signed in (owner, manager, front desk, trainer, member, super admin).
3. What was pressed or typed.
4. What you expected, and what happened (a screenshot helps).
5. The date and time, and any reference code shown on the error screen.

Then find the address in the tables below.

Screen files live in `src/app`; reusable parts in `src/frontend/components`.

## Gym staff screens (`src/app/(dashboard)`)

| Address | What it covers | Risk | Where it can go wrong (one-line reason) |
|---|---|---|---|
| `/` | Dashboard totals, tasks | Medium | Counts differ from a list if the two use different rules for "active" or "archived". |
| `/members` | Member list, search, status | Medium | Status badge depends on which plan counts as current and on today's date in India. |
| `/members/new` | Register member and first payment | High | Money, plan dates and discount are entered together; plan limit of your subscription applies. |
| `/members/import` | Bulk upload | Medium | A badly formatted spreadsheet (dates, phone numbers) is the usual cause of skipped rows. |
| `/members/[id]` | Profile: plans, payments, pause, cancel, access | High | Most buttons live here, so dates and balances from several parts meet. |
| `/members/[id]/edit` | Edit details | Low | Phone number changes affect member sign-in and WhatsApp links. |
| `/memberships/renew` | Renewal | High | Start choice and the "keep unused days" setting decide the new end date. |
| `/payments` | Payment list, UPI claims | High | A claim approved against the wrong bank entry records money that never arrived. |
| `/payments/new` | Collect money | High | Split cash/UPI amounts must add up to the total. |
| `/receipts`, `/receipts/[id]` | Receipts, print, void | High | Voiding changes balances; printing differs between printers. |
| `/unpaid`, `/partially-paid` | Dues | Medium | Balance is total minus payments that are not voided; archived members are left out. |
| `/expiring-soon` | Renewal follow-up | Low | Depends on the "warning days" setting. |
| `/attendance` | Check-ins, devices | High | Biometric devices and their clocks are outside the app. |
| `/attendance/import` | Upload device file | Medium | Device export formats differ by model. |
| `/kiosk` | Door screen | High | Camera permission and network speed on the tablet. |
| `/cash-close` | End-of-shift cash count | High | Expected cash = cash received minus cash expenses and cash salaries since the last close. |
| `/pos` | Counter sales | High | Cart total, stock item price and payment mode. |
| `/leads` | Enquiries, Excel/PDF download | Low | Large lists make the download slow. |
| `/marketing/instagram` | Instagram return | Low | Needs a valid Instagram token. |
| `/retention` | Absent members, review requests | Low | WhatsApp links open outside the app. |
| `/reports` | Summary | Medium | Sums must match the dues lists. |
| `/reports/profit-loss` | Profit and loss | High | Salary not yet run through payroll is estimated by days worked. |
| `/reports/trainers` | Payroll and commission | High | Days worked, joining date, last working day and daily rate decide the amount. |
| `/trainers` | Trainers and PT packages | High | Session counts drive commission. |
| `/staff` | Staff logins and permissions | High | Turning someone off also sets their last working day. |
| `/settings` | Gym profile, prices, switches | Medium | A wrong price or switch changes every later sale. |
| `/settings/slots` | Time slots | Low | Capacity limits. |
| `/hq` | All branches (chain owner) | Medium | Totals across branches; check the branch switcher first. |
| `/audit-log` | History of changes | Low | Read-only. |
| `/locked` | Feature not in plan | Low | Shown because of your subscription tier. |

## Member, trainer and public screens

| Address | What it covers | Risk | Where it can go wrong |
|---|---|---|---|
| `/m/login`, `/m/auth/link` | Member sign-in (code or link) | High | The code is sent by WhatsApp, which must be configured. |
| `/m`, `/m/pass` | Member's plan, dues, entry pass | High | Entry pass depends on phone time and plan dates. |
| `/trainer-portal`, `/trainer-portal/members/[id]` | Trainer's members and sessions | Medium | A session can only be logged inside the package's dates. |
| `/checkin/[gymId]` | Self check-in | Medium | Fingerprint/passkey support varies by phone. |
| `/join/[gymSlug]` | Public price card and enquiry | Low | Rate-limited, so many tries from one place are refused. |
| `/p/[token]` | Pay link | High | Money goes by UPI outside the app; staff must confirm it. |
| `/r/[token]` | Shared receipt | Low | Link expires or is mistyped. |
| `/login`, `/logout`, `/forgot-password` | Staff sign-in | High | Repeated wrong passwords are blocked for a while; reset is done by an admin. |
| `/account/password` | Change password | Medium | First sign-in must change the temporary password. |
| `/subscription-paused` | Gym suspended | Low | Set by the super admin. |

## Super admin screens (`src/app/super-admin`)

| Address | What it covers | Risk | Where it can go wrong |
|---|---|---|---|
| `/super-admin/login`, `/super-admin/security` | Sign-in, passkeys | High | A lost passkey needs the recovery steps on the server. |
| `/super-admin` | Platform overview | Low | Totals across every company. |
| `/super-admin/gyms`, `/gyms/[id]` | Create, suspend, change tier | High | A tier change immediately locks or unlocks features. |
| `/super-admin/chains`, `/chains/[id]` | Chains and branches | High | Adding a branch moves that gym's data into the chain's space. |
| `/super-admin/plans` | Subscription limits | Medium | Lower limits block new members or staff. |
| `/super-admin/audit` | Platform history | Low | Read-only. |
| `/super-admin/demo` | Demo gym | Low | Demo data is fake and can be reset. |

## Reusable parts (`src/frontend/components`)

| Part | Used for | Where it can go wrong |
|---|---|---|
| `ui/Confirm`, `SubmitButton`, `ui/Modal`, `ui/Skeleton` | "Are you sure?", spinners, pop-ups, loading | A problem here shows on many screens at once. |
| `AddMemberForm`, `RenewMembershipForm`, `RecordPaymentForm`, `payments/DeskPaymentForm` | Money entry | The preview total is calculated in the browser; the server's figure is the one saved. |
| `member/CancelMembershipForm`, `FreezeMembershipCard`, `receipts/VoidPaymentForm` | Undo and pause | Each is refused by the server when money or dates do not allow it. |
| `trainers/PayrollSheet`, `trainers/PayrollControls`, `trainers/TrainerActions` | Payroll | "Days worked" can be changed by hand before paying. |
| `pos/Counter`, `cash-close/CashCloseForm` | Counter and day close | Double taps are blocked by a one-time key; a refresh starts a new one. |
| `kiosk/KioskScreen`, `kiosk/PassScanner`, `public/CheckinForm`, `member/MemberPassQr` | Door | Camera, screen brightness and offline moments. |
| `member/ServiceWorkerRegistration` | Install on phone | An old cached copy after an update; reload once. |
| `Sidebar`, `BranchSwitcher`, `BackButton`, `LiveRefresh` | Navigation | A menu item hidden by role or plan is often mistaken for a bug. |
| Everything else in the folder (member metrics, diet plan, onboarding, amenity credits, leads board, retention, imports, settings forms, charts, WhatsApp and print buttons) | One screen each | Follow the screen's row above. |
