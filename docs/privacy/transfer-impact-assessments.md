# Transfer impact assessments, one per provider

Written in M17 (2026-12-16, Task 18; D-147 "Transfers", ruling M17-p). Not legal advice: no lawyer is retained, and
nothing here has been reviewed by counsel. It is the short assessment per provider that the owner's adopted position
asks for (`docs/legal/legal-answers-2026-12-15.md`, answer 4: purpose, categories of data and people, the recipient
country's laws including government access, and extra measures, checked against the ODPC's Kenyan Standard Clauses).

**Where the facts come from.** Every provider fact below is taken from `docs/privacy/subprocessors.md`, which records
each provider's own pages as read on 2026-12-15, with the links. A fact that file does not hold is marked **gap**
with who closes it. Statements about a country's law that the repository holds no source for are marked *(general
knowledge, not checked)*, and the conclusion on them is **[counsel]**. A change of provider or region updates
`subprocessors.md` first, then the section here, in the same commit.

**The Kenyan Standard Clauses.** The answers say the ODPC published them on 8 September 2026, in a
controller-to-controller and a controller-to-processor set. That fact is marked *(unverified)* in the answers, and the
clauses' text is not in this repository. So no provider's terms have been compared with them clause by clause, and
no section below says "equivalent". Each section records what a comparison would start from (does a written
processing agreement exist, and what mechanism the provider states), and the verdict is **[counsel]**, except where
there is no agreement at all (**gap**) or no personal data (not a transfer).

**Processor to processor.** For the data customers enter, Raseed is the customers' processor (D-147 "Roles"), so each
provider that receives that data is a sub-processor: a processor-to-processor transfer. The Kenyan clauses, as the
answers describe them, have no processor-to-processor set, so neither published set fits these transfers directly
**[counsel]**: which set to use, or whether the customer DPA (`docs/legal/drafts/dpa.en.md`, Annex 2 and its
authorisation) plus the provider's own terms carries them. For Raseed's own controller data (billing, support,
sign-in credentials and security data), the controller-to-processor set is the one to compare against.

**The people and data, in short.** "Customer data" below means what a customer's users enter and Raseed processes
for the customer: the users' names, emails, phones and roles, and the records they make (movements, transfers,
equipment custody, imports, free-text names such as supervisors and suppliers). "Raseed's own data" means the
account holder's and payers' billing details, support conversations, and sign-in credentials and security data
(`docs/privacy/data-inventory.md`, "Roles").

Each section uses the same headings: purpose; data and data subjects; recipient and country; the provider's
safeguard; the recipient country's law and government access; extra measures in place; residual risk; the check
against the Kenyan clauses; date checked.

---

## Railway

- **Purpose.** Hosting: the database, the API and web services, the backup and synthetic crons, and the logs.
- **Data and data subjects.** All customer data and all of Raseed's own data, live, plus the request and app logs.
  Data subjects: every customer user, the people named in customers' records, account holders and payers.
- **Recipient and country.** Railway. The services and the database volume run in Amsterdam (`ams`), but Railway's
  DPA (s9.1) states that "primary processing operations take place in the United States" (Google Cloud Platform).
  Counted as a transfer to the **United States** (D-147).
- **The provider's safeguard.** A DPA (https://railway.com/legal/dpa). The transfer mechanism it states is the SCCs
  and/or the EU-US Data Privacy Framework (DPF), as recorded in `subprocessors.md` "Cross-border transfers". New
  sub-processors are announced 10 days ahead; a breach is notified "without undue delay" (no fixed hours).
- **The recipient country's law and government access.** United States. US law lets US authorities require a US
  provider to hand over data it holds, including data stored outside the US, and US intelligence law allows
  surveillance of non-US persons' data held by US providers *(general knowledge, not checked)*. The DPF's redress
  route is for people from the states the US has designated; Kenya is not known to be one *(general knowledge, not
  checked)*. **[counsel]**.
