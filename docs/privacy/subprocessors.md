# Subprocessors

Written in M16 (2026-12-15, Task 8; checklist 15 lines 15, 29 and 30). Every outside service that holds or receives
data Raseed processes, what it gets, and where, as far as the repository documents it. A location the repository
does not document is marked **[owner]**: the owner looks it up from the provider's own documentation and records it
here with the date checked. Provider facts below were read from the providers' own pages on 2026-12-15; a fact the
provider does not state stays **[owner]**, with what was checked. Nothing below is a statement of a provider's legal terms.

The tenant-facing list in the DPA draft (`docs/legal/drafts/dpa.en.md`, Annex 2) is generated from this file. A new
service, or a change of region, updates this file in the same commit.

| Subprocessor | What it holds or receives | Location, as documented | Source |
|---|---|---|---|
| **Railway** (Postgres, `api`, `web`, the `backup` and `synthetic` crons; logs) | Everything: the live database, the request and app logs | The services and the database's volume run in Amsterdam (`ams`). Railway's DPA (s9.1) separately states that "primary processing operations take place in the United States" (infrastructure on Google Cloud Platform; local storage options are for paid plans only); both statements are recorded and neither replaces the other. Databases are encrypted at rest and data in transit is encrypted with WireGuard (DPA Exhibit C). Logs are kept 7 days: the account is on the Hobby plan (volume backups need Pro and this project is not on it, `docs/OPERATIONS.md`), and Pro keeps 30 days. New Railway sub-processors are announced 10 days ahead on trust.railway.com; a breach is notified to the customer "without undue delay" (no fixed hours) | `docs/DEPLOY-RAILWAY.md` (opening, section 1); `docs/AGENT-HANDOVER.md` §1. Source: https://railway.com/legal/dpa ; https://docs.railway.com/reference/logging (checked 2026-12-15) |
| **Cloudflare R2** (bucket `raseed-backups`) | Full database dumps, encrypted with `age` before upload; R2 sees only ciphertext | EU jurisdiction bucket | D-082; `docs/AGENT-HANDOVER.md` §1 "Offsite backups"; `docs/runbooks/monitoring.md` "Bucket lifecycle rules" |
| **Sentry** (org `raseed-5y`, projects `raseed-api` and `raseed-web`) | Error events: user id, company id, route, method, scrubbed message and stack. No IP, cookie, body or query string. API events drop the `user-agent` header (Ruling M16-i; `KEPT_HEADERS` in `apps/api/src/common/errors/sentry-scrub.ts`) | EU: the DSN host must end in `.ingest.de.sentry.io`, refused at boot otherwise, and the web CSP allows only that host. Sentry states the EU region stores data at rest in Frankfurt, Germany, backups included ("Your selection determines your data storage location only"). Events are kept 30 days on the Developer plan (Team and Business 90); that Raseed is on the Developer plan is **[owner]** to confirm | D-079; `apps/api/src/config/env.ts` (`SENTRY_EU_HOST`); `apps/web/security-headers.ts`; `apps/api/src/common/errors/sentry-scrub.ts`. Source: https://docs.sentry.io/organization/data-storage-location/ ; https://docs.sentry.io/security-legal-pii/security/data-retention-periods/ (checked 2026-12-15) |
| **Resend** | Recipient email address and the content of Raseed's emails (verification, password reset, lockout, billing notices) | Sending domain `raseedstock.com` uses region `eu-west-1`, but that region "controls where email is sent from, not where it is stored": Resend states "Stored data is held in the United States", and its DPA states primary processing is in the US, with transfers under the SCCs and the DPF. Email content, metadata, events and logs are kept 30 days, backups 7 days, and customer data is deleted within 90 days of termination. Encrypted at rest; TLS 1.3 in transit | `docs/DEPLOY-RAILWAY.md` section 3; `docs/AGENT-HANDOVER.md` §1 "Email". Source: https://resend.com/security ; https://resend.com/legal/dpa ; https://resend.com/docs/knowledge-base/account-quotas-and-limits (checked 2026-12-15) |
| **Paystack** (TEST mode today) | The payer's email and, for M-Pesa, the phone number; amounts and references. The phone is not stored in Raseed's database | "A private AWS cloud with servers located in Ireland"; PCI-DSS Level 1 v4.0, ISO 27001:2022 and ISO 27701:2019. Per Paystack's published Binding Corporate Rules, transfers between Paystack entities rely on them (inferred from search snippets of the BCR document, not read in full). Retention period: not found in Paystack's pages, **[owner]** | `apps/api/src/billing/providers/paystack.provider.ts` (`initiate`); `docs/AGENT-HANDOVER.md` §1. Source: https://support.paystack.com/en/articles/2132162 ; https://paystack.com/merchant-privacy-ke (checked 2026-12-15) |
| **Better Stack** (uptime monitors, heartbeats, the status page) | No tenant personal data. The synthetic check signs in as a user on a plus-address of the owner's own mailbox | Better Stack's DPA (s7.1) says data may be processed "in the United States of America and other locations"; transfers rely on the DPF with the SCCs as fallback; its sub-processors include AWS (US), Google Ireland, Cloudflare (global) and Hetzner (Europe). No single hosting region and no retention period for this plan are stated, **[owner]** to ask if it matters. A breach is notified "without undue delay" | `docs/runbooks/monitoring.md`; `docs/AGENT-HANDOVER.md` §1 "Observability". Source: https://betterstack.com/dpa ; https://betterstack.com/dpa/schedules (checked 2026-12-15) |
| **ImprovMX** (inbound mail) and **Google Gmail** (the owner's mailbox) | Anything people email to `info@raseedstock.com` or `security@raseedstock.com`, including privacy requests and security reports | ImprovMX: inbound mail is "received and stored transiently in France, in AWS's Paris region" and deleted after delivery; outbound infrastructure is Scaleway (France) plus US providers, under SCCs. It "never ever log[s] the content of the emails we forward"; delivery logs are deleted after 7 days, setup-change logs after 365 days; encrypted backups 1 week; a cancelled account's data is kept 2 years. Gmail (a consumer account): Google does not state a storage location and no Google data processing terms for a consumer account were found, **[owner]** and **[counsel]** (a Google Workspace account has a DPA). Owner's position (D-147, answer 5, legal research and not a lawyer's opinion): consumer Gmail has no written processor contract (Data Protection Act s42 requires one) and `security@` may receive breach reports, which makes it a high-risk channel. Owner action: move `info@` and `security@` to a business mailbox with a DPA (Google Workspace or any business mail service with one); not done yet | `docs/AGENT-HANDOVER.md` §1 "Email"; `docs/runbooks/privacy-requests.md` "Intake". Source: https://improvmx.com/guides/what-do-we-log/ ; https://improvmx.com/gdpr-compliance/ (checked 2026-12-15) |
| **WhatsApp** (Meta), support line +254 795 029 950 | Support conversations; incident messages to tenants' owners | Messages are end-to-end encrypted; the provider for Kenya is WhatsApp LLC (inferred from the policy's "elsewhere" clause) and uses Meta's global infrastructure "including in the United States". Chat backups are not end-to-end encrypted unless the user turns that on. Owner's position (D-147, answer 5): the personal WhatsApp has no processor contract, so keep it free of customer data, or move to the WhatsApp Business Platform. Never send data exports over WhatsApp. Owner action; not done yet | `docs/runbooks/incident.md` §2. Source: https://www.whatsapp.com/legal/privacy-policy (checked 2026-12-15) |
| **Have I Been Pwned** (range API) | The first 5 characters of a new password's SHA-1 hash; the password never leaves Raseed (k-anonymity) | Not personal data; location not needed | D-089 |
| **Hostinger** (DNS only) | DNS records; no customer data | Not applicable | `docs/AGENT-HANDOVER.md` §1 "Email" |
| **GitHub** (code and CI) | Code; CI runs on synthetic data only. The git history still holds the pilot customer's real Supervisor first names (D-135 pseudonymised HEAD only) | A US company; the repository's storage location is not recorded, **[owner]**. Its data protection terms for this account are not recorded, **[owner]** (or rewrite the history) | `docs/AGENT-HANDOVER.md` §1; D-135; `transfer-impact-assessments.md` |

