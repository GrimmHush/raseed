# M6 close-out — subscriptions

Written at the end of the M6 session so the next one can start from this file rather than from
the ledger. Branch `m6-subscriptions`, off `master` at `83d097c` (the agent handover after M5). Its
commits run from the plan (`ed5aaf7`) through:
- the F-8/F-9 fixes (Task 1);
- the clock, the state machine and the billing schema (Task 2);
- read-only enforcement (Task 3);
- billing (Task 4);
- the platform database role (Task 5a);
- the payment provider seam and webhooks (Task 5b);
- the platform admin API (Task 6);
- Paystack (Task 5c);
- the web banner and read-only sweep (Task 7a);
- the billing page (Task 7b);
- the platform admin screens (Task 8);
- the browser test (Task 9);
- the final fix wave after the whole-branch review;
- this close-out.

`git log --oneline 83d097c..m6-subscriptions` lists them. M6 is HANDOVER §5, §6 and §16 row M6:
trial, plans, upgrade/downgrade, extra seats, a payment provider, webhooks, grace, read-only
enforcement (including exports), the cancellation export and a platform admin.

The binding spec is still `HANDOVER.md`. Where this file disagrees with it, HANDOVER wins.

## State of the suites

These counts were taken after the final fix wave (`f879227`). Each step ran on its own in
`.github/workflows/ci.yml` order, and each was green before the next started:
1. `pnpm lint` (includes `lint:rtl`)
2. `pnpm typecheck`
3. `pnpm build` (includes `check-sw`)
4. the shared, api unit and web unit suites
5. the api e2e suite, run alone
6. `pnpm test:e2e:guard`
7. `pnpm test:e2e:browser`

The api e2e and browser suites share the test database, so run them one after the other.

