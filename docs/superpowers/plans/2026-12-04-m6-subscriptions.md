# M6: Subscriptions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A company starts on a 7-day trial and pays monthly or annually, by M-Pesa or card, for a plan that limits its projects, plus paid extra seats. It can upgrade (prorated) or downgrade (if usage fits). A missed renewal gives 5 days of grace and then READ_ONLY: data stays visible, but writes, PDF/Excel exports and printing are refused. Paying restores ACTIVE immediately. Cancellation keeps the data and allows one full export, which a platform admin fulfils. The platform admin also records bank transfers and setup fees. (HANDOVER §5, §6, §16 row M6, §17 "Trial 7d, grace 5d, read-only without download, cancellation one-time export".)

**Architecture:**
- **State is derived, not scheduled.** A pure function `resolveSubscription(row, now)` in `packages/shared` reads the stored facts (`status`, `trialEndsAt`, `periodEndsAt`, `graceEndsAt`, `cancelledAt`) and returns the effective status. Every read uses it. When the effective status differs from the stored one, the API writes it through and audits the change. There is no cron, so a tenant nobody visits simply stays stale in the table, and every reader (tenant or platform) still resolves it correctly. This follows the precedent of D-027 (alerts derived on read).
- **One injectable `Clock`.** Every subscription decision reads `Clock.now()`. Unit tests pass `now` to the pure machine. E2e tests override the `Clock` provider with a `FakeClock` that they advance. This is §16's "simulated clocks".
- **Read-only enforcement sits where the session check already runs.** `TenantSessionCheck.verify` gains a required `access` argument (`'read' | 'write' | 'export' | 'exempt'`). The interceptor derives it from the HTTP method and two decorators. The routes that open their own transaction pass it explicitly, and the type system forces them to. `/sync/commands` is `exempt` at the request level and refuses per command (the M5 hand-off).
- **Billing.** `BillingService` prices and creates invoices, and applies a paid invoice's recorded effect: a new period, an upgrade, extra seats or a setup fee. A `PaymentProvider` interface hides the aggregator. M6 ships `FakePaymentProvider` (dev and test only, refused in production) and `PaystackProvider`. Webhooks are verified, idempotent and applied through `BillingService.applyPayment`.
- **Platform admin is a separate realm.** It has its own `platform_admins` table, login, token secret and guard. A fourth database role, `raseed_platform`, sees companies, subscriptions, invoices, payments and payment events across tenants under explicit policies, through one lint-restricted client (the D-003 discipline). The cancellation export runs as the tenant, through `runInTenant` on the app role.

**Tech Stack:** existing; no new runtime dependency. Paystack is reached with `fetch`. HMAC uses `node:crypto`.

**Spec:** `HANDOVER.md`:
- §5 plans, seats, upgrade/downgrade, extra seats, setup fee, hard enforcement;
- §6 lifecycle, READ_ONLY guard, PaymentProvider, webhooks, invoices, manual payments;
- §7.8 the subscription banners;
- §13 audit of billing changes;
- §16 row M6;
- §17 last line;
- §18 Q4 (payment provider: open, ruled below), Q7 (product name: open, so no email), Q8 (VAT/eTIMS: open, so invoices carry no tax lines).

`docs/M5-CLOSEOUT.md` "What is deferred": READ_ONLY on `/sync/commands`, refusal per command, and Rulings F-8 and F-9.

**Done when:**
- The state machine is fully tested with simulated clocks: every transition, every boundary instant, ±1 ms.
- Every mutating route and every export route refuses `SUBSCRIPTION_READ_ONLY` in READ_ONLY and CANCELLED, proven by a route-inventory e2e test that fails when a new route is unclassified.
- Offline sync refuses per command and the client keeps those entries queued.
- Trial → checkout → webhook → ACTIVE; renewal missed → GRACE → READ_ONLY → pay → ACTIVE; upgrade prorated; downgrade blocked or applied; extra seats bought; cancel → request export → platform admin fulfils once. Each is e2e tested.
- The browser test passes: trial expiry shows read-only, payment through the fake provider restores writing.
- §17's last line is ticked.
- Every suite is green, including CI.

**Branch:** `m6-subscriptions` from master `83d097c`.

---

## Global Constraints

- **Unchanged constraints.** Everything from M1–M5 applies:
  - tenancy, RLS, grants and TENANT_MODELS / TRUNCATE for new tenant tables;
  - zod from `@raseed/shared` on every endpoint;
  - stable, append-only error codes with en and ar;
  - logical CSS;
  - tests proven to fail first;
  - **never `pnpm dev`**;
  - migrations by `migrate diff` plus hand SQL, then a drift check;
  - company-zone days for anything shown as a day.
- **Money is whole KES (`Int`).** Proration rounds UP to the next shilling (`Math.ceil`) and is never negative. No floating-point totals are stored: compute in integer shillings × milliseconds and divide once.
- **Never delete tenant data for non-payment** (§6). No code path in M6 deletes a tenant row. Cancellation and READ_ONLY only refuse writes.
- **The server decides.** The UI disables and explains, but every rule (read-only, downgrade fit, extra-seat payment, export once) is enforced in the API.
- **Secrets.** Provider keys and `PLATFORM_JWT_SECRET` come from env and are validated in `config/env.ts`. A webhook body is never logged whole: log the provider, event id and reference only.
- **The cross-tenant platform client** may be read only in `src/platform/platform-directory.service.ts`. That is enforced by the same root `no-restricted-syntax` rule that guards `unsafeCrossTenantAuth`, extended to the new property name.

---

## Decisions this plan makes

### D-048: the subscription state machine and the clock (Task 2)

**States and transitions.** `resolveSubscription(row, now)` returns `{ status, endsAt, daysLeft }`:

| Stored status | Condition at `now` | Effective status |
|---|---|---|
| TRIALING | `now < trialEndsAt` | TRIALING |
| TRIALING | `now ≥ trialEndsAt` | **READ_ONLY** (a trial is not a renewal: §6 grants grace only "after a missed renewal") |
| ACTIVE / GRACE | `now < periodEndsAt` | ACTIVE |
| ACTIVE / GRACE | `periodEndsAt ≤ now < periodEndsAt + 5 days` | GRACE (`graceEndsAt = periodEndsAt + 5 × 24 h`) |
| ACTIVE / GRACE / READ_ONLY | `now ≥ periodEndsAt + 5 days` | READ_ONLY |
| READ_ONLY | always | READ_ONLY (only a payment leaves it) |
| CANCELLED | always | CANCELLED (only a payment leaves it) |

- Boundaries are half-open: at exactly `trialEndsAt` the trial has ended, and at exactly `periodEndsAt` grace has begun.
- Durations are exact milliseconds (7 × 24 h, 5 × 24 h), as signup already does.
- A period is a calendar month or year, added in UTC with the day clamped (31 Jan + 1 month = 28/29 Feb).
- `daysLeft` is `ceil((endsAt − now) / 24 h)`, for the banners.

