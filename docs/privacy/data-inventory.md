# Personal-data inventory

Written in M16 (2026-12-15, Task 8; checklist 15 lines 6, 20, 21, 22 and 52). It lists every place Raseed holds
personal data, who decides about it (the role), why it is kept, how long, and why each field beyond plain identity is
needed. Not legal advice: the role split and the retention periods are the owner's working position, adopted on
2026-12-15 from legal research that is not a lawyer's opinion (D-147, `docs/legal/legal-answers-2026-12-15.md`). What is
still marked **[counsel]** goes to the owner's lawyer before it is published in a Privacy Policy
(`docs/legal/drafts/privacy.en.md`).

Keep it current: a migration that adds a column holding personal data, a new log field, a new subprocessor or a new
browser storage key updates this file (or `subprocessors.md`, `storage-and-cookies.md`) in the same commit.

Sources are given as file paths (`apps/api/...`) or decision numbers (`D-NNN` in `docs/DECISIONS.md`). "M16 O1", "M16
O4" and "Ruling M16-x" are the owner answers and controller rulings in the header of
`docs/superpowers/plans/2026-12-15-m16-checklists-15-18.md` (earlier milestones have their own O-numbers; those are cited
by D-number).

## Roles

Under the Kenya Data Protection Act 2019, a **controller** decides why and how personal data is processed; a
**processor** processes it on a controller's behalf. The split below is the owner's working position (D-147, answer 3 of
`docs/legal/legal-answers-2026-12-15.md`); **[counsel]** confirms it.

- **Raseed is controller (C)** for:
  - the company's signup and billing identity (`companies`), the subscription and billing tables;
  - the signup owner's account (the MANAGEMENT user who signed the company up);
  - sign-in credentials and security data of every user, for Raseed's own purposes: password hashes, sessions and
    devices, sign-in IPs, failed-sign-in and abuse records, security logs, the token and two-step sign-in tables, the
    platform operators and their audit trail;
  - support conversations;
  - its own logs and error reports (Railway logs, Better Stack Logs since M20, Sentry).
- **Raseed is processor (P)** for everything a tenant enters: the company's users as they exist in that tenant (name,
  email or phone, role, permissions), movements, transfers, assets and who holds them, imports, custom fields and
  free-text notes.
- **Sign-in identity is a dual role** (D-147). Processor for the account as it exists in the tenant; controller for the
  credentials and security data above (D-109, D-110). A login that can reach several companies sits above any one
  tenant, and Raseed is its controller. Staff emails are not used for product marketing without consent (Data
  Protection Act s37). **[counsel]** still confirms the split.
- **ODPC registration:** not required today (below the reg 13 thresholds; subscriptions through a payment company are not
  "financial services"); voluntary registration once a company exists (D-147). See `docs/privacy/dpia-screening.md`.

Who handles a request from a person about their data: the tenant first, through its managers, with Raseed assisting
(M16 O4; `docs/runbooks/privacy-requests.md`).

## Retention in one place

Deletion is never automatic. A company's data is deleted by the platform CLI `tenant:delete`, run by the operator with
the owner's go, once the company meets one of the M16 O1 rules (`apps/api/scripts/tenant-delete.ts`
`retentionVerdict`; `docs/runbooks/tenant-deletion.md`):

| Rule | Eligible from |
|---|---|
| `cancelled` | 12 months after the later of `cancelledAt` and the end of the period it paid for |
| `formerly-paying-read-only` | 90 days + 12 months after the read-only start (the end of the last paid period plus the 5 grace days, `GRACE_DAYS` in `packages/shared/src/subscription.ts`) |
| `never-paid-trial` | 6 months after the trial ended (`trialEndsAt`) |

Before it deletes, the operator offers the company its one data export (D-053), and `--execute` refuses while an
export the company requested has not been served. The company's invoices, payments and payment refunds are saved first with
`tenant:delete billing-export` (Ruling M16-c). Production `--execute` is allowed (Ruling M16-r, D-147) provided that
export is kept 7 years in two places, one offline: billing records are kept 7 years after the reporting period, apart
from app data, and an early deletion request never removes them (`docs/runbooks/tenant-deletion.md`). The statutory
minimum is 5 years (Tax Procedures Act s23(1)(c)); the Companies Act period once a company exists is **[counsel]**.