| suite | count | command |
|---|---|---|
| lint, typecheck, build | clean | `pnpm lint`, `pnpm typecheck`, `pnpm build` |
| shared | 279 | `pnpm --filter @raseed/shared test` |
| api unit | 503 | `pnpm --filter @raseed/api test` |
| web | 916 | `pnpm --filter @raseed/web test` |
| api e2e | 1,051 across 53 suites | `pnpm --filter @raseed/api test:e2e` |
| database guard | 5 | `pnpm test:e2e:guard` |
| browser | 12 (M0–M5's 11, plus `e2e/m6-subscriptions.spec.ts`) | `pnpm test:e2e:browser` |

That is 2,766 tests (279 + 503 + 916 + 1,051 + 5 + 12):
- 2,335 at the end of M5;
- 2,734 at Task 9's gate;
- the final wave added 32.

One intermediate commit, `21b4196`, has one red api unit test, the Paystack initialize fixture. The
next commit, `f879227`, fixes it. HEAD is green; this matters only to `git bisect`.

## What M6 delivered

- **The subscription state machine (D-048).**
  - `resolveSubscription(row, now)` in `packages/shared/src/subscription.ts` is pure. It derives TRIALING → ACTIVE → GRACE (5 days) → READ_ONLY, and CANCELLED, from the stored row and an injectable `Clock`.
  - `SubscriptionService.current()` writes the resolved state through with a compare-and-set, audited with a null (system) actor.
  - Tests drive it with a fake clock. That is §16's acceptance gate: "state machine fully tested with simulated clocks".
- **Read-only enforcement (D-049).**
  - Every route is classed read, write, export or exempt. A route-inventory e2e test fails on any unclassified route.
  - Write and export routes are refused with 403 `SUBSCRIPTION_READ_ONLY` after the clock write-through commits.
  - Manual-transaction routes (import upload, pay) are pre-checked before the body streams.
  - `/sync/commands` refuses per command (REJECTED `SUBSCRIPTION_READ_ONLY`), and the web pauses sync instead of filing sync issues.
  - The web disables write controls with the reason (`Button writes`, `WriteLink`, `ReadOnlyReason`). Downloads are refused client-side, and `@media print` hides `main`.
- **Billing (D-050, D-051).**
  - Integer KES with BigInt ceiling proration over 30 or 365 days.
  - A quote is shown before any invoice exists, and only one open quote is allowed.
  - Checkout from any state, including CANCELLED. It is idempotent: a second "Renew now" returns the same open invoice.
  - Upgrade (prorated) and extra seats.
  - Immediate downgrade with a fit check (`PLAN_DOWNGRADE_BLOCKED` lists what to archive).
  - Immediate cancellation and a one-time export request.
  - `applyPayment` is the one function that applies a payment. It takes an advisory lock and a replay check, records the payment first, re-quotes at payment time and applies the payment. If it cannot apply, it records why (`PAYMENT_UNAPPLIED`).
- **Payment providers (D-052).**
  - A `PaymentProvider` seam with two implementations:
    - a fake provider for dev and test, refused unless `NODE_ENV` is `development` or `test`;
    - Paystack: M-Pesa STK and card redirect, with an `x-paystack-signature` HMAC-SHA512 webhook over the raw body.
  - `POST /billing/webhooks/:provider` is idempotent, and its outcomes are logged in `payment_events`.
  - The provider HTTP call runs outside the database transaction.
- **A fourth database role (D-055).** `raseed_platform` has SELECT-only access to companies, subscriptions, invoices, payments, payment attempts and plans, and read-write access to platform admins and payment events. It is reached only through `PlatformDirectoryService`, a lint-restricted cross-tenant client. Every tenant write a platform action makes runs on the app role in a system tenant context.
- **Platform admin (D-053).**
  - A separate realm: its own table, `PLATFORM_JWT_SECRET`, audience `raseed-platform`, a 1-hour token held in memory, and a CLI `platform:create-admin`.
  - A companies list showing the resolved status.
  - Manual payments, setup fees (20,000 / 30,000 suggested, editable, guarded against a duplicate reference), and the one-time full cancellation export (19 sheets, compare-and-set `exportUsed`) with a reset.
  - The unmatched webhook events list.
  - The web screens live under `/platform`, outside the tenant providers.
- **The web billing experience (D-054).**
  - `/settings/billing` (MANAGEMENT only): plan table, quote-then-pay, M-Pesa polling, card redirect and return ("Confirming your payment…"), the downgrade-blocked list, extra seats, cancellation by typing the company name, and the export request.
  - A trial or grace banner.
  - `/me` is re-read on focus, on `online` and every 5 minutes, so other users' screens unlock after a payment.
- **Ops.** `docs/OPERATIONS-M6.md` is the operator runbook for an existing database: role, grants, env, migrations, first admin and the Paystack webhook URL.

## Decisions added this milestone

| D-entry | Title |
|---|---|
| D-048 | The subscription state machine and the clock |
| D-049 | READ_ONLY enforcement |
| D-050 | Pricing, invoices and what a payment does |
| D-051 | Downgrade and cancellation |
| D-052 | The payment provider seam, the fake provider and idempotent webhooks |
| D-053 | The platform-admin realm |
| D-054 | The web billing experience |
| D-055 | A fourth database role for platform administration and payment webhooks |

## Rulings, quoted in full

These are the plan's rulings (M6-a to M6-n), then the execution rulings in the order they were made.
Each says what it costs if it is wrong.

### Plan rulings

- **Ruling M6-a:** an annual extra seat is 12 × monthly; §5 states the 10× discount for plans only.
  *Cost if wrong:* annual seat buyers overpay by two months' seat price, which is a constant to
  change.
- **Ruling M6-b:** a payment for a VOID or PAID invoice, or a short payment, is recorded and left
  **unapplied** (`PAYMENT_UNAPPLIED` audit, shown to the platform admin). Refunds and credits are
  handled outside the app. *Cost if wrong:* manual refund work for the owner, and no in-app credit
  balance.
- **Ruling M6-c:** no automatic charging. Renewal is a checkout the company starts (M-Pesa STK
  push needs the payer's PIN each time anyway). The banners and the billing page prompt it.
  *Cost if wrong:* companies lapse into GRACE more often. Card auto-renew would need Paystack
  authorizations.
- **Ruling M6-d:** a downgrade takes effect immediately, with no refund for the rest of the period.
  *Cost if wrong:* a downgrade at period end would need a scheduled-change field.
- **Ruling M6-e:** cancellation is immediate, not at period end. The rest of a paid period is
  forfeited (client question). *Cost if wrong:* customers lose paid days. Cancel-at-period-end
  would need a scheduled flag.
- **Ruling M6-f (HANDOVER Q4):** the first real provider is **Paystack**. It serves Kenya in KES
  with M-Pesa (STK through its charge API) and cards, and its webhooks are HMAC-SHA512 over the raw
  body (`x-paystack-signature`). *Cost if wrong:* a second `PaymentProvider` adapter. The seam
  exists.
- **Ruling M6-g:** the platform token is kept in memory only, so a reload means signing in again.
  *Cost if wrong:* operator inconvenience only.
- **M6-h:** trial end goes straight to READ_ONLY, with no grace (client question). *Cost if
  wrong:* a one-line change in `resolveSubscription`.
- **M6-i:** §6's reminders are in-app banners only. There is no email or SMS, because Q7 is open
  and there is no mail infrastructure. *Cost if wrong:* a company that never opens the app lapses
  unwarned.
- **M6-j:** "no printing" is satisfied by refusing PDF exports. The app has no `window.print`
  path, and browser print of a screen cannot be prevented, only discouraged. A `@media print` rule
  hides `main` when not writable. *Cost if wrong:* a determined user can screenshot. Nothing
  stronger exists for a web app.
- **M6-k:** proration divides by 30 or 365 days while periods are calendar months, so a day-0
  upgrade in a 31-day month charges about 103% of the difference. This is accepted as simple and
  predictable. *Cost if wrong:* small over- or under-charges per upgrade.
- **M6-l:** `exportUsed` is set when the workbook is built and served. If the download fails on
  the admin's side, the platform admin can reset it with
  `POST /platform/companies/:id/export/reset` (audited). That is cheaper than a delivery
  handshake. *Cost if wrong:* none beyond an operator step.
- **M6-m:** PWA builds older than M6 turn `SUBSCRIPTION_READ_ONLY` sync refusals into sync issues
  rather than pausing. They are Retry-able after payment. *Cost if wrong:* clutter on stale
  devices until they update.
- **M6-n:** entries paused through a long READ_ONLY can meet `BACKDATE_NOT_ALLOWED` once sync
  resumes (the M5-P1 grace question widens). *Cost if wrong:* a stores manager re-enters them.

### Execution rulings

- Ruling P-1: Task 2's schema includes `payments.providerEventId` (nullable) and unique `(companyId, provider, providerEventId)` now, so 5b needs no second payments migration — A1 binds — cost if wrong: none (a nullable column).
- Ruling P-2: Task 2 gives `AuditService.record` an optional `actorId?: string | null` override (explicit null = system actor); clock write-through uses null with `after.source: 'clock'` — D-048 says actor null — cost if wrong: one audit column semantics.
- Ruling P-3: A4 binds for manual routes (interceptor pre-check); manual routes also pass access to their own verify (defence in depth) — cost: one extra short tx per manual request.
- Ruling P-4: A3's invoice voiding lands in Task 4 — cost: none.
- Ruling P-5: Task 6 includes `POST /platform/companies/:id/export/reset` (M6-l) — cost: none.
- Ruling P-6: briefs for 5a/5b/5c/7a/7b are composed by the controller from Task 5/7 text + amendments, since the brief script extracts whole tasks.
- Ruling T2-a: keep the payments amountKes > 0 CHECK — a zero payment has no meaning and D-050's "recorded first, always" concerns valid payments — cost if wrong: one CHECK to drop.
- Ruling T2-b: Task 3 updates fixtures that create ACTIVE subscriptions with null periodEndsAt (entitlements.limits:29, entitlements.lock:80) to carry a future periodEndsAt — cost: none.
- Ruling T3-a: verify(db, auth, gate?) with status from SubscriptionService.current() and the refusal thrown after commit (so the clock write-through persists) is accepted over the plan's verify(db, auth, access, now) — same behaviour, one source of truth — cost if wrong: a refactor of one signature.
- Ruling T3-b: subscription resolved only on write/export requests (plus /me, /sync/reference) rather than every request — reads need no gate; the stored row lags further for read-only browsing, which D-048 already allows — cost: platform views must resolve (already required).
- Ruling P-7: raseed_platform gets SELECT-only (FOR SELECT policies) on companies/subscriptions/invoices/payments/payment_attempts + plans, RW on platform_admins/payment_events; every tenant write from a platform action runs via runInTenant on the app role (system context) — least privilege; supersedes D-053's FOR ALL wording — cost if wrong: one grant migration.
- Ruling T4-a: new code BILLING_ACTION_UNAVAILABLE (409 {status, reason}) for billing refusals the plan named no code for — append-only codes, one generic is fine — cost: a later split into specific codes.
- Ruling T4-b: payment effect computed at Clock.now() at apply time, not stored paidAt — Review Focus 2 ("start recomputed at payment"); for a late-recorded bank transfer it errs toward the customer (period from now) — cost: a few days of service given away in rare manual cases.
- Ruling T4-c: broader invoice voiding (any extraSeats change, any plan change, archive voids that project's seat invoices) and re-pricing of upgrades accepted — strictly safer than A3 — cost: an extra re-checkout.
- Ruling T5b-a: requiresEmail on the provider interface, 503 for PAYMENT_PROVIDER_UNAVAILABLE, 200 for pay — accepted — cost: none.
- Ruling T5b-b: fake provider's in-memory method map (CARD after restart) accepted — fake is dev/test only.
- Ruling T6-a: platform reads and sign-in are logged, not audited; tenant-affecting platform writes audit in the tenant log (actor null, after.platformAdminId) — no platform audit table in M6 — cost: platform-side actions not queryable in-app (M7 could add a table).
- Ruling T6-b: the full export must also carry customer data D-053's list missed: project list entries and per-project item settings (minimums). Import jobs and sync commands are technical metadata and stay out — §6 "full export of their data" — fix round for T6.
- Ruling T6-c: setup-fee method optional (default BANK_TRANSFER) and GET /platform/payment-events/unmatched accepted — cost: none.
- Ruling T6-d: D-055's call-site count must be corrected to match (8) — honesty of the guard comment is the D-003 discipline — fix round for T6.
- Ruling T5c-a: keep the documented x-paystack-signature (HMAC-SHA512) scheme; Paystack's newer Paystack-Signature (t=, v1=kid:hex, whsec_ per-endpoint secret, 2026-11-02) is a go-live decision for the owner — close-out "Owed to you" — cost: one parser + env var later.
- Ruling T5c-b: requiresMpesaPhone on the interface and new code PAYMENT_REQUEST_DECLINED (422) accepted — cost: none.
- Ruling T7a-a: a paused sync reuses the `retry` outcome (30 s → 5 min backoff, /me refetch each time) rather than a new `paused` outcome — after payment the next run sends within ≤5 min or on any manual trigger — cost: up to 5 min delay after payment.
- Ruling T7a-b: offline `writable` read from the cached reference only in cold-start offline mode; a merely-offline device keeps its last /me value (same source of truth, fresher) — cost: none.
- Ruling T8-a: platform console shows days in Africa/Nairobi (no company context; the operator's zone), expiry noticed at next 401, plan codes untranslated, export gated on requested+unused (server enforces CANCELLED) — accepted — cost: cosmetic.
- Ruling F-a: I2 fixed by exempting project archive from the read-only gate (it only reduces usage) — smallest unblock — cost if wrong: a read-only company can archive (no data loss; archive is reversible only via support since there is no unarchive path).
- Ruling F-b: I3 fixed by idempotent SUBSCRIPTION checkout (same plan+interval+amount returns the open invoice) — cost: none.
- Ruling F-c: archive exempted from read-only on the API only — the web has no archive button today, so the over-limit renewal trap is unblocked only via API/support until an archive UI exists — cost if wrong: a stuck customer needs support (owed to you).

The final fix wave's later edit (M1) also lets a company's export request reset once it resubscribes
from CANCELLED, and changes `canExport` on the platform screen to require CANCELLED.

## Owed to you, not to the code

1. **Client questions.**
   1. **Cancellation is immediate (M6-e).** The rest of a paid period is forfeited. Should it be
      cancel-at-period-end instead?
   2. **No grace after the trial (M6-h).** The trial goes straight to READ_ONLY. Should it get the
      5-day grace that a paid period gets?
   3. **An annual extra seat costs 12 × monthly (M6-a).** §5 gives the 10× discount to plans only.
      Should seats get it too?
   4. **Downgrade is immediate with no refund (M6-d).**
   5. **Reminders are banners only (M6-i).** Email or SMS needs Q7 (domain) and a mail provider.
2. **Owner decisions before go-live.**
   1. **Paystack (Q4 / M6-f) is unverified against a live sandbox.** The adapter follows Paystack's
      documented API and is tested against recorded fixtures. Before go-live, run one STK and one
      card payment in Paystack test mode, and point the webhook at
      `https://<api-host>/billing/webhooks/paystack`.
   2. **Paystack's newer `Paystack-Signature` webhook scheme (T5c-a).** Paystack announced
      `t=`, `v1=kid:hex` and a per-endpoint `whsec_` secret on 2026-11-02. The code verifies the
      documented `x-paystack-signature`. Decide which scheme to enable before go-live; the newer one
      needs one parser and one env var.
   3. **Project archive has no button in the web app (F-c).** A READ_ONLY company that is over a
      smaller plan's project limit can only archive through the API or with support. A Projects
      screen archive control is a small follow-up.
   4. **Unapplied payments have no in-app tooling (M6-b).** Refunds, re-allocation and credit
      notes are done by hand, outside the app.
3. **Still owed from earlier milestones.** See `docs/AGENT-HANDOVER.md` §7: Q1–Q8, the M4a, M4b
   and M5 confirmations, and the M5-P1 back-date grace (widened by M6-n).
4. **A native Arabic speaker's review of every new M6 string.** It is welcome but not blocking
   (D-029):
   - `apps/web/src/locales/ar/billing.json`;
   - `apps/web/src/locales/ar/platform.json`;
   - the 14 new `errors.json` codes, from `SUBSCRIPTION_RENEWAL_DUE` through `SETUP_FEE_ALREADY_RECORDED`, among them `PLAN_DOWNGRADE_BLOCKED`, the `EXPORT_*` codes, `BILLING_EMAIL_REQUIRED`, `BILLING_ACTION_UNAVAILABLE` and `PAYMENT_REQUEST_DECLINED`;
   - the new audit action labels.

## Known gaps

- **Some audit rows from a manual payment read "System".** The effect rows (`INVOICE_PAID`,
  `SUBSCRIPTION_RENEWED` and others) carry no `platformAdminId`. The payment row itself names the
  admin. Adding `platformAdminId` to the effect audits would close it (D-053).
- **An idempotent renewal keeps its original description.** The returned invoice's description
  shows the original period dates. The payment recomputes the period from the subscription row, so
  this is cosmetic.
- **Archiving a project voids an open renewal invoice.** By A3, archive voids OPEN invoices
  because the seat total changes, and since F-a a READ_ONLY company can archive. A company that
  archives while an M-Pesa prompt on its renewal is still in flight would see a late approval
  recorded as unapplied (`INVOICE_NOT_OPEN`). The billing page asks a company to archive before it
  renews, so the order normally avoids this.
- **A card return for an invoice that was voided or cancelled on Paystack's page** shows
  "Confirming your payment…" for the full 2 minutes before the timeout message.
- **Two 5-minute timers.** Offline-capable roles run the sync engine's tick and the `/me` refresh
  side by side.
- **Each browser-suite run leaves one extra platform admin** in the test database.
- **Deferred minors from the task reviews.** Each was triaged by the final review as "leave":
  - the subscription compare-and-set omits `trialEndsAt` (there is no trial-extension flow);
  - concurrent pay-attempt numbering is untested (the company lock serialises it);
  - phone numbers are only presence-checked before the attempt row;
  - a Paystack 404 maps to 422;
  - a pause in sync keeps filing results already in the batch;
  - `WriteLink` has no `aria-describedby`;
  - the banner dismissal day is computed at render;
  - submitting an empty email re-sends the request;
  - the web phone check is looser than the server's;
  - a test fixture uses plan id `GROWTH`;
  - the platform screens have no client-side `paidAt` check;
  - the `login.expired` key is unused;
  - raw webhook outcome strings are shown untranslated;
  - the tenant refresh cookie (path `/`) rides along on `/platform` calls, which is harmless because platform routes read only the bearer.

## What is deferred, and to where

- **M7, the full export.** It builds two xlsx files in memory and uses a long IN-list. The platform guard selects `passwordHash`, `maxRowsPerSheet` is mutable, and the CLI spawn test needs a fresh shared `dist`. All of this is parked from Task 6 for the performance pass.
- **M7, platform audit.** There is no platform-side audit table (T6-a), and platform-admin management (deactivate, password reset) is CLI-only.
- **M7, deployment.**
  - Follow `docs/OPERATIONS-M6.md`: create `raseed_platform` with a real password, grant it CONNECT on the production database, and set `PLATFORM_DATABASE_URL`, `PLATFORM_JWT_SECRET`, `PAYMENT_PROVIDER` with its key, and `PUBLIC_WEB_URL`.
  - Then run the migrations and `platform:create-admin`.
  - The webhook path sits behind the `/api` reverse proxy.
  - `NODE_ENV=production` must be set.
- **HANDOVER §17.** "Trial 7d, grace 5d, read-only without download, cancellation one-time export" is ticked, with its residue noted. "No copyable file" stays M7's.

## To resume

```bash
cd "D:/Projects/Inventory System"
git checkout m6-subscriptions   # if not yet merged
pnpm install
pnpm --filter @raseed/api exec playwright-core install chromium
docker compose up -d
# An existing dev volume predates the platform role. As the superuser, run docker/m6-platform-role.sql once,
# and set PLATFORM_DATABASE_URL (plus PLATFORM_JWT_SECRET, PAYMENT_PROVIDER=fake, FAKE_PAYMENT_SECRET,
# NODE_ENV=development) in .env and .env.test before deploying the migrations:
pnpm --filter @raseed/api db:deploy && pnpm --filter @raseed/api db:deploy:test
pnpm lint && pnpm typecheck && pnpm build && pnpm test   # expect the table above
pnpm --filter @raseed/api test:e2e && pnpm test:e2e:guard && pnpm test:e2e:browser   # one after the other
```

The working notes, with every task brief, report and review round, are git-ignored scratch, so
they are not part of the record. The rulings above are quoted in full here, and D-048 to D-055
carry the decisions.