**Write-through.** `SubscriptionService.current()` resolves inside the request's tenant transaction. If the effective status or `graceEndsAt` differs from the row, it updates the row and writes `SUBSCRIPTION_STATUS_CHANGED` (before/after status, actor null, `after.source: 'clock'`). It takes no company lock: two requests may both write the same derived value, and the audit may show the change twice. That is harmless and accepted.

**Clock.** `apps/api/src/common/clock.ts` exports `@Injectable() class Clock { now(): Date }`, provided by a `@Global() ClockModule`. `test/helpers/clock.ts` exports `FakeClock` (`set(date)`, `advance(ms)`). `createTestApp` overrides `Clock` with it and exposes it as `ctx.clock`. Signup's `trialEndsAt` moves to `Clock`. `AlertsClock` is left alone (out of scope).

**Trial plan.** The trial runs on the plan the company has chosen (BASIC at signup), and that plan's limits apply. MANAGEMENT may switch plans freely during the trial (`POST /billing/plan`, no invoice). A downgrade still needs usage to fit.

### D-049: READ_ONLY enforcement (Task 3)

- **Access class per route:**
  - `GET`/`HEAD` is `read`, unless the route carries `@SubscriptionExport()`, which makes it `export`.
  - Any other method is `write`, unless the route carries `@AllowWhenReadOnly()`, which makes it `exempt`.
  - `@ReadOnlyCheckedPerCommand()` (sync only) makes it `exempt` at the request level.
- **Refusal.** In effective READ_ONLY or CANCELLED, a `write` or `export` route is refused `403 SUBSCRIPTION_READ_ONLY` with details `{ status }`, inside `TenantSessionCheck.verify`, before the handler.
- **Exempt routes:**
  - auth refresh and logout, which are public or cookie routes, unaffected;
  - `PATCH /me/locale` (a personal display setting, not company data);
  - every `/billing/*` route the read-only company needs to pay or cancel (checkout, pay, invoices, export request).
- **Export routes** (all five file routes carry `@SubscriptionExport()`):
  - `GET /reports/:id.pdf`, `GET /reports/:id.xlsx`;
  - `GET /items/:itemId/card.pdf`;
  - `GET /imports/templates/:kind.xlsx`, `GET /imports/:id/issues.xlsx`.
  - Any future route whose path ends in `.pdf`, `.xlsx` or `.csv` must carry the decorator. The route-inventory test enforces it.
- **Route-inventory test.** It walks Nest's `DiscoveryService` / router explorer for every controller route, then:
  - asserts every `.pdf`/`.xlsx`/`.csv` route is `export`;
  - asserts every non-GET route is `write` unless it is on an explicit allowlist in the test file;
  - drives a real request through each `write`/`export` route of a READ_ONLY tenant and expects 403 `SUBSCRIPTION_READ_ONLY`, not 404, 400 or 422. Path parameters are filled with random uuids, which is enough because the refusal precedes the handler.
- **Sync.** `/sync/commands` stays reachable. `SyncService` resolves the subscription once per command transaction. In READ_ONLY or CANCELLED, each command gets `REJECTED` `SUBSCRIPTION_READ_ONLY` without applying. The web sync engine treats that code as **pause**: it keeps the command queued (not a sync issue), stops the run, and shows the read-only banner. That satisfies the M5 hand-off: no whole-request 403, and nothing set aside as `SYNC_STUCK`.
- **What the client sees.** `GET /me` returns `company.subscription` as the resolved `{ status, planId, interval, trialEndsAt, periodEndsAt, graceEndsAt, daysLeft, writable }`. `writable` is false in READ_ONLY and CANCELLED. The reference snapshot (`/sync/reference`) carries the same `writable`, so offline entry knows.

### D-050: pricing, invoices and what a payment does (Task 4)

**Invoices** (tenant table `invoices`):
- columns: `id`, `companyId`, `number` (company-scoped sequence, shown as `INV-000123`), `kind`, `status`, `amountKes`, `effect` (JSON), `description`, `createdAt`, `paidAt`, `voidedAt`, `provider`, `providerRef` (unique per provider);
- `kind`: `SUBSCRIPTION | UPGRADE | EXTRA_SEAT | SETUP_FEE`;
- `status`: `OPEN | PAID | VOID`.

**Payments** (tenant table `payments`): `id`, `companyId`, `invoiceId`, `amountKes`, `method` (`MPESA | CARD | BANK_TRANSFER | OTHER`), `provider`, `providerRef`, `paidAt`, `recordedById` (null for webhooks), `platformAdminId` (null unless manual), `note`.

**Prices come from `plans`** (§5). `Plan.extraSeatPriceKes` is the monthly seat price. No price is a code constant.

**Quotes** (`BillingService.quote*`, pure given the row and `now`):
- **New period (`SUBSCRIPTION`):**
  - amount: `planPrice(interval) + Σ(active projects' extraSeats) × extraSeatPriceKes × (interval = ANNUAL ? 12 : 1)`;
  - **Ruling M6-a:** an annual extra seat is 12 × monthly; §5 states the 10× discount for plans only.
  - The period starts at:
    - ACTIVE (early renewal): the current `periodEndsAt`;
    - GRACE: the missed `periodEndsAt`, so grace days are paid;
    - TRIALING: `max(now, trialEndsAt)`, so unused trial days are kept;
    - READ_ONLY and CANCELLED: `now`.
  - In ACTIVE the plan must stay the current one (a plan change while ACTIVE is an upgrade or a downgrade), but the interval may change; it applies immediately to the row.
  - In every other state the checkout picks plan and interval. A smaller plan still needs usage to fit (D-051).
- **Upgrade (`UPGRADE`, ACTIVE only):**
  - `ceil((newPrice − oldPrice) × remainingMs / intervalMs)`, where:
    - prices are for the current interval;
    - `remainingMs = periodEndsAt − now`, which can exceed one interval after an early renewal; linear pricing still holds;
    - `intervalMs` is 30 days (MONTHLY) or 365 days (ANNUAL).
  - In TRIALING a plan change is free (D-048).
  - In GRACE, READ_ONLY and CANCELLED, the plan is chosen at checkout instead; `POST /billing/upgrade` is refused `SUBSCRIPTION_RENEWAL_DUE`.
- **Extra seats (`EXTRA_SEAT`, ACTIVE only):** `ceil(qty × extraSeatPriceKes × (interval = ANNUAL ? 12 : 1) × remainingMs / intervalMs)` for one project.
  - In TRIALING, extra seats change freely through the existing `PATCH /projects/:id` (billed from the first checkout).
  - Outside TRIALING, a PATCH that RAISES `extraSeats` is refused `EXTRA_SEATS_PAYMENT_REQUIRED`. A reduction stays on PATCH (immediate, no refund, must fit, as today).