- **Extra measures in place.**
  - Railway encrypts databases at rest and traffic inside its network with WireGuard (DPA Exhibit C).
  - TLS ends at Railway's edge, with HSTS on both origins (`apps/web/security-headers.ts`,
    `apps/api/src/common/configure-app.ts`).
  - Logs keep a fixed field list and never bodies, cookies or query strings
    (`apps/api/src/common/logging/pino-options.ts`, D-078); logs are kept 7 days (Hobby plan).
  - Row-level security separates customers (`docs/THREAT-MODEL.md` §1).
  - There is no application-level encryption of the live database: Railway can read it.
- **Residual risk.** The live data is readable by a US-based provider and reachable by US legal process. Railway's
  breach notice has no fixed hours, while Raseed promises customers 48 hours (D-147). The hops inside Railway's
  private network are plain (`docs/THREAT-MODEL.md` §7). Volume disk encryption is an owner confirmation still open
  (checklist 15, "Encryption in transit (TLS) and at rest").
- **Check against the Kenyan clauses.** A written DPA exists. For customer data this is processor to processor
  (no Kenyan set fits, above); for Raseed's own data, the comparison with the controller-to-processor set is
  **[counsel]**.
- **Date checked.** Provider facts 2026-12-15 (`subprocessors.md`); this assessment 2026-12-16.

## Cloudflare R2

- **Purpose.** Offsite backups: full database dumps every 6 hours (D-082, D-140).
- **Data and data subjects.** All customer data and all of Raseed's own data, as encrypted dumps. Same subjects as
  Railway.
