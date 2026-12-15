# Subprocessors

Written in M16 (2026-12-15, Task 8; checklist 15 lines 15, 29 and 30). Every outside service that holds or receives
data Raseed processes, what it gets, and where, as far as the repository documents it. A location the repository
does not document is marked **[owner]**: the owner looks it up from the provider's own documentation and records it
here with the date checked. Nothing below is a statement of a provider's legal terms.

The tenant-facing list in the DPA draft (`docs/legal/drafts/dpa.en.md`, Annex 2) is generated from this file. A new
service, or a change of region, updates this file in the same commit.

| Subprocessor | What it holds or receives | Location, as documented | Source |
|---|---|---|---|
| **Railway** (Postgres, `api`, `web`, the `backup` and `synthetic` crons; logs) | Everything: the live database, the request and app logs | Amsterdam (`ams`) for every service and the database's volume. Disk encryption at rest: **[owner]**, not documented in the repository | `docs/DEPLOY-RAILWAY.md` (opening, section 1); `docs/AGENT-HANDOVER.md` §1 |
| **Cloudflare R2** (bucket `raseed-backups`) | Full database dumps, encrypted with `age` before upload; R2 sees only ciphertext | EU jurisdiction bucket | D-082; `docs/AGENT-HANDOVER.md` §1 "Offsite backups"; `docs/runbooks/monitoring.md` "Bucket lifecycle rules" |
| **Sentry** (org `raseed-5y`, projects `raseed-api` and `raseed-web`) | Error events: user id, company id, route, method, scrubbed message and stack. No IP, cookie, body or query string. API events also keep the `user-agent` header until M16 Task 7 removes it (Ruling M16-i, **(M16)**) | EU: the DSN host must end in `.ingest.de.sentry.io`, refused at boot otherwise, and the web CSP allows only that host | D-079; `apps/api/src/config/env.ts` (`SENTRY_EU_HOST`); `apps/web/security-headers.ts`; `apps/api/src/common/errors/sentry-scrub.ts` |
| **Resend** | Recipient email address and the content of Raseed's emails (verification, password reset, lockout, billing notices) | Sending domain `raseedstock.com` in region `eu-west-1` | `docs/DEPLOY-RAILWAY.md` section 3; `docs/AGENT-HANDOVER.md` §1 "Email" |
| **Paystack** (TEST mode today) | The payer's email and, for M-Pesa, the phone number; amounts and references. The phone is not stored in Raseed's database | **[owner]** | `apps/api/src/billing/providers/paystack.provider.ts` (`initiate`); `docs/AGENT-HANDOVER.md` §1 |
| **Better Stack** (uptime monitors, heartbeats, the status page) | No tenant personal data. The synthetic check signs in as a user on a plus-address of the owner's own mailbox | **[owner]** | `docs/runbooks/monitoring.md`; `docs/AGENT-HANDOVER.md` §1 "Observability" |
| **ImprovMX** (inbound mail) and **Google Gmail** (the owner's mailbox) | Anything people email to `info@raseedstock.com` or `security@raseedstock.com`, including privacy requests and security reports | **[owner]** | `docs/AGENT-HANDOVER.md` §1 "Email"; `docs/runbooks/privacy-requests.md` "Intake" |
| **WhatsApp** (Meta), support line +254 795 029 950 | Support conversations; incident messages to tenants' owners | **[owner]** | `docs/runbooks/incident.md` §2 |
| **Have I Been Pwned** (range API) | The first 5 characters of a new password's SHA-1 hash; the password never leaves Raseed (k-anonymity) | Not personal data; location not needed | D-089 |
| **Hostinger** (DNS only) | DNS records; no customer data | Not applicable | `docs/AGENT-HANDOVER.md` §1 "Email" |
| **GitHub** (code and CI) | Code; CI runs on synthetic data only | Not applicable | `docs/AGENT-HANDOVER.md` §1 |

There is no analytics provider: the app loads no third-party script (`script-src 'self'` in
`apps/web/security-headers.ts`), see `storage-and-cookies.md`.

## Cross-border transfers (facts for counsel)

- All primary processing is outside Kenya: Railway in Amsterdam, R2 in the EU jurisdiction, Sentry in the EU, Resend
  in `eu-west-1` (the table above).
- The locations of Paystack, Better Stack, ImprovMX, Gmail and WhatsApp are not documented (**[owner]**).
- Several of these providers are companies based outside the EU; whether that raises an onward-transfer question, and
  which transfer basis the Privacy Policy states, is **[counsel]**.
- Safeguards in place: backups are `age`-encrypted before upload (D-082); TLS ends at Railway's edge (`docs/DEPLOY-RAILWAY.md`, "How the pieces fit")
  and HSTS is sent on both origins (`apps/web/security-headers.ts`, `apps/api/src/common/configure-app.ts`); the private hops inside Railway's network are plain (`docs/THREAT-MODEL.md` §7, residual
  risk); logs and error reports are scrubbed (D-079, `apps/api/src/common/logging/pino-options.ts`).

## Open for the owner

- Look up and record: Railway's disk encryption at rest, Paystack's, Better Stack's and ImprovMX's processing
  locations, and how long Railway (logs) and Sentry (events) keep data on the current plans.
- Check each provider's data processing terms and keep a copy with the date (**[counsel]** says which are needed).