There is no analytics provider: the app loads no third-party script (`script-src 'self'` in
`apps/web/security-headers.ts`), see `storage-and-cookies.md`.

## Cross-border transfers (facts for counsel)

- All processing is outside Kenya. Railway's services run in Amsterdam but its DPA says primary processing is in the
  United States; R2 is an EU-jurisdiction bucket; Sentry stores in Frankfurt; Resend stores in the United States (its
  `eu-west-1` region only sets where mail is sent from); Paystack stores in Ireland; Better Stack processes in the US
  and other locations; ImprovMX handles mail in France; WhatsApp uses Meta's infrastructure including the US (the
  table above, with sources).
- The providers state the following transfer mechanisms: Railway, Resend and Better Stack rely on the SCCs and/or the
  EU-US Data Privacy Framework (DPF); ImprovMX on the SCCs; Paystack on Binding Corporate Rules between its own
  entities (inferred). Whether these satisfy Kenya's Data Protection Act is **[counsel]**.
- Gmail's location is not stated by Google (**[owner]**, **[counsel]**).
- Several of these providers are companies based outside the EU; whether that raises an onward-transfer question, and
  which transfer basis the Privacy Policy states, is **[counsel]**.
- Safeguards in place: backups are `age`-encrypted before upload (D-082); TLS ends at Railway's edge (`docs/DEPLOY-RAILWAY.md`, "How the pieces fit")
  and HSTS is sent on both origins (`apps/web/security-headers.ts`, `apps/api/src/common/configure-app.ts`); the private hops inside Railway's network are plain (`docs/THREAT-MODEL.md` §7, residual
  risk); logs and error reports are scrubbed (D-079, `apps/api/src/common/logging/pino-options.ts`).

## Open for the owner

- Plans confirmed by the owner (2026-12-15): Sentry Developer (free, 30 days); Railway Hobby (7 days of logs).
- Ask, if it matters: Better Stack's and Paystack's retention periods (not stated in their public pages).
- **Owner action (D-147, answer 5):** move `info@` and `security@` to a business mailbox with a DPA (Google Workspace
  or any business mail service with one), because s42 requires a written contract with every processor and consumer
  Gmail has none. Until then Gmail's location and terms stay unknown.
- **Owner action (D-147, answer 5):** keep customer data out of the personal WhatsApp, or move support to the WhatsApp
  Business Platform. Never send a data export over WhatsApp.
- **Owner action (D-147):** incorporate, then register with the ODPC voluntarily.
- **Written (M17, D-147):** a transfer impact assessment per provider, `transfer-impact-assessments.md`, Railway
  counted as a United States transfer. Each provider's comparison with the ODPC's Kenyan Standard Clauses is
  **[counsel]**. Still to record here: Cloudflare's and Sentry's data processing terms and transfer mechanisms, with
  the date (**[owner]**).
- Check each provider's data processing terms and keep a copy with the date (**[counsel]** says which are needed).
