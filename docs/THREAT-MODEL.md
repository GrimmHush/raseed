# Threat model

Written in M14 (2026-12-14, branch `m14-checklists-08-10`) for checklist 10 "Threat model written for: tenancy,
offline sync, payments webhooks, imports, PDF rendering". It also covers tenant MFA and sign-in/sessions, which M14
rebuilt. Update the section a milestone touches when it changes a trust boundary (a new realm, role, upload, outbound
call, background job or secret), in the same commit.

How to read it:
- **Controls** are given as `path:symbol` (paths under `apps/api/src/` unless they start with another top folder),
  with the test or D-entry that proves them. Every symbol named here was checked to exist when this was written.
- **STRIDE** letters: **S**poofing, **T**ampering, **R**epudiation, **I**nformation disclosure, **D**enial of service,
  **E**levation of privilege.
- **Residual risk** lists only what a decision accepted or a review deferred (DECISIONS consequences and the M14
  ledger's deferred minors), not general worries.

The worst outcome for Raseed is one company reading or changing another company's stock or prices. Tenancy comes
first for that reason.

---

## 1. Tenancy: row-level security, `runInTenant`, the role matrix

**Assets.** Every tenant row (items, movements, balances, prices, users, audit trail, invoices); the company boundary;
the project boundary inside a company (STOREKEEPER and ACCOUNTANT are scoped to their home project); role rules
(who may write quantities, prices, users).

**Entry points.** Every signed-in tenant route (each one a row of the role matrix); the request body ids; `POST
/sync/commands` (one route that carries many command types); the platform console (`/platform/*`); the payment
webhook (no tenant until the attempt is found); operator CLIs (`apps/api/scripts/`).

**Threats.**

| STRIDE | Threat |
|---|---|
| E | A user of company A reads or writes company B's row by naming its id in a path, query or body. |
| E | A STOREKEEPER or ACCOUNTANT reaches another project of their own company. |
| E | A role reaches a route it should not (a new route shipped without a role, or a quantity route admitting ACCOUNTANT). |
| T | A body field (`companyId`, `role`, `unitCost`, `voided`) is mass-assigned. |
| I | A pooled connection keeps one request's tenant setting for the next request. |
| I | A raw SQL query or a cross-tenant client runs without the tenant filter. |
| E | The app's database role bypasses RLS (superuser, BYPASSRLS, table owner). |
| T | Two parallel requests both pass a plan or seat limit. |
| E | A stale token keeps a demoted role or a moved home project. |

**Controls.**
- **Database layer (D-003, D-004, D-055).** Every tenant table has `ENABLE` and `FORCE ROW LEVEL SECURITY` and a
  `tenant_isolation` policy on `app_current_company()`; the app connects as `raseed_app` with `NOBYPASSRLS`
  (`docker/provision-roles.sql`). `prisma/prisma.service.ts:assertConstrained` refuses to boot when a runtime role is
  a superuser, holds BYPASSRLS, owns a tenant table, or sees a company row with no context. Tests:
  `apps/api/test/rls.e2e-spec.ts` ("returns no rows when no company context is set", the catalog coverage guard),
  `apps/api/test/boot-guard.e2e-spec.ts`.
- **Context per transaction.** `prisma/prisma.service.ts:runInTenant` sets `app.current_company_id` with
  `set_config(..., true)` (transaction-local) as the first statement; `tenancy/tenant-transaction.interceptor.ts:TenantTransactionInterceptor`
  opens one per request. Test: `rls.e2e-spec.ts` "does not leak the context across transactions on a pooled connection".
- **Company from the token only.** `tenancy/tenant-session-check.ts:TenantSessionCheck` (`contextFor`, `verify`) builds
  the context from the token's `cid` and re-reads `role`, `homeProjectId`, `active` and `sessionVersion` from the user
  row on every request, so a demotion or a move takes effect at once.
- **Prisma extension (defence in depth).** `tenancy/tenant.extension.ts:applyTenantExtension`, `buildTenantArgs` and
  `assertNotForged` inject and check `companyId`; `tenancy/tenant-models.ts:GLOBAL_MODELS` lists the tables that are
  global on purpose (`tenant.extension.test.ts` fails on an unlisted model).
- **Composite foreign keys (D-014).** A body id of another company cannot be referenced:
  `apps/api/test/cross-tenant-fk.e2e-spec.ts`.
- **Generated id probes.** `apps/api/test/tenancy-generated.e2e-spec.ts` builds path-id and body-id probes from the
  route inventory (`BODY_ID_FIXTURES`, `NO_BODY_IDS`; "every body id field has a fixture" fails on an unmapped id
  field), for company B's ids and for a P1 STOREKEEPER and ACCOUNTANT naming P2 ("an ACCOUNTANT of project 1 cannot
  reach project 2 by id"). Sync: `apps/api/test/sync.e2e-spec.ts` "a storekeeper command naming another project is
  FORBIDDEN".
- **Project scope.** `projects/project-access.service.ts:assertCanAccess`, `scopeFilter`, `resolveReadScope`. Assets
  are scoped through it for STOREKEEPER and ACCOUNTANT (`assets/assets.service.ts:scopedView`, D-107,
  `apps/api/test/assets.e2e-spec.ts` "the asset scope (O4)").
- **Roles deny by default (M14-h).** `auth/guards/roles.guard.ts:RolesGuard` refuses a non-public route with no roles
  (`NO_ROLE_DECLARED`); `auth/decorators/roles.decorator.ts:AnyTenantRole` is the explicit "every role".
  `apps/api/test/fixtures/role-matrix.ts:ROLE_MATRIX` is the expected answer for every route;
  `apps/api/test/role-matrix.e2e-spec.ts` ("every tenant route has a matrix entry", "every role gets exactly the
  matrix answer", "an ACCOUNTANT cannot post a quantity movement", "no tenant token reaches a platform route").
  Sync re-applies each handler's roles per command (`sync/sync.service.ts:rolesOf`).
- **Business rules in services.** Storekeeper prices: `movements/movements.service.ts:assertMayEnterPrices` from
  `createReceipt` and `movements/corrections.service.ts:entersNewPrice` (D-106).
- **Mass assignment.** Zod strips unknown keys on every argument (`apps/api/test/validation-coverage.e2e-spec.ts`
  "every body, query and param argument has a zod pipe"); `apps/api/test/mass-assignment.e2e-spec.ts` sends
  `companyId`, `role`, `unitCost`, `voided`, `id`, `createdById`, `plan`, `status` and checks the stored rows.
- **Limits under one lock.** `entitlements/entitlements.service.ts:lockCompany` (`FOR NO KEY UPDATE`, D-114) before
  every limit check. Test: `apps/api/test/users.e2e-spec.ts` "10 parallel adds at seat 2 of 3 give exactly 1 success".
- **Cross-tenant clients are named and fenced.** Only `prisma/prisma.service.ts:unsafeCrossTenantAuth` (pre-auth and
  the throttle store) and `unsafeCrossTenantPlatform` (the platform directory) cross tenants; `eslint-shared.cjs`
  `crossTenantSelectors` bans them in every package's `eslint.config.mjs` outside their files (ESLint 9 flat config,
  D-164). Unsafe raw SQL (`$queryRawUnsafe`, `$executeRawUnsafe`, `Prisma.raw`) is banned under `apps/api/src` by
  `apps/api/eslint.config.mjs`, and no controller may import `PrismaService` (D-169). `apps/api/test/lint-guards.test.ts`
  pins each guard from both sides.
- **System work.** Payment webhooks, platform actions and the `tenant:reset-mfa`, `billing:refund` and `billing:override`
  (section 13) CLIs run
  tenant work through
  `runInTenant(systemTenantContext(companyId, requestId))` (`tenancy/tenant-context.ts:systemTenantContext`) as the
  app role under RLS. There are no in-process background jobs; a future one must do the same
  (`docs/AGENT-HANDOVER.md` §4).
- **The owner role at runtime (M16, D-133, D-136).** Two operator CLIs run as `raseed_owner`
  (`MIGRATION_DATABASE_URL`), both through `scripts/tenant-delete.ts:inCompany` (one transaction,
  `app.current_company_id` set with `set_config(..., true)`):
  - `tenant:delete` (section 10);
  - `privacy:anonymise-user` (section 11). It needs the owner role because the app role has no DELETE on the two link
    tables.

  The owner stays NOBYPASSRLS, so each run reaches one company. Each prints or records its `current_user`, and the e2e
  asserts it is `raseed_owner`. For `tenant:delete` the e2e also asserts the role is neither superuser nor BYPASSRLS.
  No request path uses the owner role.
- **Operator CLIs on the app role (M16).** `privacy:user-export` (section 11) and `valuation:recompute`
  (`apps/api/scripts/valuation-recompute.ts`, D-141) run tenant work like the system work above:
  `runInTenant(systemTenantContext(companyId))` as `raseed_app` under RLS, so each transaction sees one company.
  Since M19 (D-181) both also insert one platform audit row as `raseed_platform` (`PERSONAL_DATA_EXPORTED`, and
  `VALUATION_RECOMPUTED` on `--execute`), through `recordPlatformAuditStrict`; `privacy:user-export` already read the
  company ids and the platform admin through that role.
- **Terms acceptance (M17c, D-161; replaces M17's click-through).** There is no accept route: `POST /company/terms-acceptance`
  is removed. A `terms_acceptances` row (SIGNUP at signup, CONTINUED_USE at a user's first request on or after a
  version's `effectiveAt`) is written by the server from the caller's own authenticated session (`requireUserId()`,
  never an id from the body), by `ContinuedUseService` after the session check. `raseed_auth` may insert only
  `method = 'SIGNUP'` rows and cannot read; the app role may read and insert, and holds an UPDATE grant on `ip`
  alone that no app path uses: de-identification clears the IP as the schema owner (`privacy:anonymise-user`, in the
  company's RLS scope), not as the app role. The grant is left in place (final review Minor 1); at worst an app-path
  bug could rewrite the IP on a proof row, never the version, method or time, and revoking it is a later expand-only
  migration. The rows carry an IP, which is personal data, kept as the legal proof and cleared when the user is de-identified
  (`docs/privacy/data-inventory.md`). A version is published only by the platform role (INSERT, no UPDATE or DELETE),
  and database triggers hold the version order and the 30-day notice. `POST /webhooks/resend` is public and answers
  404 until `RESEND_WEBHOOK_SECRET` is set; it verifies a Svix signature (timing-safe, 5-minute tolerance) before it
  touches anything, and updates only `deliveryStatus` and `deliveryAt` of the matching `terms_email_sends` row.
- **Undo a scheduled cancel (M17, M17-e, D-148).** `POST /billing/cancel/undo` (`billing/billing.controller.ts:undoCancel`,
  `billing/billing.service.ts:BillingService.undoCancel`) is MANAGEMENT only (role matrix), takes an empty strict body,
  runs under the company lock, and changes only the caller's own company's subscription (RLS): it clears `cancelsAt`
  and `cancelledAt` while `now < cancelsAt`, audited `SUBSCRIPTION_CANCEL_UNDONE`, and refuses every other state
  (`CANCEL_NOT_SCHEDULED`), and a cancel a refund ended access with (`REFUND_ENDED_ACCESS`, M18, D-166: a
  `payment_refunds` row `NOW`/`MONTH_END` at or after `cancelledAt`, read under RLS). It is not exempt from the read-only gate, so once the cancel has taken effect it cannot
  bring a company back without a payment (403 `SUBSCRIPTION_READ_ONLY`). Tests: `apps/api/test/billing.e2e-spec.ts`
  "M17-e: …", "Review Focus 1: at cancelsAt the company is CANCELLED …"; the route is in
  `apps/api/test/fixtures/role-matrix.ts` and `tenancy-generated.e2e-spec.ts`.

**Residual risk.**
- `EMAIL_TAKEN` and `PHONE_TAKEN` reveal that an address is registered in some company (email and phone are global
  sign-in identifiers). Accepted; no decision records it (audit-09 owner item 5).
- ACCOUNTANT scope (Q2) and the seat rule (Q1) are built on the working assumption, without the client's sign-off.
- The role-matrix check does not yet require `isPublic` on platform-realm routes, and nothing probes that public routes
  stay reachable without a token (M14 ledger, Task 2 deferred minors).
- `validation-coverage.e2e-spec.ts` cannot see a body read through `@Req().body`, a custom decorator or a class-level
  pipe (Task 4 deferred minor). The four manual parses are allowlisted by name.
- A CORRECT edit request with a changed price is not refused at submit; the approver (never a STOREKEEPER) decides
  (D-106, surfaced to the owner).

---

## 2. Offline sync

**Assets.** The outbox on the phone (entries not yet on the server); the reference snapshot (items, own-project
balances, incoming transfers); the ledger on the server; the device binding (one active device per user).

**Entry points.** `POST /sync/commands` (batch of up to 50 commands, 2 MB); `GET /sync/reference`; the device's
IndexedDB and localStorage; a phone left unlocked.

**Threats.**

| STRIDE | Threat |
|---|---|
| S | A command is replayed or sent under another user's or another device's session. |
| T | A command carries fields its online route would refuse (another project, a price, a back-date, a role's forbidden type). |
| T | A replayed command applies twice. |
| I | The cached snapshot or outbox outlives a sign-out and is read by the next user of a shared phone. |
| I | A token is stored on the device. |
| S | Someone holding an unlocked phone queues entries as the snapshot's user. |
| D | One user floods `/sync/*`; a 429 drops offline work. |
| R | An offline write cannot be tied to the user and device that made it. |

**Controls.**
- **The server decides (D-044).** `sync/sync.service.ts:SyncService` parses each payload with the online route's schema
  (`safeParse`), re-applies the handler's roles (`rolesOf`), runs the same service method (so `assertCanAccess`,
  `assertMayEnterPrices`, the back-date and stock checks apply), and turns a refusal into a per-command REJECTED
  result (`rejectionOf`). Tests: `apps/api/test/sync.e2e-spec.ts` (the O3 price case, "a storekeeper command naming
  another project is FORBIDDEN", the ACCOUNTANT RECEIPT case).
- **Idempotency.** `sync/sync-command-ledger.service.ts:SyncCommandLedger` (`once`): `sync_commands` keyed by the
  client command id returns the first result on a replay (D-044).
- **Session and device.** Every command is checked against the session; `COMMAND_TX_TIMEOUT_MS`
  (`sync/sync.service.ts`) bounds each command's transaction.
- **Read-only per command.** `billing/subscription-access.decorators.ts:ReadOnlyCheckedPerCommand` (D-049).
- **Limits.** `SYNC_BATCH_MAX` (`packages/shared/src/schemas/sync.ts`), `SYNC_COMMANDS_BODY_LIMIT`
  (`common/configure-app.ts`), and the per-user `sync` bucket (`common/throttle/tenant-throttle.ts:TenantRateLimit`,
  D-111). The client keeps the queue on a 429 (`apps/web/src/offline/sync.ts:isRequestRefusal`; test "a 429
  RATE_LIMITED mid-queue keeps every unsent entry queued" in `sync.test.ts`).
- **No secret on the device (D-046).** `apps/web/src/offline/session.ts:saveSnapshot` builds the snapshot field by
  field so no token rides along; `clearSessionData` drops the snapshot and reference on sign-out,
  `SESSION_REPLACED`, `ACCOUNT_INACTIVE` or a refused refresh, and keeps the outbox. Browser check:
  `e2e/auth-session.spec.ts` "no token in localStorage or sessionStorage after sign-in and refresh".
- **Device id.** `apps/web/src/auth/deviceId.ts:resolveDeviceId` (IndexedDB and localStorage copies).
- **Attribution.** Each applied command is a `sync_commands` row with its user, device, type and the movement or
  transfer it produced (`apps/api/prisma/schema.prisma` `SyncCommand`); the command's device must be the session's
  (`command.deviceId !== auth.did` refuses `SYNC_WRONG_DEVICE`).
- **Sync counters (M26, D-197).** After each batch `SyncService.recordOutcomes` adds the applied and refused counts to
  `company_activity_weeks."syncApplied"` and `"syncRejected"`. They are counts only (no command, payload, item or
  user), written as the app role inside `runInTenant` under the table's RLS (`tenant_isolation`, USING and WITH CHECK
  on `companyId`), never inside a command's transaction. A failure is logged by error class and cannot change the
  answer. Tests: `sync/sync.service.test.ts` ("the sync counters"), `apps/api/test/sync.e2e-spec.ts`.

**Residual risk.**
- **Offline mode opens with no authentication** (D-046 B7). Anyone holding the unlocked phone sees the cached
  reference data and can queue entries under the snapshot's user. They sync only after that user signs in again, and
  the server re-checks everything.
- The device id is not a secret; it binds a session, it does not authenticate one (D-110: no "remember this device").
- An offline storekeeper whose project setting changed while offline gets a REJECTED `PRICE_NOT_ALLOWED` issue, not a
  silently changed receipt (D-106). Work is kept, not lost.
- Entries queued on a phone whose storage the browser clears are lost; the sync page warns when persistent storage
  was refused (D-046).

---

## 3. Payment webhooks (Paystack)

**Assets.** Invoices and their status; the subscription state (ACTIVE, READ_ONLY); `PAYSTACK_SECRET_KEY` (signs
outbound calls and verifies webhooks); `payment_events` (global, idempotency).

**Entry points.** `POST /billing/webhooks/:provider` (public, raw body); `POST /billing/fake/complete` (fake provider
only); `POST /billing/invoices/:id/pay` (MANAGEMENT); `GET /billing/invoices/:id/attempt` (MANAGEMENT, M15);
`PUT /platform/companies/:id/country` (platform realm, M15). **Outbound calls** (D-123): `GET /transaction/verify/:reference`
(from the attempt route) and `GET /transaction?from&to&perPage&page` (`listTransactions`, the reconciliation job), both
with the secret key to `api.paystack.co`, 10 s timeout each.

**Threats.**

| STRIDE | Threat |
|---|---|
| S | A forged webhook marks an invoice paid. |
| T | A replayed or reordered webhook applies a payment twice. |
| T | A webhook names another company's invoice, or an amount or currency that does not match. |
| E | The webhook, which has no tenant, writes outside the paying company. |
| D | A webhook flood, or a deadlock between a webhook and a write request. |
| R | A payment cannot be traced to its provider event. |
| I | Logs carry the body or the key. |
| D | Pay-panel polling turns into a flood of outbound verify calls, or an unbounded in-process map. |
| T | A verify answer, or the client, marks an invoice paid. |

**Controls.**
- **Signature over the raw bytes.** `billing/providers/paystack.provider.ts:PaystackPaymentProvider` (`parseWebhook`):
  a 128-hex `x-paystack-signature`, `timingSafeEqual` against HMAC-SHA512 of the raw body; otherwise 401
  `WEBHOOK_SIGNATURE_INVALID` and nothing is recorded. The raw body is mounted only on `/billing/webhooks` with a
  100 KB limit (`common/configure-app.ts:WEBHOOK_BODY_LIMIT`, D-052 A9).
- **The tenant comes from our own attempt, not the body.** `billing/payment-webhook.service.ts:PaymentWebhookService`
  records the event (`platform/platform-directory.service.ts:recordEvent`), finds the attempt by its reference
  (`findAttemptByRef`; unknown → `UNMATCHED`), ignores a non-KES or unpaid event, then runs
  `runInTenant(systemTenantContext(owner.companyId, requestId))` → `billing/billing.service.ts:applyPayment`.
- **Idempotent apply.** `applyPayment` takes an advisory lock on `provider:eventId` (`PAYMENT_LOCK_CLASS`) and the
  `(companyId, provider, providerEventId)` unique; a replay is `DUPLICATE` and never re-applies (D-052 A1). Lock order
  (subscription row, then company) avoids the deadlock with write requests. A deadlock that still happens re-runs the
  whole apply once, through `runInTenant(..., { retryOnDeadlock: 1 })` (M17-n, D-157; `prisma/deadlock.ts:isDeadlock`):
  the receipt is sent only after the commit, so the retry repeats nothing outside the transaction. The same option is
  used on invoice pay, the platform manual payment and setup fee, and `PATCH /users/:id`
  (`apps/api/test/deadlock-retry.e2e-spec.ts`).
- **Amount.** A payment that does not cover the invoice's current price is recorded `UNAPPLIED` with a
  `PAYMENT_UNAPPLIED` audit row, not applied (`applyPayment`, D-050).
- **Fake provider fenced.** `billing/payment-webhook.controller.ts:FakeProviderOnly` answers 404 unless the provider is
  fake; the API refuses to boot with the fake provider unless `NODE_ENV` is `development` or `test`
  (`config/env.ts:parseEnv`, D-052).
- **Logs** carry provider, event id, reference and outcome, never the body or the key.
- **Verify never pays (D-123).** `billing/payments.service.ts:PaymentsService.attemptStatus` records only a FAILED
  outcome; a provider SUCCESS reads PENDING, so payment still comes from the signed webhook alone. The call is made
  outside any transaction, only for an MPESA attempt at least 15 s old with no outcome, at most once per attempt per
  10 s per process (`takeVerifySlot`: stamped before the call, stale stamps evicted, capped at 10,000 entries). A
  provider error reads PENDING, never a 5xx. The route is MANAGEMENT, tenant-scoped, and 404 for another company's invoice.
- **Three-minute hold (D-123).** `pay` refuses a second attempt for any invoice of the same company within 180 s
  (`PAYMENT_HOLD_MS`) of an attempt with no outcome (`PAYMENT_IN_PROGRESS`), under the company lock, so two tabs or two
  invoices cannot send two M-Pesa prompts. Only a definite provider refusal releases it at initiate; a timeout or a 5xx
  holds (the prompt may have been sent). A verify `abandoned` releases it only once the attempt is 180 s old.
- **The country write (C18, D-123).** `platform/platform.controller.ts:PlatformController.setCountry`
  (`PUT /platform/companies/:id/country`) is in the platform realm only (a tenant token is 401) and takes a zod body
  (`platformCompanyCountrySchema`: two capitals or null; the column's CHECK repeats it).
  `platform/platform.service.ts:PlatformService.setCompanyCountry` writes through
  `runInTenant(systemTenantContext(companyId, requestId))` as `raseed_app`, so the platform role still holds no UPDATE
  on `companies`. Each change writes a `PLATFORM_COMPANY_COUNTRY_SET` platform audit row with the old and new value,
  after the commit. The country only hides M-Pesa (`PAYMENT_METHOD_UNAVAILABLE`);
  it never changes a price or an invoice. Tests: `apps/api/test/platform-admin.e2e-spec.ts` "the platform admin sets and
  clears country, audited", "refuses a bad body (422) and an unknown company (404), writing nothing; a tenant token is
  401"; `payments.e2e-spec.ts` "a non-KE company's MPESA pay is PAYMENT_METHOD_UNAVAILABLE; null country is accepted".
- **Resolving an unapplied payment (M16, M15 ruling 36).** `PlatformController.resolvePayment`
  (`POST /platform/payments/:id/resolve`) is in the platform realm only (a tenant token is 401) and takes a zod body
  (`platformResolvePaymentSchema`: a note of 1 to 500 characters). It writes no tenant row: payments stay insert-only.
  The payment's company is found by id across tenants (`PlatformDirectoryService.findPaymentCompany`, cross-tenant
  call 25: the company id only); its `PAYMENT_UNAPPLIED` row is read under RLS in that company's transaction, under a
  transaction-scoped advisory lock on the payment (class 4047), so two resolves give one 200 and one 409
  `PAYMENT_ALREADY_RESOLVED`. The marker is a `PAYMENT_UNAPPLIED_RESOLVED` platform audit row (`{ paymentId,
  invoiceId, note }`, append-only), written under that lock and not best-effort (a failed write fails the request). The
  console and the Paystack reconciliation read it (cross-tenant call 26, one company's markers). Tests:
  `apps/api/test/platform-admin.e2e-spec.ts` "resolving an unapplied payment", `jobs.e2e-spec.ts` "a resolved unapplied
  payment".
  - **Residual (D-143).** The marker is written through the platform connection inside the tenant transaction's
    callback. It therefore commits on its own, before that transaction (reads and the lock only) ends. If the tenant
    transaction then failed at commit, the marker would stand. That is harmless: the resolve changes no tenant row, and
    the marker only says an operator handled the payment.
- Tests: `apps/api/test/payments.e2e-spec.ts` (signature over exact bytes, replay, two event ids, unknown reference, bad
  signature, A1 crash-and-retry, the deadlock race), `apps/api/test/payments-paystack.e2e-spec.ts`,
  `billing/providers/paystack.provider.test.ts`.

**Residual risk.**
- The Paystack adapter is unverified against a live sandbox (gap 16; no merchant account yet, D-052).
- Paystack's newer `Paystack-Signature` scheme (timestamped, per-endpoint secret) is not used; the documented
  `x-paystack-signature` has no timestamp, so replay protection rests on the event-id idempotency (D-052).
- The same key signs outbound calls and webhooks; rotation is `docs/runbooks/credential-rotation.md` "Paystack".
- The verify rate map is per process: N API instances may each make one call per attempt per 10 s.
- Paystack documents no failed-charge webhook, so a failure is learned only by polling verify (D-123).
- Webhooks are never rate limited, on purpose (`billing/payment-webhook.controller.ts` `@SkipThrottle`, D-111: a
  refused webhook would be retried or lost); a signature failure costs one HMAC.

### 3b. Paddle (M31, D-201 to D-203; off until `PAYMENT_PROVIDER=paddle`)

**Assets.** As above, plus `PADDLE_API_KEY` (can create charges, cancel and refund) and `PADDLE_WEBHOOK_SECRET`. The client
token is public by design.

**Entry points.** `POST /billing/webhooks/paddle` (public, raw body); `POST /billing/paddle/checkout`, `change`,
`change/preview`, `card` and `payments/:id/invoice` (MANAGEMENT);
`GET /billing/paddle/config` (public, rate limited: the environment and the client token); the page `/pay`. **Outbound
calls** (`billing/providers/paddle.client.ts`): create a transaction; read, preview, change, cancel and restore a
subscription; read a card-change transaction, an invoice link and, daily, the lists of payments and subscriptions; to
`api.paddle.com` or `sandbox-api.paddle.com`, 10 s timeout.

| STRIDE | Threat | Control |
|---|---|---|
| S | A forged or old webhook turns access on. | `verifyPaddleSignature`: HMAC-SHA256 over the raw bytes, constant time, at most 5 minutes old. Otherwise 401 and nothing recorded. |
| T | A replayed or reordered event pays twice, or restores an old state. | An advisory lock per transaction and a unique transaction id; COMPLETED rows are final by trigger; a period never moves back; an older subscription event changes nothing. |
| T | The buyer pays for less than they get. | Our server sets the items, prices and fixed quantities, and access follows the items actually paid. A renewal counts only for a subscription our server opened, since the public client token lets a browser open its own. |
| D | A company opens checkouts in a loop, filling the table and Paddle's rate limit. | At most `CHECKOUTS_PER_HOUR` per company, counted under the company lock. |
| E | An event writes to another company. | The company comes from Paddle's ids or our own unguessable reference, never an email (`findProviderCompany`, cross-tenant calls 35 and 36, ids only); every write is under RLS in that company. |
| T | A declined renewal gives a free month. | A period comes only from `transaction.completed`; Paddle's own dates on a subscription are not read. |
| I | A key reaches a log or a browser. | Only the path, our reference, the status and Paddle's error code are logged. The config route returns two named fields. |
| T | Two changes at once charge twice, or a crash loses a paid change. | One written-down change per subscription (`pendingChange`), taken under the company lock and applied once; the webhook, the next change and `paddle-reconcile` finish a lost one. |
| R | A cancelled or deleted company is still charged. | Paddle is cancelled first; `tenant:delete` refuses while a subscription is live; the daily check reports `CHARGES_CANCELLED_COMPANY` and `UNKNOWN_COMPANY`. |
| T | Paddle's script is changed and reads the page. | It runs only on `/pay`, a separate document with its own CSP, and with `PAY_HOST` set on its own origin. That page has no form of ours. |

**Residual risk.**
- **Paddle's script** cannot be pinned by hash, because Paddle requires its live address. With `PAY_HOST` set it runs on
  `pay.raseedstock.com`, which can read neither the app's session, storage nor cache, and serves no other API route. That
  host is the same *site* as the app, so a hostile script there could still send blind requests with the refresh cookie;
  the API sends no CORS headers, so it could not read the answers. **Without `PAY_HOST` the script runs on the app's own
  origin and could take over a session: never go live that way.**
- `/pay` allows inline styles (Paddle.js writes them).
- With `PADDLE_ENV=sandbox` in production, anyone with a test card can activate a company. Only before real customers.
- Tests: `apps/api/test/payments-paddle.e2e-spec.ts`, `billing/providers/paddle*.test.ts`, `apps/web/security-headers.test.ts`,
  `scripts/ci/web-image-smoke.sh`.

---

## 4. Imports (xlsx upload, zip limits)

**Assets.** The API process memory and CPU; the catalog and ledger the import writes; other tenants sharing the
instance.

**Entry points.** `POST /imports` (multipart, STORES_MANAGER), `POST /imports/:id/commit`, `POST /imports/:id/undo`
(M15, D-121); the template and issue downloads.

**Threats.**

| STRIDE | Threat |
|---|---|
| D | A zip bomb: a small upload that inflates to gigabytes, lies about its sizes, or has overlapping entries. |
| D | A sheet with 16,384 columns, or thousands of zip entries. |
| T | A file that is not an xlsx (by extension or MIME) reaches the parser. |
| E | An imported row names another company's or project's row. |
| T | Formula injection: user text written back into an issue report becomes a formula. |
| D | One user repeats large uploads. |
| T | An undo deletes or voids rows the import did not write, or reverses rows later entries depend on. |

**Controls.**
- **Size before parsing.** Multer `memoryStorage` with `IMPORT_MAX_FILE_BYTES` (5 MB), one file
  (`imports/imports.controller.ts`); the read-only gate answers before the body is read (D-049).
- **Content, not name.** `imports/workbook/read-workbook.ts:loadWorkbook` checks the `PK` magic and needs exceljs to
  load it; the MIME type is never read.
- **Real inflated bytes (M14-j, D-112).** `imports/workbook/zip-limits.ts:checkZipLimits` walks the zip as exceljs's
  reader does and inflates each entry with `zlib.createInflateRaw`, counting real output, before exceljs loads it:
  50 MiB in all (`IMPORT_MAX_INFLATED_BYTES`), 100:1 per entry past 1 MiB (`IMPORT_MAX_COMPRESSION_RATIO`), 10,000
  entries (`IMPORT_MAX_ZIP_ENTRIES`), overlapping ranges refused as invalid. Then at most 200 columns in any sheet
  (`IMPORT_MAX_COLUMNS`) and 5,000 rows (`IMPORT_MAX_ROWS`). Constants: `packages/shared/src/imports/issues.ts`.
  Tests: `imports/workbook/read-workbook-limits.test.ts`, `apps/api/test/imports-upload.e2e-spec.ts` (the bomb and the
  201-column upload refused with no job).
- **Nothing stored.** The buffer is parsed and dropped; parsed cells live in `import_jobs.rows` under RLS.
- **Scope.** The import runs through `assertCanAccess` and the same service writes as the online routes.
- **Formula injection.** Writers emit typed string cells only (`imports/workbook/write-issues.ts:cellValue`);
  `apps/api/test/xlsx-formula-injection.test.ts` covers all four xlsx writers with `=HYPERLINK(...)`, `+`, `-`, `@`,
  tab and CR payloads. No `'` prefix, so the issue report round-trips.
- **Rate.** The `import` bucket, 20 per 10 minutes per user (`TenantRateLimit`, D-111).
- **The import tag (C24, M15 Task 4).** Every row an import writes (movements, items, categories, assets, plan lines)
  carries `importJobId`, a composite foreign key to its own company's job (D-014). It is set once at insert: the column
  UPDATE grants on movements, assets and plan_lines leave it out, and the `import_job_id_fixed` trigger refuses any
  change on all five tables, so a hand-made row cannot be tagged into a later undo (migration
  `20261215140100_m15_import_job_tags`; `apps/api/test/imports-upload.e2e-spec.ts` "importJobId cannot be updated by the
  app role"). The same migration grants `raseed_app` DELETE on `assets` for an asset import's undo (C23): RLS keeps it
  to the company's rows, and `asset_assignments`' foreign key keeps any asset ever assigned (`rls.e2e-spec.ts`,
  `assets.e2e-spec.ts`).
- **Undo (O1, D-121).** STORES_MANAGER only, within 7 x 24 h of the commit, on the `import` bucket, refused while
  read-only. Every delete, deactivation and void is filtered on `importJobId = job.id` and `companyId`
  (`imports/import-undo.service.ts`), so a hand-made row is never touched. All or nothing in the request transaction:
  the ledger kinds lock their ledgers first and refuse (409 `IMPORT_UNDO_UNSAFE`, every reason) a row corrected since,
  a return naming an imported issue, an open edit request, a late price, an archived project or any new negative
  position; the catalog kinds lock the tagged rows `FOR UPDATE` and refuse an item in use or an asset ever assigned.
  Tests: `apps/api/test/imports-undo.e2e-spec.ts` (each refusal writes nothing; hand-made rows survive; the
  lock-ordering race against a concurrent return, mutation-proven).

**Residual risk.**
- exceljs still builds the whole workbook in memory, from up to 50 MiB of XML; the heap cost of a worst-case sheet
  was not measured (D-112, Task 10 deferred minor).
- Every upload is inflated twice (counted, then by exceljs).
- A legitimate workbook past the caps has to be split.
- The other-writer fixtures (Excel, LibreOffice, Google Sheets zip shapes) are built by a test helper, not saved by
  those programs (D-112).

---

## 5. PDF rendering (Chromium, SSRF)

**Assets.** The API host's network position (Railway private network, cloud metadata at 169.254.169.254); the
Chromium process; tenant data inside the rendered report; render capacity shared by all tenants.

**Entry points.** `GET /reports/:id.pdf`, `GET /items/:itemId/card.pdf`, `GET /billing/invoices/:id.pdf` (MANAGEMENT,
M15, D-131); user text that reaches the template (item names, notes, supplier and company names, a payment reference).

**Threats.**

| STRIDE | Threat |
|---|---|
| I/E | SSRF: user text becomes an element (`<img>`, `<link>`, `<iframe>`) whose request reaches an internal service or the metadata address. |
| E | Script runs in the render page. |
| D | One tenant holds every render slot; a wedged Chromium. |
| I | A report holds data outside the caller's scope. |

**Controls.**
- **Escaping first.** `reports/pdf/report.template.ts:escapeHtml` and `renderReportHtml` escape every value
  (`report.template.test.ts`).
- **No script, no network.** `reports/pdf/browser-pool.ts:BrowserPool` renders in a context with
  `javaScriptEnabled: false` and `offline: true`, and a `page.route` that aborts every request but `data:` (D-033,
  D-115). Proof in real Chromium: `apps/api/test/pdf-ssrf.e2e-spec.ts` ("BrowserPool.render: no variant reaches the
  network, not even a TCP connection", 17 variants plus 4 nested in `data:` and `srcdoc` documents, a positive control,
  and an item named like an `<img>`). The mutation matrix showed each guard alone leaks something (route alone: a
  prefetch; offline alone: frames), so both stay.
- **Bounded work.** `PDF_TIMEOUT_MS` per render and `queueTimeoutMs` for a slot; a wedged browser is killed;
  `reports/report-limits.ts:REPORT_MAX_ROWS`; the render runs after the commit and holds no database connection
  (D-033).
- **Fair share (M14-i, D-111).** At most one render per company of the pool's two slots (`PdfLimits.perCompany`,
  `reports/pdf.renderer.ts:PdfRenderer.prepare` captures the company); the `export` bucket, 30 per 60 s per company.
- **Scope.** The `.pdf` routes call the same report service as the JSON route (D-030, D-031).
- **Chromium updates.** Dependabot proposes `playwright-core` minors and patches as one group;
  `apps/api/test/playwright-version.test.ts` keeps the Dockerfile's Chromium install equal to the package (D-115).

**Residual risk.**
- Rendering is in the request, not a job queue, and Chromium has no memory cap of its own beyond the service limit
  (D-111: accepted at this scale).
- Which guard covers which request shape is Chromium behaviour and may change with a Playwright bump; the SSRF spec is
  the alarm (D-115).
- A Dependabot Playwright PR needs a hand edit of the Dockerfile line before it merges (D-115).

---

## 6. Tenant MFA (TOTP)

**Assets.** Each enrolled user's TOTP secret (`user_mfa`, encrypted); recovery codes (stored as sha256);
`TENANT_MFA_KEY` (and `TENANT_MFA_KEY_PREVIOUS` during rotation); the second factor's guarantee that a password alone
cannot sign in.

**Entry points.** `POST /auth/login` (password step), `POST /auth/mfa/verify`, `/me/mfa/enroll/start`,
`/me/mfa/enroll/confirm`, `/me/mfa/disable`, `/me/mfa/recovery-codes`, `POST /users/:id/mfa/reset` (MANAGEMENT),
the `tenant:reset-mfa` CLI.

**Threats.**

| STRIDE | Threat |
|---|---|
| S | A stolen password signs in, or signs the real device out, without the code. |
| S | The MFA challenge token is used as a bearer token, or used twice; two parallel verifies both succeed. |
| S | A code is replayed in the same 30 s step; codes are guessed. |
| E | A stolen 15-minute access token enrols the attacker's authenticator, or turns MFA off. |
| I | Secrets or codes appear in logs; the pre-auth role reads secrets; a secret blob is copied to another user. |
| D | Losing `TENANT_MFA_KEY` locks every enrolled user out. |
| R | A reset of someone's authenticator is not traceable. |

**Controls (D-110).**
- **Password step writes nothing.** For an enrolled user `auth/auth.service.ts` answers 401 `MFA_REQUIRED` with a
  challenge and no session bump, device binding or cookie. Test: `apps/api/test/tenant-mfa.e2e-spec.ts` "the password
  step alone does not replace the other device's session".
- **Challenge.** `auth/token.service.ts:signMfa` / `verifyMfa`: audience `raseed-tenant-mfa`, `typ: 'mfa'`, 5 minutes;
  `verifyAccess` checks `typ` and audience positively, so a challenge is never access ("an MFA token is not a bearer
  token").
- **Single use.** `AuthService.verifyMfa` claims the TOTP step (or spends the recovery code) and binds the session in
  one transaction, compare-and-set on `sessionVersion` ("a challenge cannot be used twice", "two parallel verifies give
  exactly one 200"); the shared tail is `completeLogin`.
- **Codes.** `common/mfa/totp.ts:verifyTotp` (constant time, strictly later step), `auth/tenant-mfa.ts:claimTotpStep`,
  `common/mfa/recovery-codes.ts:consumeRecoveryCode` and `hashRecoveryCode`, `auth/tenant-mfa.ts:spendRecoveryCode`.
  Every code attempt spends the per-account budget (`auth/account-lock.service.ts:AccountLockService.reserveAttempt`,
  10 per 15 minutes, shared with passwords).
- **Step-up for changes.** `auth/mfa.service.ts:MfaService.enrollConfirm` and `disable` need the current password and a
  code (Task 7 fix round 1).
- **Secret at rest.** `common/mfa/mfa-crypto.ts:encryptSecret` / `decryptSecret`, AES-256-GCM, blob `v2.<kid>...`,
  the user id bound as additional data (`auth/tenant-mfa.ts:readTenantSecret`, `tenantMfaKeys`). `user_mfa` has no
  `raseed_auth` grant. Production refuses to boot without a valid `TENANT_MFA_KEY` that differs from
  `PLATFORM_MFA_KEY` (`config/env.ts:productionProblems`; `boot-guard.e2e-spec.ts`).
- **Recovery paths.** `users/users.controller.ts:resetMfa` (MANAGEMENT, never oneself, bumps the session, audited
  `USER_MFA_RESET`, emailed with `email/templates.ts:mfaResetEmail`); `apps/api/scripts/reset-tenant-mfa.ts` for the
  sole MANAGEMENT user, in a system tenant context. A forgot-password reset keeps TOTP ("a forgot-password reset keeps
  TOTP").
- **Logs.** `tenant-mfa.e2e-spec.ts` "logs": no secret, code, recovery code or token in any log line.
- **Web.** The challenge stays in component state (`apps/web/src/routes/Login.tsx`, `LoginMfaStep.tsx`); browser spec
  `e2e/tenant-mfa.spec.ts`, including "an enrolled user's device opens offline after sign-in".

**Residual risk.**
- **Optional.** Users who do not enrol stay password-only; MANAGEMENT gets a nudge (`apps/web/src/components/MfaNudgeBanner.tsx`),
  hidden for a phone-only trial (Task 8 deferred minor).
- Offline sign-in on an already trusted device asks no code (O1: by design; the device holds a snapshot only after a
  full online sign-in).
- Losing `TENANT_MFA_KEY` (not rotating it) makes every authenticator unreadable; users then need a recovery code or a
  reset (D-110). **`TENANT_MFA_KEY` must be set on Railway before the release.**
- A secret stored under an unknown key id answers a raw 500 and the user has no self-service way out (disable and
  regenerate need a code); a manager reset is the path (Task 7 deferred minor).
- The sole MANAGEMENT user who loses both phone and recovery codes needs the operator CLI.
- Platform admins: the platform verify token is still reusable for its 5 minutes (D-088; closed for tenants only).

---

## 7. Sign-in and sessions

**Assets.** Passwords (argon2id hashes); access tokens (15 minutes, memory only); the refresh cookie (30 days); the
single active device binding (`sessionVersion`, `activeDeviceId`); reset links; the audit trail of sign-ins.

**Entry points.** `POST /auth/login`, `/auth/signup`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`,
`/auth/reset-password`, `/auth/change-password`, `POST /users/:id/reset-password` (MANAGEMENT).

**Threats.**

| STRIDE | Threat |
|---|---|
| S | Password guessing per account or spread across accounts; credential stuffing. |
| I | The answer or its timing reveals whether an account exists. |
| S | A token is forged (`alg: none`, algorithm confusion, a token of another type or audience). |
| S | CSRF on the cookie-authenticated refresh and logout; a sibling subdomain plants a cookie. |
| I | Tokens or passwords stored in the browser or written to logs. |
| S | A stolen refresh cookie is reused. |
| R | Failed and locked sign-ins are not visible to the account's owner or manager. |
| D | An attacker who knows an email keeps the account locked. |

**Controls.**
- **Passwords.** `auth/password.service.ts:PasswordService`: argon2id at OWASP's minimum by default, env-tunable
  (`config/env.ts:argon2Params`, `ARGON2_MEMORY_KIB`), `needsRehash` upgrades at sign-in, one boot line logs the hash
  time (D-113); `dummyVerify` evens timing for unknown identifiers. Breached passwords refused on set
  (`auth/breached-password/`, D-089).
- **Generic answers.** One 401 `INVALID_CREDENTIALS` for unknown and wrong (`auth.e2e-spec.ts` "answers an unknown
  identifier exactly as it answers a wrong password"); the lock answers the same 429 for known and unknown identifiers.
- **Rate limits.** Per IP on the pre-auth routes (`auth/auth.throttle.ts:LOGIN_THROTTLER`, store
  `auth/pg-throttler.storage.ts:PgThrottlerStorage`, D-085); per account (`AccountLockService.reserveAttempt`, 10 per
  15 minutes, D-086); per user on every signed-in route (`common/user-throttler.guard.ts:UserThrottlerGuard`, D-111).
- **Lockout notice and audit (D-109).** `auth/account-lock.service.ts:AccountLockedException` marks the first refusal of
  a window; `auth/auth.service.ts:onAccountLocked` emails `accountLockedEmail` and writes `USER_LOGIN_LOCKED`;
  `loginRefused` writes `USER_LOGIN_FAILED` with IP and `auth/device-label.ts:deviceLabel`; both run in the background
  (`inBackground`) so timing does not separate known from unknown accounts. MANAGEMENT sees the last sign-in device
  (`users/users.service.ts:LAST_SIGN_IN_SELECT`).
- **Tokens (D-108).** `auth/token.service.ts`: HS256 pinned (`algorithms`), `TOKEN_ISSUER` / `TOKEN_AUDIENCE`, strict
  `typ` and `aud` in `verifyAccess`; separate access and refresh secrets of at least 32 characters, refused in
  production when they look like development values (D-058).
- **Cookie and CSRF (D-108).** `auth/refresh-cookie.ts:setRefreshCookies` writes `__Host-raseed_refresh` (Secure,
  HttpOnly, SameSite=Lax, Path=/, no Domain) where Secure; `readRefreshCookie` prefers it. `auth/same-origin-check.ts:assertSameOriginRequest`
  on refresh, logout and MFA verify: `Sec-Fetch-Site` decides; else `Origin` must be own-origin or in `CORS_ORIGINS`.
- **Single active device.** Login bumps `sessionVersion` and binds the device; `TenantSessionCheck.verify` answers
  `SESSION_REPLACED` on every request (D-005).
- **Nothing secret in the browser or logs.** Access token in React state only (`apps/web/src/auth/AuthProvider.tsx`;
  browser check in `e2e/auth-session.spec.ts`); `common/logging/pino-options.ts:buildPinoHttpOptions` redacts
  authorization, cookies and bodies; `common/errors/sentry-scrub.ts` drops headers and tokens.
- **Reset.** Links are 32 random bytes stored as sha256, 30 minutes, single use, and void older links; a reset bumps
  `sessionVersion` (`auth.service.ts`, D-074). A MANAGEMENT reset is audited (`users/users.service.ts:resetPassword`).
- **Phone identifiers.** `packages/shared/src/schemas/auth.ts:normalizeLoginIdentifier`, one rule for login and
  storage (D-113).

**Residual risk.**
- **No progressive delay** (M14-b): an attacker gets about 40 guesses an hour per account; the email tells the owner.
- Anyone who knows a user's email can lock the account for 15 minutes and trigger one email per window (D-086,
  D-109).
- **Refresh tokens are stateless** (D-005): an exfiltrated cookie works until the next login, logout or password
  change; there is no reuse detection.
- A browser that sends neither `Sec-Fetch-Site` nor `Origin` on a POST is protected by SameSite only (none in the
  browser floor, D-108). The own-origin rule behind Railway's edge is an owner check after the release.
- The refresh-token `iss`/`aud` leniency and the legacy cookie name `raseed_rt` stay until 2027-01-13 (D-108).
- argon2 stays at OWASP's minimum (about 20 ms on the workstation, below the checklist's 250-500 ms) until the owner
  raises the env; raising it opens a temporary enumeration-timing gap until each user signs in (D-113). Platform-admin
  hashes are not upgraded at sign-in (D-113).
- Failure and lock audit rows are best effort and may be lost if the process dies (D-109). The background lock audit
  can hold a second pool connection inside the caller's transaction (Task 7 deferred minor: pool sizing).
- The throttle store now serves every signed-in request through the auth pool; production's `AUTH_DATABASE_URL`
  `connection_limit` must be raised from 5 to 10 before the release, and a store failure fails closed (D-111).
- No CAPTCHA on signup (Ruling M11-b, D-090); one trial per mailbox and email verification are the controls.
- The private network hops (web to API, API to Postgres) are plain inside Railway's network; the API does not require
  `sslmode` (audit-10 item 23; production URLs not inspected).

## 8. Plan prices (effective-dated price list)

**Assets.** `plan_prices` (D-117): the price every quote, payment check and the public price list reads; the 30-day
notice a price rise owes each existing customer (`billing_notices.sentAt`); open invoices honoured at their quoted
price.

**Entry points.** Inserts by `raseed_platform` (the `billing:set-price` CLI); the owner connection (seed,
migrations, the runbook's SQL to cancel a scheduled rise, P-e); reads by `raseed_app` (`PlanPricesService`) and the
public `GET /public/plans`.

**Threats.**

| STRIDE | Threat |
|---|---|
| T | A price row is rewritten or deleted after customers were quoted or notified at it. |
| T | A deploy puts the code's prices back over the database's (the old upsert seed). |
| T | A rise reaches a customer without 30 days' notice: a failed sweep, or a lower row scheduled after an unnoticed rise. |
| E | The app or pre-auth role writes the price list. |
| R | A price change cannot be traced to who made it. |

**Controls.**
- **Grants.** `raseed_platform` holds SELECT and INSERT on `plan_prices` and nothing else on it; `raseed_app` SELECT;
  `raseed_auth` nothing (migration `20261215100000_m15_plan_prices`, its ACL-asserting DO-block). Tests:
  `apps/api/test/platform-role.e2e-spec.ts` "reads and inserts plan_prices … but never updates or deletes" and the
  ten-table catalog list; `apps/api/test/rls.e2e-spec.ts` "plan_prices has no RLS" (the app role's UPDATE and DELETE are
  refused).
- **Create-only seed.** `prisma/seed.ts:seedPlans` never updates (`apps/api/test/seed.e2e-spec.ts` "a re-seed leaves a
  CLI price row and the plans row untouched").
- **Notice cannot be shortened.** `billing/pricing.ts:resolvePriceDetailed` and `companyEffectiveFrom`: a rise judged
  against what the company pays reaches an existing company only from `max(effectiveFrom, sentAt + 30 d)`, and never
  without a sent notice (`pricing.test.ts`). `raseed_platform` holds nothing on `billing_notices`, so the CLI cannot
  mark a notice sent.
- **Quotes honoured.** `billing/billing.service.ts:subscriptionRequired` and `addOnPrices` (`billing.e2e-spec.ts`
  "effective-dated prices").
- **Traceability.** `plan_prices.createdBy` (`cli:<operator>`, `--by` or the OS user); the CLI's platform audit row
  `PLAN_PRICE_SCHEDULED` (null admin id, `details.via = 'cli'`, the plan, start instant and every price;
  `plan-prices-cli.e2e-spec.ts` "writes one PLAN_PRICE_SCHEDULED platform audit row").
- **CLI checks (`scripts/set-plan-price.ts`).** Refuses a past date, a rise dated under 30 Nairobi days ahead, annual
  not 10 x monthly, a duplicate plan and date, and any new row while a future-dated row for the plan exists, so one
  mistyped command cannot stack rows or shorten a notice (same test file). Both inserts go through
  `PlatformDirectoryService` (cross-tenant calls 21 and 22), the only `unsafeCrossTenantPlatform` consumer.

**Residual risk.**
- Whoever holds the owner URL can rewrite or delete price rows (by design: the runbook cancels a scheduled rise that
  way, P-e). A cancelled row's notices lose their `planPriceId` (ON DELETE SET NULL).
- The CLI runs on the operator's machine with the platform URL. A stolen platform URL can insert price rows directly,
  bypassing the CLI's checks: a decrease applies at once, and a rise still needs a sent notice for each company
  created before the later of its `effectiveFrom` and its `createdAt`.
  The row's `createdAt` is not the caller's: for every role that is not a member of the table's owner role, the
  `plan_prices_created_now` trigger stamps it with the server's `now()` (M15 Task 3, D-117). A raw insert can set a
  past `effectiveFrom` (no constraint refuses it; only the CLI does), but the exemption uses the later of the two
  (FR-I1, re-review N1), so a back-dated rise still owes every company created before the insert its 30-day notice
  and prices none of them at once. The platform audit trail does not see a raw insert.
- A notice with zero recipients counts as sent (P-g, owner to confirm).

---

## 9. Scheduled jobs (the job route)

Added in M15 Task 6 (O2, C17, A1, D-122).

**Assets.** `JOBS_TOKEN` (the job realm's only credential); every company's ledger, read company by company; the
integrity alerts themselves (a reconciliation that is silenced or faked hides drift).

**Entry points.** `POST /jobs/:job` (`jobs/jobs.controller.ts:JobsController`), called by the `backup` cron service
(`docker/ops/backup.sh` `run_jobs`) over Railway's private network at `http://api.railway.internal:3000`. The public
web service never forwards it: `apps/web/Caddyfile` answers `/api/jobs` and `/api/jobs/*` with a plain 404 before
`/api/*` is proxied (checked against Caddy 2.11.9 in M15 Task 6, case and `..` variants included). The API has no
public domain of its own (`docs/DEPLOY-RAILWAY.md`). `paystack-reconcile` (Task 8, D-124) makes the route's one
outbound call: `GET https://api.paystack.co/transaction?from&to&perPage=100&page=n` with the API's own Paystack secret,
from the API (the cron never holds the key).

**Threats.**

| STRIDE | Threat |
|---|---|
| S | Anyone who reaches the route runs jobs, or a tenant session is accepted in place of the token. |
| I | The token leaks through a log line, an error body, the cron's output or a process listing. |
| I | A timing difference reveals the token's length or a prefix. |
| E | A job reads or writes outside the company it is running, or under a role with more reach than the app's. |
| T | A reconciliation "repairs" a ledger and destroys the evidence of what went wrong. |
| D | The route is called in a loop, or one company's run holds a connection or locks for too long. |
| R | A finding cannot be traced to the company and ledger it is about. |
| T/D | Paystack's list is unreachable, partial or forged in transit, so money taken reads as reconciled (or a flood of false findings). |
| I | The list's contents (another integration's references, amounts) leak into logs or Sentry, or one company's payments into another's findings. |
| I | The metrics rollup (M18) copies business values, names or a cancellation note into rows the platform role can read across tenants. |

**Controls.**
- **The token, and nothing else.** `jobs/jobs-token.guard.ts:JobsTokenGuard`: `JOBS_TOKEN` unset → 404 `NOT_FOUND`
  (the route looks absent; no boot guard, A1); a missing, malformed or wrong `Authorization: Bearer` → 401
  `UNAUTHENTICATED`, before the job name or body is parsed. The route is `@Public()` to the tenant guard, so a tenant
  access token is just a wrong token (`apps/api/test/jobs.e2e-spec.ts` "unset JOBS_TOKEN → 404", "wrong token → 401,
  same length and different length", "a tenant request is never charged / no tenant session needed").
- **Timing.** `crypto.timingSafeEqual` over the SHA-256 digests of the sent and the expected token: equal-length
  buffers whatever is sent, so a refusal's time depends on neither the length nor the content.
- **No secret in a log.** The guard puts nothing from the header in the exception; the request log never carries
  headers (`common/logging/pino-options.ts`, whitelist plus `redact`); the e2e test asserts neither the token nor a
  wrong one is in the captured log. `backup.sh` hands the token to curl on stdin (`-H @-`), so it is not in a process
  listing, turns xtrace off around the jobs, and `scripts/ops-job-test.sh` step 8 asserts the token is never in the
  script's output.
- **Tenancy.** Each company runs in its own `runInTenant(systemTenantContext(companyId, requestId))` (60 s
  transaction, `JOB_COMPANY_TIMEOUT_MS`), as `raseed_app` under RLS, the webhook's pattern (section 3). The only
  cross-tenant read is the company id list, `platform/platform-directory.service.ts:listCompanyIdsAfter` (cross-tenant
  call 23 of 27: ids only, keyset by id; call 24 is the Paystack job's reference owners, below). `JOBS_SKIP_COMPANY_IDS` passes over the synthetic tenant (P-c).
- **Alert, never fix (C7).** `jobs/ledger-reconcile.ts:LedgerReconcileJob` reads through `ValuationService.readLedgers`
  and the pure `replay`, never `recompute`; a mismatch is a log line naming company, project, item and field plus a
  `LedgerMismatchError` Sentry event per company per run (ids and counts only; at most 200 log lines), sent after the
  company's transaction commits. The e2e test "an item_balances row corrupted by the owner connection is reported,
  names the ledger, and is left as it was" proves nothing is written. It takes item locks (`ValuationService.lockItems`)
  only to re-check at most 50 items that showed a finding, waiting at most 3 s for each batch (`lock_timeout`), at the
  end of that company's transaction.
- **Bounded work.** At most 25 companies per call and no new company after 20 s (`JOB_LIMITS`); the cron makes at
  most 200 calls per job with a 120 s timeout each, stops a job whose cursor does not advance, and starts no call
  after the step's 45-minute deadline. `@SkipThrottle` for the
  tenant buckets (no tenant is charged for the cron's work); the token is the limit.
- **The Paystack list (Task 8, D-124).** `jobs/paystack-reconcile.ts:PaystackReconcileJob.prepare` reads it once per
  call through `PaystackPaymentProvider.listTransactions` over HTTPS to the fixed base URL (10 s timeout per page, at
  most 50 pages, bearer key never logged). Any failure on any page (transport, timeout, 5xx, 429, a refused key, an
  unreadable body or `meta`) is 503 `PAYMENT_PROVIDER_UNAVAILABLE` out of the whole call before a company runs, so the
  cron's reconcile heartbeat gets `/fail`; a partial list is never compared (`apps/api/test/jobs.e2e-spec.ts` "a
  provider outage makes the job call 503 and the cron pings /fail"; `scripts/ops-job-test.sh` step 8
  `jobs-paystackdown`). The comparison only alerts; it never pays, voids or writes (the e2e snapshots both companies,
  `payment_events` and `platform_audit_logs`). Which company a reference belongs to is read under RLS in that company's
  transaction; the cross-tenant reads are `PlatformDirectoryService.findAttemptOwners` (cross-tenant call 24 of 27:
  reference to company id, nothing else), used only to tell references no company owns (`UNKNOWN_REFERENCE`, reported
  with no company), and `listUnappliedResolutions` (call 26: the company's own `PAYMENT_UNAPPLIED_RESOLVED` markers in
  `platform_audit_logs`, which `raseed_app` cannot read), so a resolved unapplied payment is neither counted nor listed
  (M16, M15 ruling 36). Log lines and the one Sentry event per company carry ids, references and kinds, never an amount.
- **The billing sweep sends only what O6 allows (Task 9, D-125).** `jobs/billing-sweep.ts:BillingSweepJob` reserves
  each email in `billing_notices` (`BillingNoticesService.reserve`: `INSERT … ON CONFLICT DO NOTHING RETURNING id` in
  the company's transaction, RLS) before it is sent, so any number of calls or concurrent runs send a reminder once:
  at most one capped reminder per company per company-zone day (the partial unique index), a price notice once per
  price row, a receipt once per payment (`apps/api/test/billing-sweep.e2e-spec.ts` "two concurrent runs send each
  email once", "the cap: …"). Emails go out after the commit, outside any transaction, only to the company's own
  active MANAGEMENT users with an email (read under RLS in that company's transaction), with no link and no amount in
  a grace or read-only subject; log lines carry the company id, notice id and kind, never an address. A rise's 30 days
  count from the stamped `sentAt` only, so a failed or skipped send slides the rise and never shortens notice (A4).
- **The terms notice sends once per company and version (M17, O2, M17-l).** `jobs/terms-notice.ts:TermsNoticeJob`
  does nothing while no Terms version is published (`LegalVersionsProvider.current()` null, as shipped) or before its
  `termsNoticeFrom`; then it reserves one `billing_notices` row per company (kind `TERMS_CHANGE`, keyed by the version,
  exempt from the daily cap) in the company's transaction under RLS, passing over a CANCELLED company and one that
  already accepted the version, and retries only its own unsent row. The email goes to the company's own active
  MANAGEMENT users after the commit, with no link (`apps/api/test/terms-notice.e2e-spec.ts`). The `backup` cron calls
  it on every run, after `billing-sweep` (`docker/ops/backup.sh` `run_jobs`, `scripts/ops-job-test.sh` step 8). Two
  overlapping runs can re-send an unsent row more than an hour old, as for the sweep's exempt notices below.
- **The cancellation email is sent once per committed cancel (M18, D-168, M18-g).** `POST /billing/cancel` reads the
  company's own active MANAGEMENT users with an email under RLS in the request's transaction and answers an
  `AfterCommitEffect`; `AfterCommitInterceptor` sends only after that transaction committed, so a refused, rolled-back
  or deadlock-retried cancel never sends twice or early. No link, no amount, no support address; log lines and the
  Sentry event carry the company and user ids and the error class, never an address. The cancel's optional note (free
  text, at most 300 characters) is stored only in the append-only audit row and is never emailed or logged.
- **The metrics rollup carries counts, enums, dates, a plan id and a refunded-KES sum; never free text (M18 Task 7, D-170; O1, M18-a, M18-c).** `jobs/metrics-rollup.ts:MetricsRollupJob`
  runs per company in its own `runInTenant(systemTenantContext(…))` as `raseed_app` under RLS, like every job, and
  upserts two tenant tables: `company_activity_weeks` (per company-zone week: counts, the resolved subscription status,
  plan id and interval, extra seats, refunded KES and a cancel reason CODE) and `company_milestones` (four dates). It
  reads movements, users' current role, projects, `payment_refunds` and the audit rows' `action`, `entity`, `entityId`,
  `requestId` and, for SUBSCRIPTION_CANCELLED only, `after->>'reason'`; it never reads a note, a name, a quantity or a
  price, and a stored reason outside CANCEL_REASONS becomes null (a CHECK on the column refuses free text). It writes
  nothing else, sends nothing and logs nothing per company. `raseed_platform` reads the two tables across tenants
  through `platform_directory` FOR SELECT policies and a table-wide SELECT (every column is a count, an enum, a date, a plan id or a refunded-KES sum; never free text),
  as it reads `companies`; it still cannot read movements, users or audit rows, and it writes neither table.
  `raseed_app` has SELECT, INSERT and UPDATE on them (no DELETE: rows go with the company). The migration asserts the
  ACLs. Tests: `apps/api/test/metrics-rollup.e2e-spec.ts` ("catalog: each table holds exactly its count, enum and date
  columns", "cancelReason: the reason code from the SUBSCRIPTION_CANCELLED row, never the note", "JOBS_SKIP_COMPANY_IDS:
  the synthetic tenant gets no rows"), `platform-role.e2e-spec.ts` (thirteen tables; reads both, writes neither),
  `rls.e2e-spec.ts` "M18 metrics rollups". The cron calls it on the 00 UTC run, last (`docker/ops/backup.sh`).
- **The platform metrics answer totals only (M18 Task 8, D-172).** `GET /platform/metrics` is behind
  `@PlatformAuth()` (a tenant token is 401) and reads through four new `PlatformDirectoryService` calls (31 to 34 of
  34): companies' id, `createdAt` and `timezone` (never the name), `company_milestones`, the ids of companies with a
  PAID SUBSCRIPTION invoice (never an amount), and `company_activity_weeks`, plus the price list (call 21). The answer
  (`platformMetricsSchema`, strict) is weekly counts, codes and ratios, with no company id or name and no user. They are
  aggregates; with one reporting company they equal its figures (MRR included). `JOBS_SKIP_COMPANY_IDS` is left out of every number. Viewing it writes no platform audit row (it
  shows no company's detail). Tests: `apps/api/test/platform-metrics.e2e-spec.ts` ("carries counts and codes only",
  "is the platform realm only", the skip and its control), `src/platform/platform-metrics.test.ts`.
- **The backup is never at stake.** The jobs run after the backup's heartbeat, report to their own heartbeat
  (`RECONCILE_HEARTBEAT_URL`), and `backup.sh` exits 0 whatever they do (`scripts/ops-job-test.sh` step 8, Review
  Focus 2).

**Residual risk.**
- The token is a long-lived shared secret held by two services; rotation is setting a new value on both and
  redeploying (`docs/runbooks/monitoring.md` "Scheduled jobs"). Anyone inside the Railway project's private network
  who holds it can run the jobs; they read and alert, and Task 9's sweep sends only the emails O6 allows.
- The Caddy block is defence in depth: a future public domain on the `api` service would expose the route to the
  internet, still behind the token.
- A company whose run throws is reported and counted as a finding, and the run goes on; the same failure recurs every
  run until fixed, visible as a `/fail` on the reconcile heartbeat.
- A reference is written to a log line or the Sentry event only when it is plain (`^[A-Za-z0-9._=-]{1,100}$`, else
  `<invalid len=N>`, fix round 1), and `UNKNOWN_REFERENCE` is raised only for Raseed's own `rsd_<invoice>_<n>` format;
  another integration's references are only counted. A plain foreign reference on a company's own attempt cannot
  occur (attempts are only ever `rsd_…`). Amounts, names and phone numbers are never written.
- Two billing sweeps running at the same time can both re-send an exempt notice (price notice, receipt) whose first
  send failed over an hour earlier: raseed_app can update only `sentAt` and `recipients`, so a retry cannot be claimed
  (D-125). Fresh reservations are exactly-once. A billing email goes through the configured provider (Resend) to the
  addresses the company's managers entered; a wrong address there receives the company's billing dates and amounts.

---

## 10. Tenant deletion (the tenant:delete CLI)

Added in M16 Task 3 (audit-15 L23, L55; owner ruling O1; rulings M16-c, M16-d, M16-e, M16-f).

**Assets.** Every row of one company (the cascade from `companies` reaches every `TENANT_MODELS` table); the other
companies; Raseed's own billing records for the company (`invoices`, `payments`); the deletion's trail
(`COMPANY_DELETED` and the owner's out-of-database register).

**Entry points.** `apps/api/scripts/tenant-delete.ts`, run by an operator inside the api container (`railway ssh`):
`list` (the platform role, through `PlatformDirectoryService.listCompanies`, cross-tenant call 4), `billing-export`,
the dry run and `--execute` (the owner role, `MIGRATION_DATABASE_URL`).

**Threats.**

| STRIDE | Threat |
|---|---|
| T | A mistyped id or a careless run deletes a paying company, another company, or the monitoring tenant. |
| E | The deletion runs with more reach than one company (a superuser, or the owner without a company setting). |
| T | A payment lands between the check and the delete, and a company that just paid is deleted. |
| T | Part of a company survives (a new tenant table outside the cascade), or the audit row is written without the delete. |
| R | A deletion leaves no trace, or a restore brings the company back unnoticed. |
| I | The audit row or the register carries the company's or its users' names. |

**Controls.**
- **Rules before anything (O1, M16-f).** `scripts/tenant-delete.ts:retentionVerdict` on `resolveSubscription` (the
  API's own status logic): CANCELLED 12 months, formerly paying READ_ONLY 90 days + 12 months, never-paid trial 6
  months; fail closed on a missing date, and a stored ACTIVE or GRACE row without a period end is never "never paid".
  A cancellation's 12 months count from the later of `cancelledAt` and the prepaid period's end. An export requested
  and not served refuses `--execute` even with `--export-offered`. `--execute` also needs `--billing-saved`, and `--export-offered` unless the
  export was used; `JOBS_SKIP_COMPANY_IDS` is refused. Tests: `scripts/tenant-delete.test.ts`;
  `apps/api/test/tenant-delete.e2e-spec.ts` "refuses ACTIVE, GRACE, recently lapsed and an unknown id …", "refuses
  without --billing-saved, … each guard alone".
- **One company, owner role, no superuser (M16-e).** `tenant-delete.ts:inCompany` opens one owner transaction and sets
  `app.current_company_id` with `set_config(..., true)`. The owner is NOBYPASSRLS and every tenant table is FORCE RLS,
  so it can see and delete only that company; the cascade runs as referential actions, which reach every table.
  Tests: "the CLI connects as raseed_owner, neither superuser nor BYPASSRLS", "M16-e control: … 0 rows without
  app.current_company_id and 1 with it", and "--execute as the owner empties every TENANT_MODELS table for A; B, plans,
  plan_prices and payment_events are unchanged" (seeded with a row in every `TENANT_MODELS` table, checked from the list,
  so a new table fails until covered).
- **No race with a payment.** `executeDeletion` locks the company row `FOR UPDATE` (waits for
  `EntitlementsService.lockCompany` and any payment in flight) and re-checks the rules inside the transaction. Test:
  "the company lock: a payment in flight holds --execute, which then re-reads the subscription and refuses".
- **All or nothing.** `DELETE FROM companies` must match exactly 1 row; every tenant table must then hold 0 rows for the
  company; the `COMPANY_DELETED` platform audit row is inserted in the same transaction by the owner (the table's
  owner; the m10 migration revokes only from PUBLIC and the three request roles). Any failure rolls everything back.
- **Trail without personal data.** The audit row's `details` are the rule, dates, flags, row counts and the database
  role that ran it (`dbRole`, asserted `raseed_owner` on the spawned CLI); the register
  line is ids, dates and flags (test: "… no company, user or person name"). `docs/runbooks/restore.md` re-applies the
  register after any restore with `--reapply-register`, which skips only the retention, export and billing checks
  (the skip list, the setting, the 1-row delete and the audit row, `reapplied: true`, stay; test: "--reapply-register
  deletes a restored company whatever its state, but never a skip-listed one").
- **Nothing on the container's disk (M16-c).** `billing-export` streams JSON to stdout; the CLI writes no file.
- **The billing export is recorded (M19, D-181).** Before the JSON reaches stdout, `billing-export` writes a
  `BILLING_EXPORT_SERVED` platform audit row (company id, counts of invoices, payments and refunds; no name) through
  `PlatformDirectoryService.recordPlatformAuditStrict` on `raseed_platform`, which this command now also connects as
  (its insert-only grant on `platform_audit_logs`; the read stays the owner's). A failed write prints nothing on stdout
  and exits 1 (test: "Review Focus 5: a failed audit write rejects and nothing reaches stdout"). `privacy:user-export`
  (`PERSONAL_DATA_EXPORTED`, ids only), `platform:create-admin` (`PLATFORM_ADMIN_CREATED`) and `valuation:recompute
  --execute` (`VALUATION_RECOMPUTED`, counts) write the same way.

**Residual risk.**
- **Counsel hold.** Whether Raseed must keep its own invoices and payments in the database is open (audit-15 question
  4). The runbook and the CLI's help say no production `--execute` until counsel answers; the CLI does not enforce it.
- The operator's `--export-offered` and `--billing-saved` are declarations the CLI cannot check.
- `--reapply-register` deletes any company not on the skip list, whatever its state (by ruling: a restore re-apply
  must never be refused). Misused with a wrong id it deletes a live company; its audit row is marked `reapplied` with
  the date given, and the runbook allows it only for a line in the owner's register.
- Whoever holds the owner URL can delete a company by hand without the CLI's checks or its audit row (the owner role
  is the migration role; that has always been so).
- Copies outside the database age out on their own schedule: backups up to 400 days, Railway logs and Sentry by plan,
  Resend and Paystack by theirs, tenants' phones at the next sign-out (`docs/runbooks/tenant-deletion.md`).
- No signup-email tombstone (M16-d): a deleted mailbox can start a new trial.

## 11. Privacy requests (the privacy:user-export and privacy:anonymise-user CLIs)

Added in M16 Task 4 (audit-15 L24, L25; owner ruling O4; ruling M16-c).

**Assets.** One person's data across the tenant tables (the `users` row, its secrets and link digests, the audit rows
and records that name them); the other users and companies; the integrity of the ledger and the audit trail, which keep
the person's id; the last manager of a company.

**Entry points.** `apps/api/scripts/privacy-user-export.ts` and `apps/api/scripts/privacy-anonymise-user.ts`, run by an
operator inside the api container (`railway ssh`), after the routing and identity check in
`docs/runbooks/privacy-requests.md`. Both find the user's company by paging company ids through
`PlatformDirectoryService.listCompanyIdsAfter` (cross-tenant call 23, ids only) and asking each company inside
`runInTenant(systemTenantContext(companyId))` as the app role; no new cross-tenant call site.

**Threats.**

| STRIDE | Threat |
|---|---|
| S | Someone posing as a user or a manager obtains a person's export, or has a colleague erased. |
| I | The export carries a password hash, a TOTP secret, a recovery or link digest, another user's data, or another company's rows. |
| I | The export lands on the container's disk, or its stdout is mixed with log lines and the file is passed on broken. |
| T | A de-identification leaves a company without an active manager, or two run at once and both pass the check. |
| T | De-identification half-applies (the name cleared, the links or the authenticator kept), or reaches beyond one company. |
| E | The de-identified account still signs in or refreshes a session. |
| R | A de-identification leaves no trace, or the trace keeps the identity it removed. |

**Controls.**
- **Process before tooling (O4).** Requests go to the company's managers first; the runbook's identity check comes
  before any command; exports go only to the verified address. The CLIs cannot check this.
- **Export allowlist.** `privacy-user-export.ts:tenantUserData` selects named columns per table and never spreads a
  row: no `passwordHash`, `sessionVersion`, `activeDeviceId`, `tokenHash`, TOTP secrets or recovery hashes; `before` and
  `after` only on audit rows about the user; no ip or device on a row another user made. Reads run as the app role in the user's company only. Test:
  `apps/api/test/privacy-cli.e2e-spec.ts` "streams only that user's rows …" (decoy secrets and digests for the user, a
  colleague and another company; `$argon2` absent; record ids equal to the database's) and "a platform admin: …".
- **Nothing on disk, clean stdout (M16-c).** The export writes JSON to stdout only; `logToStderr` sends Nest's log
  lines (the PrismaService boot line) to stderr. Test: the spawned CLI's stdout passes `JSON.parse`.
- **One company, all or nothing.** `privacy-anonymise-user.ts:anonymiseUser` runs in one owner transaction through
  `tenant-delete.ts:inCompany` (`app.current_company_id` set; the owner is NOBYPASSRLS, every table FORCE RLS). The
  owner role is needed because the app role has no DELETE on `password_reset_tokens` or `email_verification_tokens`
  (migrations m8_password_reset_tokens, m11_email_verification). Every query also names the company. The CLI prints
  its database role (`current_user`), asserted `raseed_owner` on the spawned run, and the other company's snapshot is
  unchanged (test "Review Focus 2: …").
- **The last manager stays.** The company row is locked `FOR NO KEY UPDATE` (the lock `UsersService.update` takes)
  before the count; a company in use (resolved TRIALING, ACTIVE or GRACE) never loses its last active MANAGEMENT user,
  a READ_ONLY one only with `--company-deleted-next`. Tests: "refuses the signup owner … and the last active
  MANAGEMENT …", "the company lock: two managers anonymised at once …" (red with the lock removed).
- **Sessions end.** Email and phone are cleared (no sign-in identifier left), the password hash is replaced,
  `sessionVersion` moves, `active=false`, the authenticator and links are deleted. Test: login and refresh 200 before,
  401 after.
- **Trail without the identity.** `USER_ANONYMISED` (tenant audit) with no actor and `after: { name: <placeholder>,
  via: 'cli' }`, no old value; a second run is refused because that row exists.

**In-app correction (M16 Task 5, audit-15 L25, ruling M16-h).** MANAGEMENT corrects ANOTHER user's email or phone
through `PATCH /users/:id` (`users/users.service.ts:UsersService.update`, a `@ManualTenantTransaction` route). Threat: a
manager, or a stolen manager session, points a colleague's sign-in at a mailbox it controls. Controls:
- never one's own (403 `SELF_CHANGE`; the route asks for no password, so a stolen session cannot redirect its own account
  and finish the takeover through forgot-password);
- the old address is told (`email/templates.ts:emailChangedNoticeEmail`, naming the company, never the new address), the
  new one gets a fresh verification link (`AuthService.prepareEmailChangeMail`), both sent only after the commit;
- `emailVerifiedAt` clears, and every open reset and verification link of the user is spent;
- M17 (M17-k, carry E2): the user's `sessionVersion` moves, so every session of theirs ends (their old token is
  `SESSION_REPLACED`) and the manager is told they must sign in again (`reauthRequired`);
- M17 (M17-k, carry E3): the change has committed before the emails are built, so a fault building or sending them is
  logged by its error class only (never the message, which may quote an address) and the saved change still answers 200;
- throwaway domains are refused (`DISPOSABLE_EMAIL`), collisions are the plain `EMAIL_TAKEN` / `PHONE_TAKEN` whichever
  company holds the contact, and `USER_UPDATED` names the field (`contactChanged`), never the value;
- `companies.signupEmailKey` never changes (D-095).
Tests: `apps/api/test/users.e2e-spec.ts` "contact correction (M16 Task 5)". Residual: the notice is the only signal to
the old mailbox's owner, and the sends are not rate-limited (deliberate, ruling M17-k carry E1: MANAGEMENT only, each
change audited).

**Operator correction (M17-g, `scripts/tenant-correct-email.ts`).** For the company whose only active MANAGEMENT user
cannot correct their own contact (SELF_CHANGE). Threat: an operator, or someone who talks the operator round, redirects
an owner's sign-in. Controls: the operator's identity check is the runbook's (privacy-requests.md), the tool trusts its
arguments; it runs as the app role under RLS in one transaction under the company lock; it refuses when another active
MANAGEMENT user exists (the in-app route, with its notice and audit, is then the way), for an inactive or de-identified
user (`isDeIdentified`), a disposable domain, or any collision (the unique index, found even in the dry run, which
rolls back); the effects are the in-app change's (verification cleared, `sessionVersion` moved, reset links spent,
verification link to the new address and notice to the old one after the commit); the audit row has a null actor and
`via: 'cli'`, and never the address; `signupEmailKey` is untouched (D-095). Tests:
`apps/api/test/tenant-correct-email-cli.e2e-spec.ts`. Residual: the audit row cannot say which operator ran it (the
request log does), and an operator with database access can do the same in SQL.

**Residual risk.**
- Earlier audit rows keep the names and addresses they recorded (`before`/`after`); rewriting them waits for counsel
  (audit-15 question 6). Free text typed by other users is not touched.
- The signup owner's address stays in `companies.signupEmailKey` until the company is deleted. The CLI recognises the
  signup owner by the key or as the company's earliest-created user (`privacy-anonymise-user.ts:isSignupOwner`, which
  survives an address change and a demotion), and with `--company-deleted-next` prints that the key remains until
  `tenant:delete` runs.
- Whoever holds the owner URL can change a user by hand without the CLI's checks or its audit row (as in section 10).
- Finding the company asks every company in turn: one short transaction per company, acceptable for an operator CLI at
  today's size.
- **A de-identified row is not brought back (M16 final review M1, refused since M17, ruling M17-i).** A manager's
  PATCH with an email, phone, name or `active: true`, `POST /users/:id/reactivate` and `POST /users/:id/reset-password`
  on `Former user #<n>` are refused with 409 `USER_DE_IDENTIFIED` before anything is written, so the row cannot become a
  new person's live account carrying the erased person's history. The test is the CLI's own: a `USER_ANONYMISED` audit
  row names the user (`apps/api/src/users/de-identified.ts` `isDeIdentified`, one indexed lookup; no column). A role,
  home project or language change and a deactivation stay allowed (harmless). `GET /users` marks the row
  `deIdentified`, and the Users screen offers neither the contact fields nor Reactivate on it; the server decides
  (`apps/api/test/users.e2e-spec.ts` "a de-identified user", red with each refused field's check removed). To give the
  person access again, a manager creates a new user. Residual: a row reused before M17 is refused the same way (it is
  still named by its audit row), so its new person can no longer be given a temporary password or a corrected contact
  there; the manager creates a new user for them.

## 12. The in-app problem report (Help & support)

Added in M18 Task 10 (owner answers O3 and Q4, ruling M18-e, D-167). No new realm, route, outbound call or secret: the
dialog reads only what the page already holds, and the user sends the report themselves.

**What it is.** `apps/web/src/components/SupportDialog.tsx`, from the sidebar and drawer foot and from every sign-in
screen (`AuthScreen`), signed out and offline too. "Report a problem" shows a plain-text block
(`apps/web/src/support/diagnostic.ts:buildDiagnostic`) that the user copies or opens in their own mail app
(`mailto:`). WhatsApp, when its number is set, is a bare `https://wa.me/<digits>` link with no prefilled text (D-147).
The address and number are build-time values (`VITE_SUPPORT_EMAIL`, `VITE_SUPPORT_WHATSAPP`), public by design;
`apps/web/src/support/supportConfig.ts:readSupportConfig` drops a malformed one, so a value cannot add a recipient or a
header to the `mailto:` link. The links are navigations, so the CSP is unchanged.

**The help centre (M26 Task 2).** `/help` and `/help/:slug` are public and not indexed (D-177). The articles are static
Markdown in the bundle (`apps/web/src/help/content`), rendered by `Markdown` as text; the page calls no API and holds no
user data.

**What the block holds.** The release, the time, the user id and company id, the role, the language, the online state,
the queued-entry count, the last sync failure's code (`other` unless it has a code's shape), and the last 5 API request ids
(`apps/web/src/api/client.ts:recentRequestIds`, UUID-shaped values only, from every answer including a 401). It never
holds an access token, a cookie, a name, an email, a phone, a password or a request or response body: each field is
picked by name, and nothing is spread. Tests: `apps/web/src/support/diagnostic.test.ts` (a session holding decoys of
each, and a real 401 through `apiFetch` with a bearer), `apps/web/src/components/SupportDialog.test.tsx`.

**Residual risk.**
- The ids let support find the user's server log lines; that is the point. A deliberate sign-out clears them
  (`client.ts:clearRecentRequestIds`, from `AuthProvider` `logout`; test "a deliberate sign-out clears the request
  ids …" in `AuthProvider.test.tsx`). So do a tenant session accepted for another user in the same page load
  (`AuthProvider` `acceptAs`; test "a refresh that adopts …") and the platform console's Sign out
  (`platformClient.ts:signOutPlatform`; test "Sign out clears the request ids …" in `PlatformApp.test.tsx`). A session
  the server ended (a 401) keeps them, so the 401 can be quoted: a report made on that page by the next person on a
  shared device, before another tenant user signs in, can quote the previous user's last requests (ids only, read by
  Raseed's own support).
- What the user types around the block, and whatever they send on WhatsApp, is theirs to choose; the dialog asks them
  not to send passwords or company records there.

## 13. Subscription override (the billing:override CLI)

Added in M19 Task 4 (HANDOVER item 15, checklist 24 "plan override, extend trial"; rulings M19-e, M19-f; D-180). No
new realm, route, outbound call or secret, and no new cross-tenant call site.

**Assets.** A company's subscription row (status, plan, trial end, period end, grace end, scheduled cancel); its open
invoices; the money paths that read the row (renewal pricing, `billing:refund`, the trial-to-paid metric); the tenant
and platform audit trails.

**Entry points.** `apps/api/scripts/billing-override.ts` (`pnpm --filter @raseed/api billing:override`, in the image
`node dist/scripts/billing-override.js`), run by an operator with production database access after the checks in
`docs/runbooks/subscription-override.md`. It runs as the app role (`raseed_app`, under RLS) inside
`runInTenant(systemTenantContext(companyId))`, and writes its platform row through
`PlatformDirectoryService.recordPlatformAuditStrict` (cross-tenant call 10, insert only).

**Threats.**

| STRIDE | Threat |
|---|---|
| E | An operator grants paid time with no payment, or revives a cancelled company, bypassing the payment path. |
| T | The override races a payment, a cancel or a plan change and one of them is lost, or a downgrade lands over usage that does not fit. |
| T | Granted time is later refunded as if paid, or changes the next renewal's price basis. |
| R | An override leaves no trace, or a trace only the operator can read. |
| I | The reason names a person, and the append-only audit keeps it for good; or the tenant's managers read the operator's note. |

**Controls.**
- **Rules before any write (`planOverride`, pure, `apps/api/scripts/billing-override.test.ts`).** A company stored or
  resolved CANCELLED (a scheduled cancel past its date included) is refused: reactivation is a recorded payment. A trial
  only for a never-paid company, at most 90 days ahead; a period end only for a paid company, at most 400 days ahead,
  never earlier than the current end without `--allow-shorten` and never at or before the last paid period's start; a
  revival from READ_ONLY resets the export flags as a paid renewal does; a plan must differ and must fit. A refusal writes
  nothing, in a dry run as well; the dry run is the default.
- **The company lock.** `EntitlementsService.lockCompany()` (FOR NO KEY UPDATE, as every billing write takes it) before
  the read; `downgradeFit` under the same lock; the update is a compare-and-set on the columns read, so a concurrent
  write refuses the run instead of being overwritten.
- **Not a payment (M19-e).** No invoice, payment or SUBSCRIPTION_RENEWED row is written. `billing:refund` counts a
  period's unused months only to its paid end (`paidUntil` in `scripts/billing-refund.ts`), so granted time is never
  offered back (`apps/api/test/billing-override-cli.e2e-spec.ts` "refund after --period-ends"). Open invoices are voided
  on a plan or period change (reason OVERRIDDEN), as a cancel voids them, so a quote priced on the old terms is not paid.
- **Both logs (M19-f).** The tenant `SUBSCRIPTION_OVERRIDDEN` row is written in the override's own transaction, so it
  commits with the change. The platform row (`details: { via, by, reason, ops, voidedInvoices }`) is written after the
  commit by the strict write; if it fails the command exits 1 and says the change committed without it.
- **The reason.** 10 to 300 characters; the usage and the runbook say "no personal details": it is a permanent copy in
  the append-only platform audit. The tenant row carries only `{ via: 'cli', ops }` beside the columns, because the
  customer's managers read it on the audit screen.

**Residual risk.**
- An operator with production access can grant time; the control is the audit trail, not a second approver.
- A committed override can lack its platform row when the platform write fails; the command says so, the tenant row
  always exists, and the runbook says how to record it by hand.
- A reason that names a person anyway cannot be erased from the platform audit (append-only by grant and trigger).

## 14. Log shipping (Better Stack Logs)

Added in M20 Task 1 (checklist 16 "Logs retained and searchable"; D-188). A new outbound call and a new secret; no new
realm, route, role or cross-tenant call site.

**Assets.** The API's log lines (request lines: request id, method, path without query string, route, status,
duration, user-agent, `companyId`, `userId`; app lines: ids, counts, references, error classes); the source token
`BETTERSTACK_LOGS_TOKEN`; the API's memory and request latency.

**Entry points.** None inbound. Outbound only: `common/logging/log-shipper.ts` `LogShipper`, beside stdout in the
`pino.multistream` that `common/logging/pino-options.ts` `buildPinoHttpOptions` builds when `logShipperFromEnv`
returns a shipper (both `BETTERSTACK_LOGS_URL` and `BETTERSTACK_LOGS_TOKEN` set). `POST <url>` with
`Authorization: Bearer <token>` and a JSON array.

**Threats.**

| STRIDE | Threat |
|---|---|
| I | Personal data (an email, a phone, a name, an IP, a body or a token) reaches a third party in a log line. |
| I | The token leaks through a log line, an error message or the shipper's own warning; or is sent over plain http. |
| D | Better Stack is down, slow or refusing for hours, and the API's memory grows or its requests slow down. |
| D | A burst of lines (an import, a sync storm) floods the endpoint or the event loop. |
| D | The shipper's own warning is logged through pino, shipped, fails, and warns again (a feedback loop). |
| D | A dead endpoint holds up the shutdown past Railway's SIGKILL. |
| T | A misconfigured URL (http, credentials, a query string) or half a configuration ships nowhere, silently. |

**Controls.**
- **What a line holds.** The line shape is a whitelist (`buildPinoHttpOptions`; `pino-options.test.ts`, D-078); the
  Nest `Logger` call sites were checked in M20 and the two platform sign-in lines lost their `ip` field (`platform_audit_logs`
  keeps it for a completed sign-in and every failure, D-087; a correct password abandoned at the second-factor step no
  longer leaves an address anywhere: a residual risk below). A leak is fixed at the call site, never filtered in the shipper (D-188).
- **The token.** https only, no credentials, query or hash in the URL (`config/env.ts` `checkBetterStackUrl`); the
  token has no whitespace; both or neither (`env.test.ts`). Neither value is echoed in a boot error. The warning
  holds counts only, never the token, a line or an error message (`log-shipper.test.ts` "a failed batch is dropped
  and warned once per window").
- **Bounded.** The queued lines are capped at 8 MB (each line counted as sent) and the oldest is dropped first; a line
  is released as soon as it is sent or dropped, so the queue holds no more than that, plus the one batch in flight
  (at most 1 MB) (`log-shipper.test.ts` "the memory bound: a line sent or dropped is released at once"). One request in
  flight, at most 500 lines and 1 MB a batch; each request aborted at 5 s through `AbortController`; a failed batch is
  dropped and counted, never retried (`log-shipper.test.ts` "bounded queue drops oldest", "splits a burst into capped
  batches, one in flight", "a hung request is aborted at timeoutMs"). `write` parses and queues; it never awaits and
  never throws.
- **No loop.** The shipper's warning goes to stderr, never to pino, at most once a minute (`log-shipper.test.ts` "no
  loop: wired into the real logger, a failing shipper warns on stderr and never re-enters write()", which wires the
  shipper into the logger `buildPinoHttpOptions` builds). The shipper imports no Logger; a review of
  `log-shipper.ts` keeps it that way.
- **Sentry.** The shipper's POSTs are left out of Sentry's fetch breadcrumbs and trace propagation (no `sentry-trace`
  or `baggage` header to Better Stack): `instrument.ts` `buildSentryOptions` replaces the default `NodeFetch`
  integration with `nativeNodeFetchIntegration({ ignoreOutgoingRequests: isLogShippingRequest(...) })`
  (`instrument.test.ts`).
- **Shutdown.** `LogShipper.close(2_000)` runs beside the Sentry flush in `app-shutdown.ts` `flushOnShutdown`, inside
  `SHUTDOWN_TIMEOUT_MS`; it aborts the request in flight at its deadline (`log-shipper.test.ts` "close() sends the
  queue and gives up at its deadline"). Every timer (the interval, the per-request timeout, the shutdown deadline) is
  `unref`'d (`log-shipper.test.ts` "no timer keeps the process alive").

**Residual risk.**
- Better Stack holds pseudonymous ids and user-agents for the plan's retention, in the region the owner chose
  (`docs/privacy/transfer-impact-assessments.md` "Better Stack").
- A line written while Better Stack is unreachable may be missing there; Railway's log view still has it (D-188:
  drop, never retry).
- A correct platform password abandoned at the second-factor step leaves no address: the success of the password
  step has no audit row, and its log line no longer carries `ip` (D-188 item 9). The admin id and request id remain.
- A future `Logger` call that interpolates personal data would be shipped too; the review of each new call site is
  the control (checklist 16 line 14).