Reasons for 12 months (draft; counsel to refine): reactivation, disputes, and the tenant's access to its own stock
history. Notice with an export link goes to the company before deletion (by hand today). Deletion is complete when
the backups expire (up to 400 days).

One `DELETE FROM companies` removes every tenant table by `ON DELETE CASCADE` (the 32 models of
`TENANT_MODELS` in `apps/api/src/tenancy/tenant-models.ts`, `companies` included). In the table below this is written
**"company life (O1)"**: kept while the company exists, deleted with it by `tenant:delete`.

After that, copies remain outside the live database until they age out (see "Outside the database"):
- encrypted backups: `daily/` at most 35 days, `monthly/` at most 400 days (the bucket lifecycle,
  `docs/runbooks/monitoring.md` "Bucket lifecycle rules"; D-082, D-084). So deleted data can persist in encrypted
  backups for up to about 13 months; a restore re-applies the deletion register (`docs/runbooks/restore.md`,
  `docs/runbooks/tenant-deletion.md` step 6).
- Railway logs 7 days (Hobby plan; Pro keeps 30) and Sentry events 30 days (Developer plan, the free plan the owner
  confirmed). Source: https://docs.railway.com/reference/logging ;
  https://docs.sentry.io/security-legal-pii/security/data-retention-periods/ (checked 2026-12-15;
  `docs/runbooks/monitoring.md` "Logs"). Since M20 (D-188) a copy of every API log line also goes to Better Stack
  Logs, kept 3 days (the free plan's retention, `docs/INFRASTRUCTURE.md` §2), in Better Stack's US region (from the M14 to M20 release on).

One user's erasure is de-identification, never deletion (M16 O4, D-147; `apps/api/scripts/privacy-anonymise-user.ts`,
the script keeps its name): the name becomes `Former user #<n>`, email, phone, the last sign-in details and the active
device are cleared, the user is deactivated, and their two-step sign-in row and link tokens are deleted. Since M17
(owner ruling O4) the free text the person **wrote** is cleared in the same transaction, by each column's author
column: movement reasons and return notes, transfer notes and cancel reasons, stock-count notes, edit-request reasons, proposed reasons
and notes and decision notes, asset-assignment notes and return notes, and text-kind custom-field values on their
movements (NULL, or `[removed: de-identified]` where a rule needs text). Counted, never changed: their import jobs
(`import_jobs.rows`, the company's spreadsheet; the customer may ask for them to be cleared) and others' text equal to
their former name (`movements.supervisor`, `asset_assignments.personName`), and (M18, owner answer Q1 = A, D-168) the
cancellation notes they wrote, which live in append-only SUBSCRIPTION_CANCELLED audit rows. Audit rows (including copies of a reason,
D-136) and the records they made keep the user id, so the records stay personal data and the tenant, as controller,
decides. Since M17c (C5) the IP address on the user's `terms_acceptances` rows is cleared too (`NULL`); the rows stay, as the
proof of which version was accepted, when and how. `terms_banner_states` and `terms_email_sends` hold the user id only and stay.
Attachments, application logs, text with no author column (item and asset notes) and (as they rotate) backups
are not cleared. Runbook: `docs/runbooks/privacy-requests.md` "Erasure".

No signup-email tombstone is kept after a deletion: the same mailbox can start a new trial (Ruling M16-d).

**Answered (D-146 item 3, M17-f).** The export is served to a READ_ONLY company (a lapsed trial, or a formerly paying
one) as well as a CANCELLED one, without cancelling: `exportAllowed` in `packages/shared/src/subscription.ts` (moved there in M18, D-166) is
the one predicate for the request, the platform serve and the platform reset (TRIALING, ACTIVE and GRACE still answer
`BILLING_ACTION_UNAVAILABLE`, reason `NOT_CANCELLED`). One export per lapse; a payment from READ_ONLY or CANCELLED
resets it. Requesting or serving it writes no date `retentionVerdict` reads, so the retention clock is unchanged
(pinned in `apps/api/scripts/tenant-delete.test.ts`).

## Tables

Role: C = Raseed is controller, P = processor for the tenant. Sources for the columns: `apps/api/prisma/schema.prisma`.

| Table | Personal fields | Purpose | Role | Retention | Source |
|---|---|---|---|---|---|
| `companies` | `name` (may be a sole trader's name); `signupEmailKey` (the normalised signup email) | Tenant identity; one trial per mailbox. `signupSource` (how the owner heard of Raseed, one of five codes, optional; not personal data) is counted per signup week on the platform metrics | C | Company life (O1). `signupEmailKey` never changes (D-095) | D-095; D-197 |
| `users` | `name`, `email`, `phone`, `passwordHash` (argon2id), `locale`, `role`, `homeProjectId`, `active`, `mustChangePassword`, `lastLoginAt`, `lastLoginIp`, `lastLoginDevice` ("Browser · OS"), `lastLoginDeviceId`, `activeDeviceId`, `emailVerifiedAt`, `mfaEnabled`, `termsVersion`, `termsAcceptedAt`, `privacyVersion` | Accounts, sign-in and its security; the tenant's staff list | C for the signup owner and for sign-in security; P for the staff list | Company life (O1). A user is deactivated, never deleted; on a verified request, de-identified (O4) | D-109; M16 O4; `prisma/migrations/20261215190000_m16_legal_acceptance` |
| `terms_acceptances` | `userId`, `companyId`, `version`, `method` (SIGNUP or CONTINUED_USE), `acceptedAt`, **`ip`** (up to 64 characters; the address the request came from, as the audit log's `ip`) | The legal proof of which version of the Terms a user accepted, when, how and from where (D-161, owner answers T1 and T6). One row per user and version, so a continued-use row is written once, at the user's first request after the version takes effect | C | Company life (O1) and for as long as the proof may be needed: the row is **kept** when the user is de-identified (it is the proof of acceptance), **but its `ip` is set to NULL** (`privacy:anonymise-user`, C5). Deleted with the company. Included in `privacy:user-export`. A purge of old IPs is **[owner]** | D-161; `apps/api/scripts/privacy-anonymise-user.ts` |
| `terms_banner_states` | `userId`, `version`, `firstSeenAt`, `lastSeenAt`, `seenCount`, `dismissedAt` | Whether a manager has been shown the terms-change banner and dismissed it (kept per user and version so it survives devices); the log the owner asked for (T3) | C | Company life (O1). Holds the user id only: it stays on de-identification, and is included in `privacy:user-export` | D-161 |
| `terms_email_sends` | `userId`, `version`, `locale`, `sendStatus`, `deliveryStatus`, `deliveryAt`, `providerMessageId` (Resend's message id), `attempts` | The log of each terms-change email to each manager and its delivery status (T3; the Resend webhook sets the delivery status) | C | Company life (O1). The address is **not stored** here (it is in `users.email`, and Resend keeps the message 30 days, see below). Stays on de-identification (the user id only); included in `privacy:user-export` without the provider message id | D-161 |
| `user_mfa` | TOTP secret (AES-256-GCM, `TENANT_MFA_KEY`), recovery-code hashes | Two-step sign-in | C | Until the user turns it off or a manager resets it; deleted on de-identification; company life (O1) | D-110 |
| `password_reset_tokens` | `tokenHash`, the user | Reset links (valid 30 minutes, `RESET_LINK_MINUTES` in `apps/api/src/email/templates.ts`) | C | Used and expired rows are not purged; a user's rows are deleted on de-identification; company life (O1). A purge job is **[owner]** | `apps/api/scripts/privacy-anonymise-user.ts` |
| `email_verification_tokens` | `tokenHash`, `email` | Verification links (valid 48 hours, `EMAIL_VERIFICATION_LINK_HOURS` in `packages/shared/src/schemas/auth.ts`) | C | As reset tokens | D-090 |
| `audit_logs` | `actorId`, `ip`, `deviceId`, `before`/`after` JSON (names, emails, phones on `USER_*` rows; field names only on a manager's email or phone change; since M18 the cancel reason code and the manager's optional cancellation **note**, free text of at most 300 characters, on SUBSCRIPTION_CANCELLED rows) | The tenant's audit trail; sign-in security; why a company cancelled (owner answer O7) | C (security rows) and P | Company life (O1). Append-only: no UPDATE or DELETE policy. De-identification does not rewrite earlier rows (pending counsel, `docs/runbooks/privacy-requests.md`); a cancellation note is **kept for good** and counted by `privacy:anonymise-user`, never changed (owner answer Q1 = A: the cancel card asks for no personal details). `privacy:user-export` includes the reason and note of each cancel the user made (`cancellation`, picked by name), the one exception to its "ids and dates only" for rows the user made, because that note can never be erased. The platform metrics count reason codes only, never the note | D-009, D-109, D-168; Ruling M16-h, M18-a |
| `sync_commands` | `userId`, `deviceId` | Offline idempotency | P | Company life (O1); insert-only | D-044 |
| `movements` | `createdById`; free text `supplier`, `supervisor`, `docNo`, `reason`, `returnNote`; `customFields` | The stock ledger | P | Company life (O1); append-only (a correction is a VOID row, never an edit). On a user's de-identification, the `reason`, `returnNote` and text custom-field values they wrote are cleared (O4; a row an approved request wrote is the requester's; rows an import wrote are kept and counted); `supervisor` equal to their name is counted, not changed | D-020 |
| `transfers` | dispatched-, received- and cancelled-by ids; `note`, `cancelReason` | Transfers between projects | P | Company life (O1). De-identification clears the `note` (dispatcher) or `cancelReason` (canceller) the user wrote (O4) | `schema.prisma` |
| `stock_counts`, `stock_count_lines` | started-, posted- and cancelled-by ids, counted-by id and time per line; `note` | Counting a project's stock (M38, D-243) | P | Company life (O1). De-identification clears the `note` of a count the user started (O4) | `schema.prisma` |
| `edit_requests` | requested- and decided-by ids; `reason`, `decisionNote`, `proposed` JSON | Approvals | P | Company life (O1). De-identification replaces the `reason` and proposed text the requester wrote and clears the decider's `decisionNote` (O4) | `schema.prisma` |
| `asset_assignments` | `personName` (a person who may have no account), issued- and returned-by ids, notes | Equipment custody | P | Company life (O1). De-identification clears the notes the issuer or returner wrote (O4); `personName` equal to their name is counted, not changed | `schema.prisma` |
| `assets` | `serialNumbers`, notes | Equipment | P (seldom personal) | Company life (O1) | `schema.prisma` |
| `import_jobs` | `fileName`; `rows` (the whole parsed upload, which may hold supplier or supervisor names); created-, committed- and reversed-by ids | The saved import report | P | Company life (O1). No DELETE grant: a job is the import report. Not cleared on a user's de-identification (the company's spreadsheet): the dry run lists the user's jobs, and the customer may ask for them to be cleared | D-039 |
| `items`, `categories`, `field_definitions`, `plan_lines`, `project_list_entries` | Free text only (notes, labels, `customFields`) | Catalogue and plans | P | Company life (O1) | `schema.prisma` |
| `payment_refunds` | `paymentId`, `amountKes`, `reason`, `note` and `overrideNote` (the operator's written reasons; may mention the customer), `providerRef` (the refund's reference at the bank or provider), `recordedBy` (`cli:<operator>`, may hold an operator's name) | One refund of one payment, recorded by `billing:refund` (D-162) | C | Company life (O1), exported first with `tenant:delete billing-export` (key `refunds`) and kept 7 years with the payments it refunds (the same billing-records rule). Insert-only: the app role has SELECT and INSERT only | D-162 |
| `company_activity_weeks`, `company_milestones` | None: counts per company and week (movements, active projects, users and storekeepers, transfers, imports, report exports, cancellations, refunded KES, extra seats), the resolved subscription status, plan id and interval, a cancel reason **code** (never the note), and four dates (first project, first user created, first movement, activation) | The platform's product metrics, derived from the company's own rows by the `metrics-rollup` job (owner answer O1: no analytics provider, no client events). The platform role reads them across tenants | C | Company life (O1): deleted with the company, so metric history goes with a deleted tenant. Not part of `privacy:user-export` (no user's data) and unchanged by de-identification | D-170; Ruling M18-a, M18-c |
| `provider_subscriptions`, `provider_transactions`, `provider_adjustments` | None directly: Paddle's ids for the customer, subscription, payment and refund, amounts, dates and status. The buyer's name, email, address and card stay with Paddle and are **not stored** | What a company bought through Paddle (M31, D-201) | C | Company life (O1), exported first with `billing-export` and kept 7 years with the other billing records | D-201 |
| `invoices`, `payments`, `payment_attempts`, `payment_attempt_outcomes`, `billing_notices` | `payments.recordedById`, `platformAdminId`, `note`; provider references. No phone or payer email is stored | Billing | C | Company life (O1), exported first with `billing-export`. Kept 7 years after the reporting period, apart from app data (D-147; Ruling M16-r) | `apps/api/src/billing/payments.service.ts`; Ruling M16-c |
| `platform_admins` | `email`, `name`, `passwordHash`, TOTP secret (encrypted, `PLATFORM_MFA_KEY`), recovery-code hashes | Operator accounts | C | Kept; an operator is deactivated, not deleted | D-053, D-088 |
| `platform_audit_logs` | `platformAdminId`, `ip`, `companyId`, `details` (ids, amounts, dates, notes; no tenant personal data) | The operator trail | C | **Forever, no purge** (Ruling M16-r): a trigger refuses UPDATE and DELETE to every role. Rows survive a tenant deletion, keeping the company id | D-087; Ruling M16-r |
| `plan_prices` | `createdBy` = `cli:<operator>` (may hold an operator's email) | Price history | C | Forever; append-only | D-117 |
| `rate_limit_buckets` | SHA-256 keys only | Throttling | C | Purged on expiry | D-085 |
| `payment_events` | Provider event id and reference only; no company column | Webhook idempotency | C | Forever; survives a tenant deletion | `docs/runbooks/tenant-deletion.md` "What remains" |
| `subscriptions`, `projects`, `item_balances`, `ledger_checkpoints` (M24, derived from `movements`), `transfer_lines`, `project_item_settings`, `plans` | None | | | Company life (O1); `plans` global | |

## Minimisation: why each field beyond identity is kept

What signup asks for is the minimum to run an account: company name, the person's name, an email (required, D-094),
an optional phone, a password and a language (`signupSchema` in `packages/shared/src/schemas/auth.ts`). Every field
beyond that, and why:

| Field | Why it is needed | Source |
|---|---|---|
| `users.lastLoginIp`, `lastLoginDevice`, `lastLoginDeviceId` | A manager sees where each user last signed in, to spot a stolen account. Overwritten at each sign-in | D-109 |
| `users.activeDeviceId` | Binds the session to one device (the single active device binding); logout clears it | `docs/THREAT-MODEL.md` §7; D-109 |
| `users.termsVersion`, `termsAcceptedAt`, `privacyVersion` | Written at signup while a terms version is published (M16-g). Since M17c they are no longer read: `terms_acceptances` is the record (D-161). They stay in the schema until a later contract migration | Ruling M16-g; D-161 |
| `terms_acceptances.ip` | The IP address is kept with each acceptance because proof of acceptance is stronger with the source of the request, as `audit_logs.ip` is. It is the only personal field in that table, and de-identification clears it (C5) | D-161 |
| `audit_logs.ip`, `deviceId` | The tenant's audit trail of sign-ins, failures and lockouts | D-109 |
| `platform_audit_logs.ip` | Who acted on the platform, from where | D-087 |
| `movements.supervisor`, `movements.supplier`, `asset_assignments.personName` | The tenant's operational record: who received stock, who supplied it, who holds a tool. Free text the tenant chooses to enter | `schema.prisma` |
| `import_jobs.rows` | The import report: the parsed rows are validated again at commit, so they are kept whole | D-039 |
| `companies.signupEmailKey` | One free trial per mailbox | D-095 |
| `user_mfa` secret and recovery hashes | Two-step sign-in; encrypted at rest | D-110 |

Two things to state plainly:
- **The request log keeps the raw user-agent** on every line (`apps/api/src/common/logging/pino-options.ts`, the
  `userAgent` field), while the database stores only the coarse "Browser · OS" label. It is kept on purpose for
  debugging (Ruling M16-i). API Sentry drops the `user-agent` header (Ruling M16-i, **(M16)**: the target state of M16
  Task 7, which removes it from `KEPT_HEADERS` in `apps/api/src/common/errors/sentry-scrub.ts`). Since M20 (D-188) the
  same line, user-agent included, is also sent to Better Stack Logs.
- **`import_jobs.rows` keeps the whole parsed upload** for the company's life (no DELETE grant, D-039).

## Outside the database

| Where | What | How long | Source |
|---|---|---|---|
| Railway request logs | Request id, method, path (no query string), route, status, time, raw user-agent, `companyId`, `userId` | 7 days (Hobby plan; Pro keeps 30; https://docs.railway.com/reference/logging); a copy goes to Better Stack Logs (below) | `apps/api/src/common/logging/pino-options.ts`; `docs/runbooks/monitoring.md` |
| Railway app logs | User and company ids in error lines (pseudonymous by design); platform admin ids; payment references. No IP address since M20: the platform sign-in lines no longer carry the operator's IP. `platform_audit_logs` keeps it for a completed sign-in and every failure; a correct password abandoned at the second-factor step no longer leaves one (D-188, amending D-087). An email-send failure logs the error class only, never a message that may quote an address (Ruling M16-i, **(M16)**, Task 7) | 7 days (Hobby plan; Pro keeps 30; https://docs.railway.com/reference/logging) | `apps/api/src/platform/platform.service.ts` (sign-in log lines); D-087, D-188 |
| Better Stack Logs (M20) | A copy of both rows above: every API log line, the request lines (request id, method, path without query, route, status, time, raw user-agent, `companyId`, `userId`) and every app line. No body, header, cookie, query string, email, phone, name or IP | 3 days on the free plan, 30 on a paid bundle (`docs/INFRASTRUCTURE.md` §2); data region: the United States (`us_west`; the account offers no other, `europe` was refused; D-188 update, 2026-12-18) | D-188; `apps/api/src/common/logging/log-shipper.ts`; `docs/privacy/subprocessors.md` |
| Sentry (EU) | User id, company id, route, method, scrubbed message and stack; no IP, body, cookie or query | 30 days on the Developer (free) plan, confirmed by the owner (Team and Business 90); stored in Frankfurt (https://docs.sentry.io/security-legal-pii/security/data-retention-periods/) | D-079; `apps/api/src/instrument.ts`; `apps/api/src/common/errors/sentry-scrub.ts`; `apps/web/src/observability/sentry.ts` |
| Resend | Recipient address and the message | 30 days for content, metadata, events and logs; backups 7 days; deleted within 90 days of termination; held in the United States (https://resend.com/docs/knowledge-base/account-quotas-and-limits ; https://resend.com/security) | `docs/privacy/subprocessors.md` |
| Paddle (D-201) | What the buyer types on its checkout page; from us, only the items and a purchase reference | By Paddle's own policy: it is the seller of record and decides for itself, not our subprocessor | `apps/api/src/billing/providers/paddle.client.ts` `createTransaction` |
| R2 backups | The whole database, `age`-encrypted | `daily/` ≤ 35 days, `monthly/` ≤ 400 days | D-082; `docs/runbooks/monitoring.md` |
| GitHub (repository `GrimmHush/raseed`, public since 2026-11-19, private for part of 2026-12-17 and public again by the owner's choice while CI needs it, and CI) | Until the history rewrite, the git history holds the pilot customer's real Supervisor first names (the workbook `docs/source/_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx` before D-135 pseudonymised HEAD). `docs/source/` is no longer tracked; the originals are kept locally, git-ignored, in `out/pilot-original/`. CI and the pilot tests run on synthetic data only | Until the history is rewritten after the M18 merge (owner ruling 2026-12-17, D-163, replacing O4's "recorded, not rewritten"). GitHub's data protection terms are recorded in `transfer-impact-assessments.md`. Whether the pilot customer is told is **[counsel]**; the owner's breach assessment is "not notifiable" (`docs/incidents/2026-12-17-public-repository.md`) | D-135, D-163; `docs/privacy/transfer-impact-assessments.md` "GitHub" |
| Tenants' phones and browsers | The offline copy and settings | Until sign-out or reinstall; see `storage-and-cookies.md` | `docs/privacy/storage-and-cookies.md` |
| The owner's machine, `out/` (git-ignored) | Pilot data, evidence screenshots, credentials | Until the owner deletes them, **[owner]** | `docs/AGENT-HANDOVER.md` §1 "Where the secrets live" |
| The owner's mailbox (via ImprovMX) and WhatsApp | Whatever people send to `info@`, `security@` or the support line | ImprovMX: the content is never logged, delivery logs 7 days, setup logs 365 days, no content stored after delivery (https://improvmx.com/guides/what-do-we-log/). Gmail and WhatsApp: **[owner]** | `docs/privacy/subprocessors.md` |