- **Setup fee (`SETUP_FEE`):** created only by the platform admin, already paid (D-053).

**One open quote at a time.** Creating a `SUBSCRIPTION`, `UPGRADE` or `EXTRA_SEAT` invoice voids every other OPEN invoice of those kinds for the company (`voidedAt`, audit `INVOICE_VOIDED`). A stale quote can never be applied.

**Applying a payment** (`BillingService.applyPayment(invoiceId, payment)`, in one tenant transaction with the company lock):
- The payment row is recorded first, always.
- Then, if the invoice is OPEN and `amountKes ≥ invoice.amountKes`, the invoice becomes PAID and its `effect` is applied:
  - **SUBSCRIPTION:** status ACTIVE, `planId`/`interval` from the effect, `periodEndsAt = start + interval` (start as quoted, but recomputed from the row and the payment time, so a payment that crosses from GRACE into READ_ONLY still starts correctly), `graceEndsAt = null`, `cancelledAt` kept.
  - **UPGRADE:** `planId` (re-checked: still ACTIVE, still the plan the quote was made from; otherwise the payment is recorded and the invoice stays OPEN with audit `PAYMENT_UNAPPLIED`).
  - **EXTRA_SEAT:** `project.extraSeats += qty` (the project must still exist and be ACTIVE; otherwise `PAYMENT_UNAPPLIED`).
- A payment for a VOID or PAID invoice, or a short payment, is recorded and left **unapplied** (`PAYMENT_UNAPPLIED` audit, shown to the platform admin). Refunds and credits are handled outside the app. **Ruling M6-b.**
- Audits: `PAYMENT_RECORDED`, `INVOICE_PAID`, `SUBSCRIPTION_RENEWED` / `SUBSCRIPTION_PLAN_CHANGED` / `EXTRA_SEATS_PURCHASED`.