- **Recipient and country.** Cloudflare, bucket `raseed-backups`, created with the EU jurisdiction.
- **The provider's safeguard.** Cloudflare's Customer DPA, version 6.4, effective 3 April 2026
  (https://www.cloudflare.com/cloudflare-customer-dpa/). The Self-Serve Subscription Agreement s6.1 incorporates it
  by reference (https://www.cloudflare.com/terms/; that page says an updated agreement takes effect 15 January 2027).
  Transfer mechanism: the EU SCCs, with the UK Addendum for the UK and the SCCs for Switzerland; Cloudflare also
  states it complies with the Data Privacy Framework, and the SCCs apply if that lapses. Sub-processor list:
  https://www.cloudflare.com/gdpr/subprocessors/ (last updated 1 October 2025; R2 has no row). R2: a new bucket's data
  location is "Automatic" by default, a jurisdiction (`eu`) restriction "guarantee[s] objects ... are stored within a
  specific jurisdiction" and cannot be changed after creation; all objects and their metadata are encrypted at rest
  (https://developers.cloudflare.com/r2/reference/data-location/ ; https://developers.cloudflare.com/r2/reference/data-security/).
  *(read 2026-12-16 via automated fetch, which returns an extraction, not a verbatim copy; re-check against the live page before relying)*. Not confirmed: a DPA date for the Self-Serve agreement; where DNS, CDN and Tunnel traffic is processed
  (a global network). **[owner]**: confirm the account's own terms are the Self-Serve ones.
- **The recipient country's law and government access.** The bucket is in the EU jurisdiction, under EU law. Cloudflare
  is a US company, so US legal process could reach data it holds *(general knowledge, not checked)*. **[counsel]**.
- **Extra measures in place.** Each dump is encrypted with `age` before it leaves Railway, so R2 holds ciphertext only;
  only the public key is on Railway, and the private key is generated and kept by the owner (D-082). Objects age out
  on the bucket's lifecycle rules: 35 days for the 6-hourly objects (`daily/`), 400 days for the monthly ones
  (`docs/runbooks/monitoring.md`, "Bucket lifecycle rules").
- **Residual risk.** Low for content: anyone compelling Cloudflare gets ciphertext without the key. What remains is
  the metadata (object names carry the backup time) and the provider's terms (recorded above, to be re-checked).
- **Check against the Kenyan clauses.** **[counsel]**, comparing the DPA and SCCs recorded above.
- **Date checked.** Repository facts 2026-12-16; Cloudflare's terms read 2026-12-16 (O5).

## Sentry

- **Purpose.** Error reports from the API and the web app (D-079).
- **Data and data subjects.** A user id, a company id, the route and method, and a scrubbed message and stack. No IP,
  cookie, body or query string; of the request headers the API keeps only the request id
  (`apps/api/src/common/errors/sentry-scrub.ts` `KEPT_HEADERS`). Data subjects: customer users, identified by id only.
- **Recipient and country.** Sentry, EU region: data at rest in Frankfurt, Germany, backups included. The API refuses
  to boot with a DSN outside `.ingest.de.sentry.io` (`apps/api/src/config/env.ts` `SENTRY_EU_HOST`), and the web CSP
  allows only that host (`apps/web/security-headers.ts`).
- **The provider's safeguard.** Sentry's DPA (https://sentry.io/legal/dpa/; the page shows no version or date).
  **It is not automatic:** "This DPA is effective as of the date electronically agreed and accepted by you." So it
  binds only once accepted in the account (**[owner]**: accept it in the account's Legal & Compliance settings and
  record the date; until then there is no confirmed DPA). Transfer mechanism (s6.2, Schedule 3): Sentry complies with
  the Data Privacy Framework; the SCCs apply if it is invalidated or does not otherwise apply; the UK Addendum and
  the Swiss modifications are provided. Sub-processors: https://sentry.io/legal/subprocessors/ (no date; AWS,
  Cloudflare and GCP, EU and US). Default retention, Developer plan: errors 30 days, logs 30, spans 30, session
  replays 30 (Team: errors 90, replays 90), set at ingest on the then-current plan
  (https://docs.sentry.io/security-legal-pii/security/data-retention-periods/). EU data storage covers error events,
  transactions, spans, profiles, logs, metrics, release health, replays, releases, source maps and their backups, and
  "determines your data storage location only". **It does not cover** account and organization data (user accounts,
  access tokens, org settings, audit logs, DSN keys, usage data), which is stored in the US; organization-identifying
  metadata that is replicated out; data shared in a support ticket or chat, stored in the US; and uptime check data
  (https://docs.sentry.io/organization/data-storage-location/). *(read 2026-12-16 via automated fetch, which returns an extraction, not a verbatim copy; re-check against the live page before relying)*.
- **The recipient country's law and government access.** Stored in Germany under EU law; Sentry is a US company, so
  US legal process could reach what it holds *(general knowledge, not checked)*. **[counsel]**.
- **Extra measures in place.** Scrubbing of emails, credentials and tokens from messages (`sentry-scrub.ts`); ids in
  place of names; events kept 30 days on the Developer plan (confirmed by the owner, `subprocessors.md` "Open for the
  owner").
- **Residual risk.** Low: an event names a user and a company by id, and a message could still carry text the
  scrubber does not recognise as personal.
- **Check against the Kenyan clauses.** **[counsel]**, once the DPA is accepted and its Schedule 3 is compared.
- **Date checked.** Provider facts 2026-12-15 (`subprocessors.md`); Sentry's DPA and storage pages read 2026-12-16 (O5);
  acceptance of the DPA on this account not confirmed.

## Resend

- **Purpose.** Service emails: verification, password reset, sign-in lock, billing notices and receipts, the terms
  notice.
- **Data and data subjects.** The recipient's email address and the content of each email (a name, the company name,
  links, amounts). Data subjects: customer users who receive Raseed's emails, mostly managers.
- **Recipient and country.** Resend. Mail is sent from `eu-west-1`, but "stored data is held in the United States", and
  its DPA states primary processing is in the US: a transfer to the **United States**.
- **The provider's safeguard.** A DPA with the SCCs and the DPF (https://resend.com/legal/dpa). Content, metadata,
  events and logs kept 30 days, backups 7 days; customer data deleted within 90 days of termination; encrypted at
  rest, TLS 1.3 in transit.
- **The recipient country's law and government access.** United States, as for Railway *(general knowledge, not
  checked)*. **[counsel]**.
- **Extra measures in place.** Minimisation: the emails carry what the reader needs and no stock data; a failed send
  logs the error class only, never the address (D-137, M16-i).
- **Residual risk.** Medium-low: addresses and short messages held in the US for 30 days, reachable by US legal
  process.
- **Check against the Kenyan clauses.** A DPA with SCCs exists. For customer users' addresses this is processor to
  processor (no Kenyan set fits); for Raseed's own data, the comparison with the controller-to-processor set is
  **[counsel]**.
- **Date checked.** Provider facts 2026-12-15 (`subprocessors.md`); this assessment 2026-12-16.

## Paystack (removed)

> Paystack was removed on 2026-12-23 (D-205). It only ever ran in test mode, so no customer's data was sent to it. Kept as the record of the
> assessment; nothing below is still to do.

- **Purpose.** Taking payments for Raseed's subscriptions. Raseed is the controller here (billing is Raseed's own
  data).
- **Data and data subjects.** The payer's email and, for M-Pesa, the phone number; amounts and references. The phone is
  not stored in Raseed's database (`apps/api/src/billing/providers/paystack.provider.ts` `initiate`). Data subjects:
  the person who pays for a customer.
- **Recipient and country.** Paystack: "a private AWS cloud with servers located in Ireland".
- **The provider's safeguard.** PCI-DSS Level 1, ISO 27001 and ISO 27701. Transfers between Paystack's own entities
  rely on its Binding Corporate Rules, inferred from search snippets of the BCR document, which was not read in full.
  Retention: **[owner]**.
  **Paystack facts for 2026-12-16 are not confirmed.** Every paystack.com page and the BCR PDF refused the automated
  fetch (HTTP 403), so none of the following was read from a Paystack page; it comes from search-result snippets only:
  the Kenya merchant privacy policy (https://paystack.com/ke/merchant-privacy-ke ; https://paystack.com/ke/terms)
  says closing an account ends merchant access but "transactional history and KYC details are stored in line with
  applicable laws", with no retention period in years; Paystack is described as "a Stripe company"; storage "on AWS
  servers in Ireland" (BCR PDF, https://assets.paystack.com/assets/img/content/Website-Copy-of-Paystacks-BCRs.pdf);
  other transfer mechanisms (SCCs, adequacy), a published DPA, the governing law and the policy dates were not found.
  **[owner]**: read these pages in a browser, record the date, the retention figures and the transfer mechanism, and
  if Paystack states no retention period, ask Paystack support in writing and record the answer (ruling M17-p).
- **The recipient country's law and government access.** Ireland, under EU law, for storage; onward access between
  Paystack entities under its BCRs *(not read in full)*. **[counsel]**.
- **Extra measures in place.** Card details never touch Raseed (Paystack's hosted checkout; checklist 13); Raseed sends
  only what the charge needs; the webhook is signature-checked (`docs/THREAT-MODEL.md` §3).
- **Residual risk.** Low for Raseed's part; the retention period is unknown until the owner reads Paystack's pages or
  Paystack answers.
- **Check against the Kenyan clauses.** Controller to processor. Paystack's merchant terms and BCRs have not been
  compared with the Kenyan set: **[counsel]**, after the BCR document is read in full.
- **Date checked.** Provider facts 2026-12-15 (`subprocessors.md`); this assessment 2026-12-16.

## Better Stack

- **Purpose.** Uptime monitors, heartbeats from the crons, and the status page; since M20 (D-188), Logs: a copy of
  every API log line, so logs are retained and searchable (checklist 16).
- **Data and data subjects.** Uptime: no customer personal data. The synthetic check signs in as a user on a
  plus-address of the owner's own mailbox, so the only personal data is the owner's. **Logs (M20), once the owner sets
  the two variables on `api`:** customers' users and companies, by id: every request line carries the request id,
  method, path without query string, route, status, duration, raw user-agent, `companyId` and `userId`, and the app
  lines carry ids, counts, Paystack references and error classes. Pseudonymous, but personal data. No body, header,
  cookie, query string, email, phone, name or IP address (the logger's whitelist; the call sites checked in M20).
- **Recipient and country.** Better Stack: "in the United States of America and other locations" (DPA s7.1). The
  Logs source `raseed-api` is in the **United States** (`us_west`, created 2026-12-18): the owner wanted `europe`, but
  Better Stack's account offers only the US region, and the owner chose it (D-188 update). The region cannot change.
  So the logs go to the US, under the DPA's DPF-with-SCCs-fallback transfer terms (below). The Sentry EU-only rule
  (D-079) is not a precedent that binds Better Stack.
- **The provider's safeguard.** A DPA, "Last updated: Feb 25, 2025", no version number (https://betterstack.com/dpa).
  It is "entered into by the Better Stack customer identified on the applicable Better Stack ordering document" and
  stays in effect while Better Stack processes personal data for the customer; whether it applies automatically to a
  free account is not stated (**[owner]**). Transfers (s7.2): "the parties rely on Better Stack's certification under
  the EU-U.S. Data Privacy Framework"; if that is not used, is invalidated or stops being an appropriate safeguard, the
  SCCs apply. Authorized sub-processors, Schedule A, "Last updated: Feb 14, 2025" (https://betterstack.com/dpa/schedules):
  Amazon Web Services (US), Google Ireland (Europe), Cloudflare (Global), Hetzner Online GmbH (Europe), FrontApp (US),
  Chartmogul (Global), Linear Orbit (US), Slack Technologies (US), OpenAI (US). A separate sub-processor page is
  referred to but not found (/legal/subprocessors is 404). Retention: free plan logs "3 GB logs retained for 3 days",
  traces and web events 3 days, paid bundles 30 days of logs (https://betterstack.com/pricing ;
  https://betterstack.com/uptime/pricing). **Retention of monitors, heartbeats, response times and the status page is
  not public**: the pricing pages state no duration (**[owner]**: ask support in writing if it matters, ruling
  M17-p). *(read 2026-12-16 via automated fetch, which returns an extraction, not a verbatim copy; re-check against the live page before relying)*.
- **The recipient country's law and government access.** United States and other places, as for Railway *(general
  knowledge, not checked)*.
- **Extra measures in place.** Uptime: nothing a customer enters reaches it: the monitors call the web app,
  `/api/health/ready` and the webhook route, and the crons' heartbeats are plain pings (`docs/runbooks/monitoring.md`).
  Logs: the line shape is a whitelist (`apps/api/src/common/logging/pino-options.ts`), so no body, header, query string
  or contact detail is logged; HTTPS with a source token; only the `api` service ships; the retention is the plan's
  (3 days free, 30 days on a paid bundle).
- **Residual risk.** Uptime: negligible for customers. Logs: low. Ids and user-agents, kept for the plan's retention,
  in the US region (the only one the account offers); the content of a customer's records never leaves.
- **Check against the Kenyan clauses.** Uptime: not a transfer of customer data. For the owner's own address, a DPA
  with SCCs exists; whether that needs any further check is **[counsel]**. Logs: a transfer of pseudonymous customer
  data under the DPA (DPF, SCCs as the fallback); the owner accepted the DPA in the account on 2026-12-18, and whether the
  DPA meets s48 is **[counsel]**, as for the other providers.
- **Date checked.** Provider facts 2026-12-15 (`subprocessors.md`); the DPA, schedule and pricing pages re-read 2026-12-16 (O5).

## ImprovMX

- **Purpose.** Receiving mail to `info@raseedstock.com` and `security@raseedstock.com` and forwarding it to the owner's
  mailbox.
- **Data and data subjects.** Whatever people email: privacy requests, support questions, security reports. Data
  subjects: anyone who writes, and anyone named in what they write.
- **Recipient and country.** ImprovMX: inbound mail is "received and stored transiently in France, in AWS's Paris
  region" and deleted after delivery; outbound through Scaleway (France) and US providers.
- **The provider's safeguard.** The SCCs. It states it never logs email content; delivery logs go after 7 days,
  setup-change logs after 365 days, encrypted backups after 1 week, and a cancelled account's data after 2 years.
- **The recipient country's law and government access.** France, under EU law, while in transit; US providers on the
  outbound path *(general knowledge, not checked)*. **[counsel]**.
- **Extra measures in place.** None of Raseed's own beyond the provider's: the mail is forwarded as received.
- **Residual risk.** Low at ImprovMX itself (transient); the risk sits at the destination mailbox (Gmail, below).
- **Check against the Kenyan clauses.** **[counsel]**: the SCCs are the starting point.
- **Date checked.** Provider facts 2026-12-15 (`subprocessors.md`); this assessment 2026-12-16.

## Gmail (the owner's consumer account)

- **Purpose.** The mailbox ImprovMX forwards `info@` and `security@` to.
- **Data and data subjects.** As ImprovMX: privacy requests, support, security reports, possibly breach reports.
- **Recipient and country.** Google. Google states no storage location for a consumer account.
- **The provider's safeguard.** None found: no data processing terms for a consumer account. Section 42 of the Data
  Protection Act requires a written contract with every processor (answer 5).
- **The recipient country's law and government access.** Unknown location; Google is a US company *(general
  knowledge, not checked)*.
- **Extra measures in place.** None.
- **Residual risk.** High: personal data, possibly breach reports, held with no processor contract in an unknown
  place.
- **Check against the Kenyan clauses.** **Gap:** there is no agreement to compare.
- **Conclusion.** Move `info@` and `security@` to a business mailbox with a DPA (Google Workspace or another business
  mail service with one). Owner action, not done yet (D-147; `subprocessors.md` "Open for the owner").
- **Date checked.** 2026-12-15 (`subprocessors.md`); this assessment 2026-12-16.

## WhatsApp (Meta), the support line

- **Purpose.** Support conversations, and incident messages to customers' owners (`docs/runbooks/incident.md` §2).
- **Data and data subjects.** Whatever is said in a chat: names, phone numbers, questions. Data subjects: customers'
  staff who write in.
- **Recipient and country.** WhatsApp LLC for Kenya (inferred from the policy's "elsewhere" clause), on Meta's global
  infrastructure "including in the United States".
- **The provider's safeguard.** End-to-end encryption of messages. No processor terms for a personal account; chat
  backups are not end-to-end encrypted unless the user turns that on.
- **The recipient country's law and government access.** United States *(general knowledge, not checked)*; message
  content is end-to-end encrypted, metadata is not.
- **Extra measures in place.** The rule in `subprocessors.md`: never send a data export over WhatsApp.
- **Residual risk.** Medium while customer data enters chats: no processor contract.
- **Check against the Kenyan clauses.** **Gap:** there is no agreement to compare.
- **Conclusion.** Keep customer data out of the personal WhatsApp (no exports, no customer records), or move support to
  the WhatsApp Business Platform. Owner action, not done yet (D-147).
- **Date checked.** 2026-12-15 (`subprocessors.md`); this assessment 2026-12-16.

## Have I Been Pwned, Hostinger

- **Have I Been Pwned** receives the first 5 characters of a new password's SHA-1 hash (k-anonymity, D-089): not
  personal data, so no transfer of personal data.
- **Hostinger** holds DNS records only: no transfer of personal data.

## GitHub

- **Purpose.** The code repository and CI. The repository was **public** from its creation on 2026-11-19 until
  2026-12-17, when the owner made it private (D-163; `docs/incidents/2026-12-17-public-repository.md`).
- **Data and data subjects.** CI runs on synthetic data only; since M18 the pilot tests use a synthetic fixture
  (D-163). But the git history holds personal data: the pilot workbook (`docs/source/_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx`)
  had the pilot customer's real first names in its Supervisor column, and D-135 pseudonymised them in HEAD only.
  Since M18 `docs/source/` is no longer tracked (the originals are kept locally, git-ignored, in
  `out/pilot-original/`), and the history is rewritten to remove it after the M18 branch merges (owner ruling
  2026-12-17). Until then the real names are still in earlier commits on GitHub. Data subjects: the pilot customer's
  supervisors.
- **Recipient and country.** GitHub, a US company; the repository's storage location is not recorded. Counted as a
  transfer to the **United States** *(general knowledge, not checked)*.
- **The provider's safeguard.** **Gap:** which GitHub terms cover this account (a data protection agreement, the
  mechanism it states) were not among the pages read on 2026-12-16 (**[owner]**: record GitHub's data protection
  terms and the date).
- **The recipient country's law and government access.** United States, as for Railway *(general knowledge, not
  checked)*. **[counsel]**.
- **Extra measures in place.** The repository was private for part of 2026-12-17 and is public again by the owner's
  choice while CI needs it (D-163); the owner makes it private again when the work is done;
  `docs/source/` is no longer tracked (D-163), and the history was rewritten on 2026-12-17 to remove it from every
  commit. Old pull-request refs on GitHub still hold the old commits until GitHub Support purges them (an owner
  request), and a clone made while the repository was public cannot be recalled.
- **Residual risk.** Low in volume (first names in one column), but it was customer personal data at a US provider
  with no recorded agreement until the history rewrite of 2026-12-17, and old pull-request refs still hold it until
  GitHub's purge. It was readable by anyone while the repository was public (the incident note judges it not
  notifiable).
- **Check against the Kenyan clauses.** **Gap** until the terms are recorded; then **[counsel]**.
- **Conclusion: remove (owner ruling 2026-12-17, D-163; replaces O4's "record, not rewritten" of 2026-12-16, which
  assumed the repository had always been private).** `docs/source/` is untracked and the history is rewritten after
  the M18 merge. Until then the exposure (the pilot customer's supervisors' first names, in earlier commits) is
  recorded here, in `subprocessors.md` and in `data-inventory.md`. **[owner]**: record GitHub's data protection terms
  with the date. **[counsel]**: whether the pilot customer must be told (the owner's breach assessment: not
  notifiable).
- **Date checked.** Repository facts 2026-12-17 (D-163; visibility checked with `gh api`: private, then public again the same day by the owner's choice).

---

## What is owed

- **[owner]:** Cloudflare's and Sentry's terms and Better Stack's DPA are recorded (read 2026-12-16, O5) and are to
  be re-checked against the live pages. Still owed: accept Sentry's DPA in the account and record the date; read
  Paystack's pages in a browser and record the date, retention and transfer mechanism (they refused automated
  fetches); ask Better Stack for its monitor and heartbeat retention if it matters; for Better Stack Logs (M20, D-188), the
  source is in the US region with 3 days' retention (2026-12-18) and its variables are set; **accept the DPA and confirm it covers the account
  BEFORE the M14 to M20 release, when shipping starts**; record GitHub's data protection
  terms (D-163); move the inbound mailbox; keep customer data out of the personal WhatsApp.
- **[counsel]:** the processor-to-processor point; each verdict marked **[counsel]** above; whether s48's "proof to the
  Data Commissioner" means lodging proof before a transfer; the government-access statements marked *(general
  knowledge, not checked)*.
- Linked from: checklist 15 "Cross-border transfer basis", `docs/legal/drafts/dpa.en.md` Annex 2,
  `docs/legal/drafts/privacy.en.md` §6, and `docs/privacy/subprocessors.md`.
