# Physical hardware & biometric sign-off (mandatory before each production release)

Automated tests cannot touch a real Secure Enclave, a real fingerprint sensor or a real
eSSL/ZKTeco terminal. These checks are done **by a person, on real devices, against staging
over live HTTPS** — the exact `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN` production will use the same
way. A release is blocked until every row below has a result, a name and a date.

## Before you start

- [ ] Staging passes `npm run staging:parity` (deploy/staging/README.md).
- [ ] `WEBAUTHN_RP_ID` = the staging host name only (no scheme, no port); `WEBAUTHN_ORIGIN` = `https://` + that host. A real, trusted TLS certificate (not self-signed — phones refuse WebAuthn on untrusted origins).
- [ ] Test gym on **Enterprise** (fingerprint check-in, member app and biometric sync are switched on in Settings).
- [ ] Devices: one **iPhone with Face ID** (current iOS, Safari) and one **Android phone with a fingerprint sensor** (current Chrome, Google Password Manager). Note models and OS versions in the table.
- [ ] One **eSSL/ZKTeco** terminal with ADMS/Push (e.g. eSSL X990, K90 Pro, ZKTeco SpeedFace), firmware noted, on a network that can reach staging over HTTPS.

## A. Super-Admin passkeys (`/super-admin/security`, `/super-admin/login`)

Run on **both** phones.

| # | Step | Expected |
|---|------|----------|
| A1 | Sign in with password + authenticator code, open Security, add a passkey (re-enter password) | Face ID / fingerprint prompt appears; passkey listed with a name and date; audit entry written |
| A2 | Sign out, choose "Sign in with passkey" | Biometric prompt only; lands on `/super-admin`; no password asked |
| A3 | Cancel the biometric prompt | Friendly error, stays on login, no lock-out |
| A4 | Replay: capture a finished passkey sign-in request (browser dev tools / proxy) and resend it | Refused (challenge already used); no session issued |
| A5 | Try the passkey from a different host name (e.g. the raw IP or a second domain) | Browser refuses — RP ID mismatch |
| A6 | Remove the passkey in Security, then try to sign in with it | Refused; audit entry for removal |
| A7 | Repeated wrong attempts | Rate-limited after the configured count, not a 500 |

## B. Member phone fingerprint check-in (`/checkin/<gymId>`)

| # | Step | Expected |
|---|------|----------|
| B1 | Member registers the phone fingerprint from the check-in page | Biometric prompt; success message; credential stored for that member only |
| B2 | Check in with the fingerprint | Attendance row created with the correct **IST** time; appears on Attendance live |
| B3 | Second check-in within the duplicate window | Not double-counted |
| B4 | Member with **expired** membership tries to check in | Refused with a clear reason; no attendance row |
| B5 | Use the same phone for a member of **another gym** | Refused (credential bound to gym and member) |
| B6 | Turn "fingerprint check-in" off in Settings, try again | Refused; switching it back on restores it |
| B7 | Gym on Starter / Growth Pro (feature off-plan) | Page explains it is not available; no prompt shown |

## C. eSSL / ZKTeco terminal over ADMS push (`/adms/<push-token>/iclock/…`)

Configure the terminal's Cloud/ADMS server to `https://<staging-host>/adms/<push-token>` (the URL shown on **Attendance → Devices**), port 443, HTTPS on.

| # | Step | Expected |
|---|------|----------|
| C1 | Terminal handshake (`GET /iclock/cdata?SN=…&options=all`) | Device shows "online" / last seen updates in Attendance → Devices |
| C2 | Heartbeat (`/iclock/getrequest`) | Returns `OK` or queued `C:<id>:…` commands; last seen keeps updating |
| C3 | Enrol a member on the terminal (fingerprint and/or face), punch | `ATTLOG` arrives via `POST /iclock/cdata`; attendance row with the correct **IST** time and member |
| C4 | Punch by an **expired** member | Recorded as denied; the app queues an access-disable command; on the next poll the terminal no longer opens for that member |
| C5 | Renew that member, wait one poll cycle | Access re-enabled on the terminal; next punch is accepted |
| C6 | Command result (`/iclock/devicecmd`) | Command marked done; no repeated delivery |
| C7 | Pull the terminal's network for 10 minutes, punch several times, reconnect | Buffered punches upload with their original times; no duplicates |
| C8 | **Rotate the device key** (Attendance → Devices → rotate) | Old push URL now refused (no data accepted); after updating the terminal with the new URL it reconnects; audit entry `DEVICE_KEY_ROTATED` |
| C9 | Unknown serial number on a valid token | Refused; nothing recorded |
| C10 | LAN bridge (sites where the terminal cannot reach the internet): run the bridge with the device API key, punch | Punches arrive the same as C3; rotating the key (C8) also cuts off the old bridge key |

## D. Cross-checks after the run

- [ ] `npm run ops:monitor` against staging is `ok` (or only expected warnings).
- [ ] Audit Trail shows passkey add/remove, device key rotation and access changes with the right actor.
- [ ] No unexpected `UI_ERRORS` in `/api/health/deep`.
- [ ] Every time shown in the app matches the wall clock in India.

## Sign-off

| Area | Device / model / OS / firmware | Result (pass / fail + notes) | Tested by | Date |
|------|-------------------------------|-----------------------------|-----------|------|
| A. Passkeys — iPhone Face ID | | | | |
| A. Passkeys — Android fingerprint | | | | |
| B. Member check-in — iPhone | | | | |
| B. Member check-in — Android | | | | |
| C. eSSL / ZKTeco ADMS | | | | |
| C10. LAN bridge | | | | |
| D. Cross-checks | | | | |

Release approved by: ____________________  Date: ____________

A failed row blocks the release until it is fixed and that section is re-run on the device that failed.