**No automatic charging.** Renewal is a checkout the company starts (M-Pesa STK push needs the payer's PIN each time anyway). The banners and the billing page prompt it. **Ruling M6-c.**

**No tax lines.** Q8 (VAT/eTIMS) is open, so invoice amounts are the plan prices as stated.

### D-051: downgrade and cancellation (Task 4)

- **Downgrade** (`POST /billing/plan` with a smaller plan):
  - It takes effect immediately, with no refund for the rest of the period. **Ruling M6-d.**
  - It is allowed only if `activeProjects ≤ newPlan.maxProjects`, and every active project's active users ≤ `newPlan.seatsPerProject + extraSeats`.
  - Otherwise it is refused `PLAN_DOWNGRADE_BLOCKED` with details `{ activeProjects, maxProjects, projects: [{ id, name }], seatOverflows: [{ projectId, used, total }] }`, which the UI shows as "archive these first".
  - The check runs under the company lock.
  - Allowed in TRIALING and ACTIVE. In other states the plan is chosen at checkout.
- **Cancellation** (`POST /billing/cancel`, MANAGEMENT, body `{ confirm: true }`):
  - The status becomes CANCELLED immediately (§6 "on explicit cancellation"), with `cancelledAt = now`.
  - Every OPEN invoice is voided. Data is kept and read-only.
  - **Ruling M6-e:** cancellation is immediate, not at period end. The rest of a paid period is forfeited (client question).
  - A later checkout from CANCELLED restores ACTIVE.
- **Export request** (`POST /billing/export-request`, MANAGEMENT): CANCELLED only.
  - It sets `exportRequestedAt` (new column) once, and is refused `EXPORT_ALREADY_REQUESTED` after that.
  - If `exportUsed` is true it is refused `EXPORT_ALREADY_USED`.

### D-052: the payment provider (Task 5)

- **Interface** (`apps/api/src/billing/providers/payment-provider.ts`):
  ```ts
  interface PaymentProvider {
    readonly id: 'fake' | 'paystack';
    initiate(req: { invoiceId; reference; amountKes; method: 'MPESA' | 'CARD'; phone?; email; callbackUrl }):
      Promise<{ kind: 'STK_SENT' } | { kind: 'REDIRECT'; url: string }>;
    parseWebhook(rawBody: Buffer, headers: Record<string, string | undefined>):
      { eventId: string; reference: string; amountKes: number; currency: string; paid: boolean; method: 'MPESA' | 'CARD'; paidAt: Date } | null; // null = ignorable event
  }
  ```
  `parseWebhook` throws `WEBHOOK_SIGNATURE_INVALID` on a bad signature.
- **Ruling M6-f (HANDOVER Q4):** the first real provider is **Paystack**. It serves Kenya in KES with M-Pesa (STK through its charge API) and cards, and its webhooks are HMAC-SHA512 over the raw body (`x-paystack-signature`).
  - It is selected by `PAYMENT_PROVIDER=paystack` with `PAYSTACK_SECRET_KEY`.
  - Card payments use `POST /transaction/initialize` (amount × 100, currency KES, `reference` = the invoice's provider reference) and redirect to `authorization_url`.
  - M-Pesa uses `POST /charge` with `mobile_money: { phone, provider: 'mpesa' }`, which returns `STK_SENT`.
  - The webhook handles `charge.success` and ignores the rest.
  - Cost if the client picks IntaSend or Pesapal: one new adapter file. The interface, webhook route, idempotency and billing are unchanged.
  - The adapter is tested against recorded request and response fixtures and signed webhook fixtures. No live call runs in CI.
- **`FakePaymentProvider`** (`PAYMENT_PROVIDER=fake`):
  - CARD redirects to the web route `/billing/fake-checkout?ref=…`. That page's "Pay" button calls `POST /billing/fake/complete` (public, enabled only when the provider is fake). The endpoint builds the same webhook body the fake would send and signs it with `FAKE_PAYMENT_SECRET`, through the real webhook path.
  - MPESA returns `STK_SENT`, and the same endpoint completes it.
  - **The API refuses to boot with `PAYMENT_PROVIDER=fake` when `NODE_ENV=production`.**
  - With no provider configured (`PAYMENT_PROVIDER` unset), the pay endpoint is refused `PAYMENT_PROVIDER_UNAVAILABLE` and only manual payments work.
- **Webhook:** `POST /billing/webhooks/:provider`, `@Public()`, raw body (Nest `rawBody: true`).
  - Idempotency: table `payment_events` (platform-global, no `companyId`) with primary key `(provider, eventId)`, plus `reference`, `receivedAt`, `outcome`. An insert conflict means a replay; return 200 without reapplying.
  - The invoice is found by `(provider, providerRef)` through the platform client (cross-tenant). Its `companyId` then opens a **system tenant context**: `runInTenant` with `userId: null`, `role: null`. `TenantContext.userId` becomes `string | null`; AuditService writes `actorId` null. Then `applyPayment` runs.
  - An unknown reference is recorded as outcome `UNMATCHED` and answered 200, so the provider stops retrying; the platform admin sees it.
  - Currency other than KES, or a non-paid event, is recorded and ignored.
  - The response is 200 for anything verified, and 401 for a bad signature.
- **Pay endpoint:** `POST /billing/invoices/:id/pay { method, phone? , email? }`.
  - It sets `provider` and a fresh `providerRef` (`rsd_<invoice uuid without dashes>_<attempt>`) on the OPEN invoice and calls `initiate`.
  - A later attempt replaces the ref, but a webhook for any earlier ref of the same invoice is still matched: refs are kept in a `payment_attempts` tenant table (`invoiceId`, `provider`, `providerRef` unique, `createdAt`), and the webhook lookup goes through attempts.
  - Paystack needs an email. If the user has none, the body must carry one (`BILLING_EMAIL_REQUIRED`).

### D-053: platform admin (Task 6)

- **Table `platform_admins`** (platform-global): `id`, `email` unique, `name`, `passwordHash` (argon2), `active`, `sessionVersion`, `createdAt`.
  - Created only by a CLI script: `pnpm --filter @raseed/api platform:create-admin --email … --name …`, which reads the password from the `PLATFORM_ADMIN_PASSWORD` env var. There is no signup route.
- **Database role `raseed_platform`** (`NOBYPASSRLS`, LOGIN):
  - Explicit `FOR ALL TO raseed_platform USING (true) WITH CHECK (true)` policies on `companies`, `subscriptions`, `invoices`, `payments` and `payment_attempts`.
  - `SELECT` on `plans`. `SELECT, INSERT, UPDATE` on `platform_admins` and `payment_events`. Nothing else.
  - Env `PLATFORM_DATABASE_URL` and `TEST_PLATFORM_DATABASE_URL`. `docker/init-db.sql`, `.env.example` and both CI jobs create the role.
  - The boot guard checks this connection like the other two: not a superuser, no BYPASSRLS, owns no tenant table.
  - The single client field is `PrismaService.unsafeCrossTenantPlatform`, readable only in `src/platform/platform-directory.service.ts` (root lint rule). D-003's discipline, recorded as a new D-entry.
- **Auth:**
  - `POST /platform/auth/login { email, password }`, rate-limited like tenant login, returns an access token signed with `PLATFORM_JWT_SECRET` (different from the tenant secret), `aud: 'raseed-platform'`, TTL 1 h. There is no refresh token: sign in again.
  - Platform routes are `@Public()` for the tenant guard and carry `@PlatformAuth()`, whose guard verifies the platform token and `sessionVersion`/`active` against `platform_admins`.
  - A tenant token on a platform route gets 401, and a platform token on a tenant route gets 401. Both are tested.
- **Routes** (all audited; a platform action that touches a tenant writes a tenant audit row with `actorId` null and `after.platformAdminId`):
  - `GET /platform/companies`: name, created, effective status, plan, interval, period or trial end, open invoice total, export requested or used. It comes from the platform client only.
  - `GET /platform/companies/:id`: the above plus invoices, payments, unmatched webhook events for the company, and project, user and active-seat counts (read through `runInTenant` as a system context).
  - `POST /platform/companies/:id/payments { invoiceId, amountKes, method: 'BANK_TRANSFER' | 'OTHER', reference, paidAt, note? }` → `applyPayment` (D-050).
  - `POST /platform/companies/:id/setup-fee { withMigration, amountKes, reference, paidAt }` creates a PAID `SETUP_FEE` invoice with its payment. The UI suggests 20,000 or 30,000 (§5). The amount is entered, not hard-coded.
  - `POST /platform/companies/:id/export` (CANCELLED, `exportRequestedAt` set, `exportUsed` false) builds the full workbook and marks `exportUsed` in the same transaction. It streams the `.xlsx`, and is refused `EXPORT_ALREADY_USED` or `EXPORT_NOT_REQUESTED`.
- **The full export workbook** runs as the tenant (system context) with a 120 s transaction timeout. One sheet each, with headers in English (the operator's language):
  - Company, Projects, Users (no hash, no session fields), Categories, Items (with custom fields), Movements, Balances, Transfers, Transfer lines, Plan lines, Assets, Asset assignments, Field definitions, Edit requests, Invoices, Payments, Audit log.
  - Sheets with more than 1,000,000 rows are refused `EXPORT_TOO_LARGE`. That is far beyond pilot size; streaming is M7's.
  - Built with exceljs `stream.xlsx.WorkbookWriter` into a buffer.

### D-054: the web billing experience (Tasks 7–8)

- **`/settings/billing`** (MANAGEMENT only) shows:
  - status and days left;
  - plan, interval and period end;
  - usage (projects used/max, seats per project);
  - the plan table from `GET /billing/plans`, with buttons:
    - Choose (trial),
    - Upgrade (prorated amount shown from `GET /billing/quote`),
    - Downgrade (blocked list shown),
    - Renew / Pay now;
  - extra seats per project (buy, ACTIVE; free change, TRIALING);
  - invoices with a Pay action (M-Pesa phone, which then waits and polls `GET /billing/invoices/:id` every 3 s up to 2 min; or card, which redirects);
  - Cancel subscription (typed confirmation);
  - Request data export (CANCELLED).
- **Banner** (`SubscriptionBanner`, every signed-in screen, above the alert strip):
  - TRIALING with ≤ 2 days left: warning "Trial ends in N days";
  - GRACE: red "Payment overdue: read-only in N days", dismissible for the current company day only (localStorage key per day);
  - READ_ONLY: red, not dismissible;
  - CANCELLED: red, not dismissible.
  - MANAGEMENT gets a "Go to billing" link; other roles get "Ask your manager". The Dashboard's `trialDays` placeholder is replaced.
- **Read-only UI:**
  - `useSubscription()` reads `/me` and refetches when any API call returns `SUBSCRIPTION_READ_ONLY`. `useCanWrite()` returns `writable`.
  - `useDownload` refuses with the read-only message without a request.
  - Every primary mutating control (entry submit, catalog, users, projects, assets, transfers, imports, plan lines, project lists, settings, custom fields, edit-request decisions, void/correct) is disabled with a one-line reason.
  - The task lists the components. Missing one is harmless (the server refuses), but each listed one is tested.
- **Offline:**
  - The snapshot's `writable` disables offline entry with the same reason.
  - The sync engine pauses on `SUBSCRIPTION_READ_ONLY` (D-049).
- **Platform admin web** at `/platform/*`:
  - a separate login;
  - the token kept in memory only (a reload means signing in again; **Ruling M6-g**);
  - companies list, company detail, record payment, setup fee, fulfil export (download).
  - It shares the design system, English and Arabic like the rest. It is not in the tenant nav.

---

## Amendments after plan review (binding; they supersede earlier text they contradict)

- **A1. Webhook idempotency lives in the tenant transaction (supersedes D-052's `payment_events` as the authority).**
  - `payments` gets a nullable `providerEventId` with a unique `(companyId, provider, providerEventId)`, written in the same transaction as the effect. `applyPayment` first takes `pg_advisory_xact_lock(<class 4046>, hashtext(provider || ':' || eventId))`, then checks for an existing payment with that event id, then applies. A replay returns without reapplying.
  - `payment_events` stays as a log written on the platform connection: outcome `RECEIVED` on arrival, then updated to `APPLIED | UNAPPLIED | UNMATCHED | IGNORED` after the tenant transaction commits. A crash between the two leaves `RECEIVED`, and the provider's retry re-runs the apply, which is idempotent by the payment row.
  - Test: an injected failure inside `applyPayment` → 500; the same webhook again → applied once.
- **A2. Write-through is compare-and-set.** `SubscriptionService.current()` updates with `WHERE id = $1 AND status = <read status> AND "periodEndsAt" IS NOT DISTINCT FROM <read periodEndsAt>`. Zero rows updated means a concurrent change (a payment) won. It re-reads and resolves again, at most once, and writes no audit for the lost write. Test: a payment commits between the read and the write (a hook in the unit test) → status stays ACTIVE.
- **A3. `applyPayment` re-quotes; a quote never pays for more than it priced.**
  - For `SUBSCRIPTION` and `EXTRA_SEAT`, `applyPayment` recomputes the amount from the row at payment time (plan, interval, current extra seats, active projects) using the effect's plan and interval.
  - If the recomputed amount exceeds the paid amount, the payment is recorded UNAPPLIED (`PAYMENT_UNAPPLIED`, details `{ quoted, required }`) and the invoice stays OPEN.
  - In addition, a trial `PATCH` that raises `extraSeats`, a project archive or unarchive, and a trial plan change each void OPEN `SUBSCRIPTION` invoices (audit `INVOICE_VOIDED`, reason). The UI then re-checks out at the right price instead of meeting an unapplied payment.
  - Test: checkout in the trial, raise seats, then pay the old invoice → it was voided → unapplied; the new checkout prices the seats.
- **A4. The route inventory accounts for roles and manual routes.**
  - **Roles.** The test reads each route's `@Roles` metadata and calls it with a token of an admitted role. It creates one user per role in the READ_ONLY tenant; a STOREKEEPER gets a home project.
  - **Manual routes.** For routes with `@ManualTenantTransaction`, the interceptor performs the read-only check BEFORE `next.handle()`. It opens one short `runInTenant`, verifies the session and resolves the subscription, then hands off. So a READ_ONLY import upload is refused before its body is parsed. `/sync/commands` is exempt there and still refuses per command.
  - **Allowlist.** It lists `@Public` routes (auth, webhooks, the fake complete endpoint, platform routes) by path.
- **A5. Task splits.**
  - **Task 5** becomes:
    - **5a:** the platform role, client, boot guard, lint rule, `init-db.sql`, `.env.example`, CI and the migration.
    - **5b:** the provider interface, registry, fake provider, pay endpoint, webhook route, A1, and `TenantContext.userId: string | null` (see A8).
    - **5c:** the Paystack adapter alone, last among the API tasks, so an answer to Q4 swaps only 5c.
  - **Task 7** becomes:
    - **7a:** `useSubscription`, the banner, the read-only sweep, `useDownload`, the sync pause and the offline `writable`.
    - **7b:** the billing page and fake checkout.
  - The execution order is 0, 1, 2, 3, 4, 5a, 5b, 6, 5c, 7a, 7b, 8, 9.
- **A6. Paystack from its documentation, not recall.** Task 5c's implementer fetches Paystack's current API docs first:
  - transaction initialize;
  - the charge API with `mobile_money` for Kenya M-Pesa;
  - webhook signature and event shapes;
  - amount subunits for KES;
  - the test-mode behaviour.
  The fixtures are written from those docs, and the doc URLs are cited in the adapter's header comment. The close-out records that the adapter is unverified against a live sandbox (no merchant account; Q4).
- **A7. Creating the role on existing databases.**
  - `docker/init-db.sql` creates `raseed_platform` for a fresh volume (the superuser `raseed` runs it).
  - For existing volumes (the dev machine), Task 5a adds `docker/m6-platform-role.sql`, idempotent (`DO $$ … IF NOT EXISTS … CREATE ROLE …`, CONNECT on both databases, USAGE on the schema). It is run once through the superuser URL (`ADMIN_DATABASE_URL` / `raseed`), and documented in the close-out "To resume". The owner role has NOCREATEROLE, so the migration never creates roles; it only grants and adds policies, as m0 did for `raseed_auth`.
  - **Default privileges.** `raseed_owner` grants `raseed_app` SELECT/INSERT/UPDATE/DELETE on every new table by default. The migration must REVOKE ALL on `platform_admins` and `payment_events` from `raseed_app` (and from `raseed_auth`), and re-grant tenant tables narrowly as D-050 says.
- **A8. `TenantContext.userId: string | null`.** There are about 25 read sites. Add `requireUserId()` in `tenant-context.ts`, which throws INTERNAL on a system context. Sites that need a real user (`/me`, movements' `createdById`, edit requests and the rest) call it. AuditService accepts null. The typechecker finds every site, and no site may use a non-null `!`.
- **A9. Raw body.** Task 5b verifies that Nest's `rawBody: true` still populates `req.rawBody` for `/billing/webhooks/*`, given `configure-app.ts`'s custom JSON parser for sync. If it does not, mount `express.raw({ type: 'application/json' })` for the webhook path before the JSON parsers. An e2e test proves the signature verifies over the exact bytes sent.
- **A10. `.env.example` sets `PAYMENT_PROVIDER=fake`** and a dev `FAKE_PAYMENT_SECRET`, so a dev tenant whose trial has expired can pay itself back to ACTIVE.
- **A11. Named rulings added (each lands in the close-out with its cost):**
  - **M6-h:** trial end goes straight to READ_ONLY, with no grace (client question).
  - **M6-i:** §6's reminders are in-app banners only; there is no email or SMS (Q7 is open and there is no mail infrastructure).
  - **M6-j:** "no printing" is satisfied by refusing PDF exports. The app has no `window.print` path (grep at Task 3), and browser print of a screen cannot be prevented, only discouraged. A `@media print` rule hides `main` when not writable (Task 7a).
  - **M6-k:** proration divides by 30 or 365 days while periods are calendar months, so a day-0 upgrade in a 31-day month charges about 103% of the difference. This is accepted as simple and predictable.
  - **M6-l:** `exportUsed` is set when the workbook is built and served. If the download fails on the admin's side, the platform admin can reset it with `POST /platform/companies/:id/export/reset` (audited). That is cheaper than a delivery handshake.
  - **M6-m:** PWA builds older than M6 turn `SUBSCRIPTION_READ_ONLY` sync refusals into sync issues rather than pausing. They are Retry-able after payment.
  - **M6-n:** entries paused through a long READ_ONLY can meet `BACKDATE_NOT_ALLOWED` once sync resumes (the M5-P1 grace question widens).

## Review Focus

1. **Boundary instants.** At exactly `trialEndsAt`, writes are refused. At `trialEndsAt − 1 ms` they are allowed. The same holds for `periodEndsAt` → GRACE (still writable) and `periodEndsAt + 5 d` → READ_ONLY. Unit tests use the pure machine. E2e uses `FakeClock`.
2. **Payment while crossing a boundary.** An invoice quoted in GRACE but paid after grace ended starts the period at `now`, not at the missed `periodEndsAt`. The reverse case (quoted in TRIALING, paid after the trial ended) starts at `now`. The start is always recomputed at payment.
3. **Webhook replay and races.** The same event twice applies once. Two different events for one invoice (two attempts both paid) apply once and record the second payment as unapplied. A webhook racing a manual payment for the same invoice gives the same result, because the company lock serialises them.
4. **A stale quote.** Two upgrade quotes: the second voids the first, so paying the first records an unapplied payment and changes no plan. A downgrade between quote and payment re-checks against the row.
5. **Read-only leaks.** A storekeeper's queued offline entries in READ_ONLY are not applied, not turned into sync issues, and sync after payment. Exports, item-card PDFs and import templates refuse. `PATCH /me/locale` and the billing routes still work.
6. **Cross-realm tokens.** A platform token on `/me` gives 401. A tenant MANAGEMENT token on `/platform/companies` gives 401. The platform client cannot read `movements` (permission denied), proven in e2e.

---

### Task 0: Branch

- [ ] `git checkout -b m6-subscriptions` from master (`83d097c`). Run `pnpm install`, lint, typecheck and the shared tests. Expected: green.

### Task 1: Offline fixes F-8 and F-9 (web)

**Files:** `apps/web/src/offline/outbox.ts` (`retryIssue`), `apps/web/src/routes/MovementEntry.tsx` (the `?retry=` loader), tests beside them.

- [ ] **Step 1 (tests first):**
  - Retry of a `SYNC_STUCK` issue re-queues with the **original** command id, while Retry of other issue codes keeps today's new id.
  - `/movements/new?retry=<id>` for a `SYNC_ID_CONFLICT` issue shows the F-3 "may already be recorded" confirmation before the form loads. Cancel returns to `/sync`.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the web suite. Expected: PASS.
- [ ] **Step 5:** Commit `fix(web): stuck retry keeps its id; retry link honours the conflict confirmation (F-8, F-9)`.

### Task 2: Clock, state machine, schema

**Files:**
- Create: `packages/shared/src/subscription.ts` (`resolveSubscription`, `addInterval`, `GRACE_DAYS = 5`, `TRIAL_DAYS = 7`, `TRIAL_REMINDER_DAYS = 2`, types) and its test.
- Create: `apps/api/src/common/clock.ts` and `clock.module.ts`, plus `apps/api/test/helpers/clock.ts`. Modify `test/helpers/app.ts` (override Clock, expose `ctx.clock`; add the new tables to TRUNCATE).
- Create: `apps/api/src/billing/subscription.service.ts` (`current()` with write-through and audit) and `billing.module.ts`.
- Modify: `apps/api/prisma/schema.prisma`:
  - Subscription gets `exportRequestedAt`.
  - New `Invoice`, `Payment`, `PaymentAttempt` (tenant), `PaymentEvent`, `PlatformAdmin` (global).
  - Enums `InvoiceKind`, `InvoiceStatus`, `PaymentMethod`.
  - A company-scoped invoice number: `Company.nextInvoiceNumber Int @default(1)`, incremented under the company lock.
- Migration `…_m6_billing`:
  - RLS and forced RLS for the three tenant tables, `tenant_isolation`, REVOKE/GRANT to `raseed_app` (`invoices`: SELECT, INSERT, UPDATE; `payments` and `payment_attempts`: SELECT, INSERT only), and the `raseed_auth` DO-block.
  - Global tables get no `raseed_app` grant.
  - Confirm `raseed_app` can UPDATE `subscriptions`; add it if not.
  - The `raseed_platform` role and policies come in Task 5's migration.
- Modify: `tenant-models.ts`, `auth.service.ts` (trial from Clock).
- Docs: D-048.

- [ ] **Step 1 (tests first):**
  - **Shared unit tests** (simulated clocks):
    - every row of the D-048 table, with each boundary at −1 ms, 0 and +1 ms;
    - `addInterval` clamping (31 Jan, 29 Feb leap and non-leap, 31 Dec + 1 year);
    - `daysLeft` rounding.
  - **API unit tests:** `SubscriptionService.current()` writes through only when the status changes and audits `SUBSCRIPTION_STATUS_CHANGED` once per change.
  - **E2e:** signup → `/me` TRIALING; advance `FakeClock` 7 days → `/me` READ_ONLY and the row updated; the audit row present; RLS proven on `invoices`, `payments` and `payment_attempts` (company B sees none of A's); `raseed_app` cannot UPDATE or DELETE `payments`.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. Apply with `db:deploy:test` and `db:deploy`, then run the drift check.
- [ ] **Step 4:** Shared, api unit, and the touched e2e specs: PASS.
- [ ] **Step 5:** D-048. Commit `feat: subscription state machine on an injectable clock, billing schema (D-048)`.

### Task 3: READ_ONLY enforcement

**Files:**
- Create: `apps/api/src/billing/subscription-access.decorators.ts` (`@SubscriptionExport()`, `@AllowWhenReadOnly()`, `@ReadOnlyCheckedPerCommand()`, `accessFor(reflector, context)`).
- Modify:
  - `tenant-session-check.ts`: `verify(db, auth, access, now)` resolves the subscription and throws `SUBSCRIPTION_READ_ONLY`.
  - `tenant-transaction.interceptor.ts`.
  - The two manual-transaction routes (import upload, sync) pass their access class.
  - The five export routes and `/me/locale` get decorators.
  - `sync.service.ts`: per-command refusal.
  - `/me`: the resolved subscription shape.
  - `sync-reference.service.ts`: `writable`.
- Modify: `packages/shared` (the `meSubscriptionSchema` shape; error-code docs; en and ar text exists for `SUBSCRIPTION_READ_ONLY`, so check it and add the new codes from Tasks 3–6 now: `SUBSCRIPTION_RENEWAL_DUE`, `EXTRA_SEATS_PAYMENT_REQUIRED`, `PLAN_DOWNGRADE_BLOCKED`, `EXPORT_ALREADY_REQUESTED`, `EXPORT_ALREADY_USED`, `EXPORT_NOT_REQUESTED`, `EXPORT_TOO_LARGE`, `PAYMENT_PROVIDER_UNAVAILABLE`, `BILLING_EMAIL_REQUIRED`, `WEBHOOK_SIGNATURE_INVALID`, `INVOICE_NOT_PAYABLE`).
- Test: `apps/api/test/subscription-readonly.e2e-spec.ts` (the route inventory), and additions to `sync.e2e-spec.ts`.
- Docs: D-049.

- [ ] **Step 1 (tests first):**
  - **Route inventory as D-049 describes.** It must FAIL today, because no route is classified.
  - **READ_ONLY tenant:** GET `/items` 200; POST `/movements/receipt` 403 `SUBSCRIPTION_READ_ONLY`; GET `/reports/stock-on-hand.pdf` 403; GET `/items/:id/card.pdf` 403; PATCH `/me/locale` 200.
  - **GRACE tenant:** all writable.
  - **CANCELLED:** same as READ_ONLY.
  - **Sync in READ_ONLY:** a batch of 2 gives two REJECTED `SUBSCRIPTION_READ_ONLY`, nothing applied, no `sync_commands` row. After the subscription is set ACTIVE (owner SQL), the same batch gives APPLIED.
  - **`/me` subscription shape:** `writable`, `daysLeft`.
  - **`/sync/reference`:** `writable`.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the full api e2e. Expected: PASS (existing specs are on TRIALING tenants, so nothing else changes).
- [ ] **Step 5:** D-049. Commit `feat(api): read-only enforcement for writes, exports and sync (D-049)`.

### Task 4: Billing service: quotes, checkout, upgrade, downgrade, extra seats, cancel

**Files:**
- Create: `apps/api/src/billing/{billing.service.ts,pricing.ts,billing.controller.ts}` and unit tests for `pricing.ts`.
- Modify: `projects.service.ts` (refuse a raise outside the trial), `entitlements.service.ts` (a downgrade-fit helper).
- Shared schemas: `checkoutSchema { planId, interval }`, `upgradeSchema { planId }`, `extraSeatsPurchaseSchema { projectId, qty 1..50 }`, `planChangeSchema`, `cancelSchema`, and response shapes.
- Audit labels: `apps/web/src/locales/{en,ar}/settings.json` `audit.actions` and `apps/api/src/reports/report-labels.ts`, for every new action in D-048 to D-053.
- Docs: D-050, D-051.

**Routes** (MANAGEMENT only unless noted; all `@AllowWhenReadOnly()` except `POST /billing/plan`, `upgrade` and `extra-seats`, which are only meaningful when writable):
- `GET /billing/plans` (any authenticated role);
- `GET /billing/summary` (status, usage, open invoices);
- `GET /billing/quote?kind=…&planId=…&interval=…&projectId=…&qty=…`;
- `POST /billing/checkout` (creates a SUBSCRIPTION invoice);
- `POST /billing/upgrade`;
- `POST /billing/extra-seats`;
- `POST /billing/plan` (a free trial change or a downgrade);
- `GET /billing/invoices`, `GET /billing/invoices/:id`;
- `POST /billing/cancel`;
- `POST /billing/export-request`.

- [ ] **Step 1 (tests first):**
  - **Unit (`pricing.ts`):** every quote formula, including annual seats at 12×, ceil rounding, upgrade after an early renewal (remaining > interval), and a period start for each status.
  - **E2e (FakeClock):**
    - checkout in TRIALING day 3 → invoice amount BASIC monthly; `applyPayment` (called through a test-only helper until Task 5) → ACTIVE, `periodEndsAt = trialEndsAt + 1 month`;
    - renewal missed → GRACE → checkout → pay → `periodEndsAt = old + 1 month`;
    - READ_ONLY → pay → starts at `now`;
    - Review Focus 2 both ways;
    - upgrade mid-period amount; second quote voids the first (Review Focus 4); paying the voided invoice → payment recorded, plan unchanged, `PAYMENT_UNAPPLIED`;
    - downgrade blocked with the project list, then allowed after archiving;
    - extra-seat PATCH raise refused outside the trial and allowed inside; purchase → paid → `extraSeats` up;
    - cancel → CANCELLED, open invoices voided, writes refused; export request once;
    - a non-MANAGEMENT role gets 403 on every billing write;
    - two concurrent `applyPayment` calls for one invoice → one applied.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Run the full api e2e. Expected: PASS.
- [ ] **Step 5:** D-050, D-051. Commit `feat(api): billing quotes, invoices, upgrade, downgrade, extra seats, cancellation (D-050, D-051)`.

### Task 5: Payment providers, webhooks, the platform database role

**Files:**
- Create: `apps/api/src/billing/providers/{payment-provider.ts,fake.provider.ts,paystack.provider.ts,provider.registry.ts}` with tests and fixtures (`apps/api/src/billing/providers/__fixtures__/paystack-*.json`).
- Create: `apps/api/src/billing/webhooks.controller.ts`.
- Create: `apps/api/src/platform/platform-directory.service.ts` (the only reader of `unsafeCrossTenantPlatform`: `findAttemptByRef`, `recordEvent`, plus Task 6's listing methods).
- Modify:
  - `main.ts` and `test/helpers/app.ts` (`rawBody: true`);
  - `config/env.ts`: `PAYMENT_PROVIDER`, `PAYSTACK_SECRET_KEY`, `FAKE_PAYMENT_SECRET`, `PLATFORM_DATABASE_URL`, `PUBLIC_WEB_URL` for callbacks; production refuses fake;
  - `prisma.service.ts` (the third client and the boot guard);
  - the root `.eslintrc.cjs` rule (new name) and the `apps/api/.eslintrc.cjs` override for the one file;
  - `docker/init-db.sql`, `.env.example`, `.github/workflows/ci.yml` (role creation and env in both jobs; **pushing needs the gh `workflow` scope**);
  - `tenant-context.ts` (`userId: string | null`) and its callers;
  - the audit service.
- Migration `…_m6_platform_role`: role policies and grants (D-053). The role itself is created by `init-db.sql` and CI, like `raseed_auth`.
- Docs: D-052 and the D-053 database part.

- [ ] **Step 1 (tests first):**
  - **Unit:**
    - Paystack: request bodies for card and M-Pesa match the fixtures; signature verify passes on a good one and throws on a tampered one; `charge.success` → parsed; other events → null; kobo→KES conversion.
    - Fake round-trip.
    - The boot guard refuses `fake` in production.
  - **E2e:**
    - pay CARD (fake) → REDIRECT url; `POST /billing/fake/complete` → ACTIVE;
    - the same webhook replayed → one payment;
    - two attempts both paid → one applied, one unapplied;
    - unknown ref → 200 and an `UNMATCHED` event;
    - bad signature → 401;
    - currency USD → ignored;
    - the platform client: `SELECT` on `movements` → permission denied; on `invoices` → sees both tenants;
    - the boot guard checks the new connection.
  - **Lint:** a spec reading `unsafeCrossTenantPlatform` outside the allowed file fails `pnpm lint`. Prove it once, then remove the probe.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. Create the role locally (the user's dev DB: run the same SQL as `init-db.sql` through the owner connection), apply the migrations and run the drift check. **Step 4:** Full api e2e. Expected: PASS.
- [ ] **Step 5:** D-052. Commit `feat(api): payment providers (fake, Paystack), idempotent webhooks, platform database role (D-052)`.

### Task 6: Platform admin API and the full export

**Files:**
- Create: `apps/api/src/platform/{platform.module.ts,platform-auth.controller.ts,platform-auth.guard.ts,platform-auth.decorator.ts,platform.controller.ts,platform.service.ts,full-export.service.ts}`.
- Create: `apps/api/scripts/create-platform-admin.ts` and the package script.
- Modify: `config/env.ts` (`PLATFORM_JWT_SECRET`), the throttle (login limiter shared).
- Docs: D-053.

- [ ] **Step 1 (tests first, e2e):**
  - Platform login: rate-limited; a wrong password gives 401 `INVALID_CREDENTIALS`.
  - Review Focus 6, both directions.
  - Companies list shows the effective status (a stale TRIALING row past its trial shows READ_ONLY).
  - Manual bank payment → ACTIVE, with a tenant audit row whose `actorId` is null and `after.platformAdminId` is set.
  - Setup fee → a PAID `SETUP_FEE` invoice.
  - Export refused before the request; allowed once after it, and the workbook has every sheet named in D-053 with row counts matching the DB; a second attempt gives `EXPORT_ALREADY_USED`.
  - A failed build (injected) leaves `exportUsed` false.
  - The create-admin script creates the row and refuses a duplicate email.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Full api e2e. Expected: PASS.
- [ ] **Step 5:** D-053. Commit `feat(api): platform admin: login, companies, manual payments, setup fees, cancellation export (D-053)`.

### Task 7: Web: billing page, banners, read-only UI, offline pause

**Files:**
- Create:
  - `apps/web/src/routes/Billing.tsx` and `FakeCheckout.tsx`;
  - `apps/web/src/components/SubscriptionBanner.tsx`;
  - `apps/web/src/auth/useSubscription.ts`.
- Modify:
  - `App.tsx` (routes), `AppNav.tsx` (Billing for MANAGEMENT);
  - `AppHeader.tsx` (the banner), `Dashboard.tsx` (drop the placeholder);
  - `useDownload.ts`;
  - `api/client.ts` (a `SUBSCRIPTION_READ_ONLY` error triggers a `/me` refetch);
  - `offline/sync.ts` (pause), `offline/reference.ts` and `session.ts` (`writable`);
  - the read-only sweep: `MovementEntry`, `Catalog`, `ItemForm`, `CategoryPanel`, `Users`/`AddUserForm`/`UserRow`, `Projects`, `ProjectLists`, `Plan`, `Assets`/`AssetDialogs`, `TransferNew`, `TransferDetail` (receive), `Imports`, `CompanySettings`, `CustomFieldsSettings`, `EditRequests`, `VoidDialog`, `ItemCard` (export button).
- Locales: en and ar for all new copy (`billing.json` namespace plus `common`), with Arabic plurals in six forms and Western digits.
- Docs: D-054 (web part).

- [ ] **Step 1 (tests first, vitest):**
  - **Banner:** each state; GRACE dismissal for the day only; MANAGEMENT link versus "ask your manager".
  - **Billing:**
    - the trial plan switch;
    - upgrade showing the quote;
    - downgrade blocked list;
    - pay by M-Pesa polling to PAID (fake timers);
    - card redirect (`window.location.assign` called);
    - cancel needs a typed confirmation;
    - export request is visible only when CANCELLED.
  - **Read-only:** each swept component's primary control is disabled with the reason when `writable` is false; `useDownload` makes no request.
  - **Sync:** a `SUBSCRIPTION_READ_ONLY` result keeps the command in the outbox, creates no issue, and stops the run.
  - **Offline entry:** refused when the snapshot says not writable.
  - **RTL:** `pnpm lint:rtl` clean.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Web suite, lint, typecheck: PASS.
- [ ] **Step 5:** Commit `feat(web): billing page, subscription banners, read-only UI and sync pause (D-054)`.

### Task 8: Web: platform admin

**Files:**
- Create:
  - `apps/web/src/platform/{PlatformApp.tsx,PlatformLogin.tsx,Companies.tsx,CompanyDetail.tsx,platformClient.ts}`;
  - a route subtree `/platform/*` mounted outside the tenant `AuthProvider` and `RequireAuth`.
- Locales: a `platform.json` namespace in en and ar.

- [ ] **Step 1 (tests first, vitest):**
  - Login stores the token in memory only (not in localStorage).
  - A 401 returns to the login page.
  - Companies list renders statuses.
  - Record payment (form validation, success refresh).
  - Setup fee suggests 20,000 and 30,000.
  - Export button only when requested and unused, and downloads.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Web suite: PASS.
- [ ] **Step 5:** Commit `feat(web): platform admin screens (D-053, D-054)`.

### Task 9: Browser test, full gate, close-out

**Files:** `e2e/m6-subscriptions.spec.ts`, `playwright.config.ts` env (`PAYMENT_PROVIDER=fake`, `FAKE_PAYMENT_SECRET`, the platform DB URL), `docs/M6-CLOSEOUT.md`, `HANDOVER.md` §17, `docs/AGENT-HANDOVER.md`.

- [ ] **Step 1: Browser test:**
  1. Sign up, then see the trial on the billing page.
  2. Owner SQL moves `trialEndsAt` into the past (the browser suite's simulated clock is the stored timestamp).
  3. After a reload, the READ_ONLY banner shows; the entry screen and report exports are disabled; an API POST from the page gives 403.
  4. Billing → Pay by card → fake checkout → Pay → back on billing → ACTIVE, and the entry screen works.
  5. A platform admin, created by the script in global setup, logs in at `/platform`, sees the company ACTIVE, and records a setup fee.
- [ ] **Step 2:** Read `.github/workflows/ci.yml` and run every step locally, in order: lint (with `lint:rtl`), typecheck, build (with `check-sw`), unit tests, api e2e (alone), guard, browser.
- [ ] **Step 3:** Final whole-branch review, then one fix wave.
- [ ] **Step 4:** Write `docs/M6-CLOSEOUT.md` (suites table, delivered, every ruling verbatim with its cost, Owed to you, known gaps, deferred). Tick HANDOVER §17's last line with a residue paragraph. Update `docs/AGENT-HANDOVER.md` and the memory.
- [ ] **Step 5:** Push the branch and open the PR "M6: subscriptions". **Do not merge** until the user says so.
