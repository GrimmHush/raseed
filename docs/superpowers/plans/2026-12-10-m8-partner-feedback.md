# M8 Partner Feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build what the business partner asked for on 2026-12-10, the code items that come with it, and a corrected manual:
- Enterprise capped at 5 projects, and paid extra projects on every plan;
- USD reference prices;
- a currency setting per company;
- password change, a forced change of temporary passwords, a Management reset, and forgot-password by email;
- one Arabic term per concept.

**Architecture:**
- **Extra projects** copy the extra-seat machinery in `billing/` and `entitlements/`. There is a new `EXTRA_PROJECT` invoice kind, a counter on `subscriptions`, and a per-plan price (5,000 KES on every plan today).
- **Company currency** is a label only, stored on `companies` like `timezone`. It never converts amounts. Subscription billing stays in KES.
- **The forced password change** sits in `TenantSessionCheck.verify`, next to the `sessionVersion` check. Allowed routes carry a decorator, and a route-inventory test enforces it the same way the read-only gate is enforced.
- **Email** goes through a provider seam shaped like `PaymentProviderRegistry` (`fake` | `resend` | unset).

**Tech Stack:** NestJS 10, Prisma 6, PostgreSQL 16 (FORCE RLS), React 18 + Vite 6 + Tailwind 3 + i18next, Dexie, Playwright, Jest/Vitest, zod in `@raseed/shared`.

**Spec:**
- `docs/raseed-checklists/00-AUDIT.md`: gaps 1 and 29–37.
- The items tagged *(added 2026-12-10, partner feedback)* in checklists 01, 05–09, 13, 15, 20, 21 and 23.
- `HANDOVER.md`, which wins on business rules.

## Global Constraints

- **Prices** (whole KES, in the DB `plans` row, seeded by `prisma/seed.ts`):
  - BASIC 10,000/100,000, PROFESSIONAL 18,000/180,000, ENTERPRISE 30,000/300,000;
  - extra seat 2,000/month;
  - **extra project 5,000/month on every plan** (BASIC, PROFESSIONAL and ENTERPRISE);
  - ENTERPRISE `maxProjects` = **5**.
- **USD reference prices** (display only, whole dollars):
  - BASIC 75/750, PROFESSIONAL 140/1,400, ENTERPRISE 230/2,300;
  - extra seat 15/month, extra project 40/month.
  - Copy: EN "$75/month, or the equivalent in local currency"; AR «75 دولارًا شهريًا أو ما يعادلها بالعملة المحلية».
- **Company currencies:** exactly `KES | EGP | TRY | USD`, default `KES`.
  - AR labels: KES «شلن», EGP «جنيه», TRY «ليرة», USD «دولار».
  - EN labels: the ISO code.
- **Passwords:** `passwordField` = 12 to 128 characters (`packages/shared/src/schemas/auth.ts`). Reuse it, never redefine it.
- **Reset tokens:** 32 random bytes, base64url in the link, stored as a SHA-256 hex digest, valid **30 minutes**, single use. A new request voids the earlier unused tokens.
- **Reset link:** `${PUBLIC_WEB_URL}/reset-password?token=<token>`.
- **Arabic terms:** «المؤسسات» for ENTERPRISE (never «المؤسسية»), «قيد الشحن» for IN_TRANSIT (never «قيد النقل»).
- **Code rules:**
  - Every new tenant table gets FORCE RLS with the `tenant_isolation` policy, as in `prisma/migrations/20261107054430_m0_rls`.
  - Every new route gets an explicit `@Roles` (or `@Public`) and a subscription access class (`subscription-access.decorators.ts`).
  - Every new user-facing string goes in both `locales/ar` and `locales/en` (key parity test).
  - Logical CSS only (`scripts/check-logical-css.mjs`).
  - Western digits through `formatInt`/`formatMoney`.
- **Rulings:** record each one in `docs/DECISIONS.md` from **D-067** on. Rulings marked **[owner]** go on the close-out's "Owed to you" list.

## Rulings made here (record as D-067 onward)

- **R1** Every plan can buy extra projects beyond its `maxProjects` (owner, 2026-12-10). The price lives on each plan row (`plans.extraProjectPriceKes`, 5,000 on all three today), so it can differ by plan later without a code change.
- **R2** [owner] An annual extra project costs 12 × the monthly price, like seats (M6-a).
- **R3** No grandfathering: the app is not live and no company is over its limit (owner, 2026-12-10). The migration needs no data fix. A company over its limit for any other reason keeps its projects and cannot add more until active projects < `maxProjects + extraProjects`.
- **R4** `subscriptions.extraProjects` follows `projects.extraSeats` (D-050):
  - raised freely while TRIALING; outside the trial a raise is bought (`EXTRA_PROJECT` invoice);
  - lowered at any time if active projects still fit;
  - included in every SUBSCRIPTION renewal amount.
- **R5** Extra projects carry across plan changes, because every plan offers them. A plan change must fit the target plan's `maxProjects + extraProjects`, and the count is never reset by a plan change.
- **R6** USD prices are display only and live in `plans`. Every invoice, payment and Paystack charge stays in KES. Real USD billing waits on Paystack ([owner], checklist 13).
- **R7** The company currency can be changed by MANAGEMENT only while the company has **no movements**. After that the API refuses with `CURRENCY_LOCKED`. It changes labels only. Billing screens keep KES.
- **R8** Forgot-password works by email only. Phone-only users see "ask your company's administrator", and MANAGEMENT resets their password (temporary password plus a forced change).
- **R9** `EMAIL_PROVIDER` accepts `fake` | `resend` | unset.
  - Unset: forgot-password still answers 202 and sends nothing.
  - Production refuses `fake`, as D-058 does for payments.
  - Staging stays unset until a domain exists ([owner] Q7).
- **R10** Changing a password, through the self-service change or a reset link, bumps `sessionVersion`, which signs out other devices. The self-service change returns fresh tokens for the calling device.

## Review Focus

1. **A user with `mustChangePassword` who opens the app offline with an unsynced outbox.** Their queued commands must not be lost: sync is refused with `PASSWORD_CHANGE_REQUIRED` and kept, then retried after the change. Test in Task 9.
2. **Two tabs: one changes the password, the other keeps working.** The other tab gets `SESSION_REPLACED`, not a crash or a loop. Test in Task 10.
3. **A reset link opened twice, or after a newer link was requested.** The second use and the older link both show "link expired or used", never a 500. Test in Task 11.
4. **A company paying for an extra project while a second request archives a project, or another purchase is already open.** One open quote at a time (`QUOTE_KINDS`), and the limit is checked under the company lock. Test in Task 4.
5. **Changing the currency after the first offline receipt was queued but not yet synced.** The server decides from movements in the DB, so the change goes through. The queued receipt then shows the new label, with no conversion. This behaviour is documented in the R7 decision entry. Test in Task 7.

---

### Task 1: One Arabic term per concept

**Files:**
- Modify: every `apps/web/src/locales/ar/*.json` value that contains «المؤسسية» or «قيد النقل»
- Modify: `apps/api/src/reports/report-labels.ts` and `apps/api/src/imports/import-labels.ts` if they contain either word
- Test: `apps/web/src/locales/locales.test.ts`

- [ ] **Step 1:** Add a test `it('uses one Arabic term per concept')`. It walks every AR catalogue value and expects no match for `/المؤسسية|قيد النقل/`.
- [ ] **Step 2:** Run `pnpm --filter @raseed/web test -- locales`. Expected: FAIL, naming «قيد النقل».
- [ ] **Step 3:** Replace the old words with «المؤسسات» and «قيد الشحن». Grep the API label files for the same words.
- [ ] **Step 4:** Run the test again (PASS), then `pnpm --filter @raseed/api test -- labels` (PASS).
- [ ] **Step 5:** Commit `fix(i18n): one Arabic term for Enterprise and in-transit`.

### Task 2: Plan data for extra projects and USD prices

**Files:**
- Create: `apps/api/prisma/migrations/20261210090000_m8_plans_extra_projects/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (Plan, Subscription, InvoiceKind)
- Modify: `apps/api/prisma/seed.ts`
- Modify: `packages/shared/src/enums.ts` (InvoiceKind)
- Modify: `packages/shared/src/schemas/billing.ts`
- Modify: `apps/api/src/billing/pricing.ts`
- Test: `apps/api/src/billing/pricing.test.ts`, `apps/api/test/seed.e2e-spec.ts` (create if absent)

**Interfaces:**
- Produces, Prisma:
  - `Plan.extraProjectPriceKes Int @default(5000)`, `Plan.monthlyPriceUsd Int`, `Plan.annualPriceUsd Int`, `Plan.extraSeatPriceUsd Int @default(15)`, `Plan.extraProjectPriceUsd Int @default(40)`
  - `Subscription.extraProjects Int @default(0)`, with `CHECK ("extraProjects" >= 0)` in the SQL
  - `InvoiceKind.EXTRA_PROJECT`
- Produces, `pricing.ts`:
  - `PlanPrices` gains `extraProjectPriceKes: number`
  - `subscriptionAmount(plan, interval, activeExtraSeats, extraProjects): number`. It adds `extraProjects × extraProjectPriceKes × seatMultiplier(interval)`.
  - `extraProjectAmount(plan, interval, qty, periodEndsAt, now): number`, prorated like `extraSeatAmount`.
- Produces, shared:
  - `billingPlanSchema` gains `extraProjectPriceKes`, `monthlyPriceUsd`, `annualPriceUsd`, `extraSeatPriceUsd`, `extraProjectPriceUsd`
  - `billingSummarySchema.subscription` gains `extraProjects`
  - `usage.projects.max` stays `maxProjects + extraProjects` (null when unlimited)

- [ ] **Step 1:** Write the pricing tests:
  - `subscriptionAmount(ENT, 'MONTHLY', 0, 2) === 40_000`
  - `subscriptionAmount(ENT, 'ANNUAL', 0, 1) === 360_000` (300,000 + 12 × 5,000)
  - `subscriptionAmount(BASIC, 'MONTHLY', 1, 3) === 27_000` (10,000 + 2,000 + 3 × 5,000)
  - `extraProjectAmount(ENT, 'MONTHLY', 1, now + 15 days, now) === 2_500`
- [ ] **Step 2:** Write a seed test. After `db:release`, ENTERPRISE has `maxProjects 5`, `extraProjectPriceKes 5000`, `monthlyPriceUsd 230`, `annualPriceUsd 2300`, `extraSeatPriceUsd 15` and `extraProjectPriceUsd 40`. BASIC (`maxProjects 1`) and PROFESSIONAL (`maxProjects 3`) also have `extraProjectPriceKes 5000` and `extraProjectPriceUsd 40`, and BASIC has `monthlyPriceUsd 75`.
- [ ] **Step 3:** Run both tests. Expected: FAIL (columns and functions missing).
- [ ] **Step 4:** Write the migration and update the schema, the seed rows, the shared enums and schemas, and `pricing.ts`. Update every existing `subscriptionAmount` caller to pass `sub.extraProjects`.
- [ ] **Step 5:** Run `pnpm --filter @raseed/api test`, then `pnpm --filter @raseed/api test:e2e -- seed billing`. Expected: PASS. Existing billing e2e amounts are unchanged, because no company has extra projects yet.
- [ ] **Step 6:** Commit `feat(billing): extra-project price on every plan, USD reference prices, Enterprise capped at 5`.

### Task 3: Project limit counts extra projects

**Files:**
- Modify: `apps/api/src/entitlements/entitlements.service.ts` (`assertCanAddProject`, `projectUsage`, `downgradeFit`, private `plan()`)
- Test: `apps/api/test/entitlements.limits.e2e-spec.ts`, `apps/api/test/entitlements.lock.e2e-spec.ts` (concurrency case)

**Interfaces:**
- Produces:
  - `projectUsage(): Promise<{ used: number; max: number | null; extraProjects: number }>`, where `max = plan.maxProjects === null ? null : plan.maxProjects + sub.extraProjects`. After this milestone no seeded plan is unlimited, but keep the null branch because the column allows it.
  - `downgradeFit(plan)` compares active projects with the target's `maxProjects + sub.extraProjects` (R5).

- [ ] **Step 1:** Write the e2e tests:
  - An ENTERPRISE company with 5 active projects gets `PLAN_PROJECT_LIMIT` `{ used: 5, max: 5 }` on the 6th project. After `extraProjects` is set to 1 in the DB, the 6th succeeds and the 7th is refused.
  - A BASIC company with 1 active project is refused the 2nd. After `extraProjects` is set to 2, the 2nd and 3rd succeed and the 4th is refused.
  - Concurrency: 5 parallel creates at 5 of 6 give exactly 1 success.
  - `downgradeFit(PROFESSIONAL)` with 6 active projects and `extraProjects 2` gives `fits: false` (max 5). With 5 active projects it fits.
- [ ] **Step 2:** Run. Expected: FAIL (ENTERPRISE is still unlimited in the code path, or extras are ignored).
- [ ] **Step 3:** Implement the code to the interfaces above, reading the plan and `extraProjects` in one subscription query.
- [ ] **Step 4:** Run the e2e test (PASS), then the full `test:e2e -- projects entitlements billing` (PASS).
- [ ] **Step 5:** Commit `feat(entitlements): project limit is plan limit plus purchased extra projects`.

### Task 4: Billing API for extra projects

**Files:**
- Modify: `apps/api/src/billing/billing.service.ts` (`price`, `planEffect`, `QUOTE_KINDS`, plan-change paths, summary)
- Modify: `apps/api/src/billing/billing.controller.ts`
- Modify: `packages/shared/src/schemas/billing.ts`
- Modify: `packages/shared/src/errors.ts` (ERROR_CODES)
- Modify: `apps/web/src/locales/{ar,en}/errors.json`
- Test: `apps/api/test/billing-extra-projects.e2e-spec.ts`

**Interfaces:**
- Produces, shared schemas:
  - `extraProjectsPurchaseSchema = z.object({ qty: z.number().int().min(1).max(50) }).strict()`
  - `extraProjectsSetSchema = z.object({ extraProjects: z.number().int().min(0).max(500) }).strict()`
  - `billingQuoteQuerySchema` accepts `kind: 'EXTRA_PROJECT'`, which needs `qty`
- Produces, routes (both `@Roles(Role.MANAGEMENT)`, write class):
  - `POST /billing/extra-projects` → `Invoice`
  - `PUT /billing/extra-projects` → `{ extraProjects: number }`
- Produces, error codes: `EXTRA_PROJECTS_PAYMENT_REQUIRED` (raise outside the trial), `EXTRA_PROJECTS_IN_USE` (lowering below active usage, details `{ active, max }`).
- Produces, the applied effect: `EXTRA_PROJECT` effect `{ qty, planId, interval, periodEndsAt }`. Paying it increments `subscriptions.extraProjects` and audits `EXTRA_PROJECTS_PURCHASED`. `PUT` audits `EXTRA_PROJECTS_CHANGED`.

- [ ] **Step 1:** Write the e2e tests (fake provider, simulated clock, as in `payments*.e2e-spec.ts`):
  - ACTIVE monthly ENTERPRISE 15 days before the period end: quote `EXTRA_PROJECT qty 2` gives `amountKes 5_000`. Paying it via the fake webhook sets `extraProjects` to 2, and the next renewal quote is 40,000.
  - On ACTIVE monthly BASIC, `POST qty 1` 15 days before the period end gives an invoice of 2,500, and paying it lets the company add a 2nd project.
  - While TRIALING, `PUT { extraProjects: 3 }` succeeds, and the first SUBSCRIPTION checkout quote is 45,000.
  - While ACTIVE, `PUT` raising the count gives 409 `EXTRA_PROJECTS_PAYMENT_REQUIRED`. Lowering it below `active − maxProjects` gives 409 `EXTRA_PROJECTS_IN_USE`.
  - Plan change from ENTERPRISE (`extraProjects 2`, 6 active projects) to PROFESSIONAL is blocked with `PLAN_DOWNGRADE_BLOCKED` (max 3 + 2). With 5 active projects it applies, `extraProjects` stays 2, and the next renewal quote is 18,000 + 10,000 = 28,000.
  - An open `EXTRA_PROJECT` invoice is voided `SUPERSEDED` when an `EXTRA_SEAT` quote is created. Paying the stale invoice is left unapplied with `SUPERSEDED`/`PRICE_CHANGED` as for seats (Review Focus 4).
  - In READ_ONLY both routes give `SUBSCRIPTION_READ_ONLY`, so the route inventory in `subscription-readonly.e2e-spec.ts` must still pass.
- [ ] **Step 2:** Run. Expected: FAIL (route 404).
- [ ] **Step 3:** Implement it by mirroring the `EXTRA_SEAT` cases in `price` and `planEffect`, and the D-050 raise rule from `projects.service.ts:140-147` for `PUT`. Add `EXTRA_PROJECT` to `QUOTE_KINDS`. Add the error messages to both `errors.json` files.
- [ ] **Step 4:** Run the new spec plus `subscription-readonly`, `payments` and `billing` (PASS).
- [ ] **Step 5:** Commit `feat(billing): buy and adjust extra projects on every plan`.

### Task 5: Billing page and Projects page for extra projects

**Files:**
- Modify: `apps/web/src/routes/Billing.tsx`
- Modify: `apps/web/src/api/queries.ts` (`billingBuyExtraProjects(qty)`, `billingSetExtraProjects(n)`)
- Modify: `apps/web/src/routes/Projects.tsx` (limit message)
- Modify: `apps/web/src/locales/{ar,en}/billing.json`, `settings.json`
- Test: `apps/web/src/routes/Billing.test.tsx`, `Projects.test.tsx`

**Interfaces:**
- Consumes: Task 4's routes and Task 2's summary fields.

- [ ] **Step 1:** Write the Billing tests:
  - On every plan the page shows a «مشاريع إضافية» / "Extra projects" section with "5,000 KES per project per month", a counter "N purchased", and a quantity field whose Buy button calls `billingBuyExtraProjects(2)`, then shows the PayPanel.
  - While TRIALING the field saves through `billingSetExtraProjects`.
  - The plans table has an extra-project column with each plan's price.
- [ ] **Step 2:** Write the Projects test. At the limit on any plan, the disabled "Add project" message links to `/settings/billing` and offers both choices: buy an extra project, or (below ENTERPRISE) upgrade.
- [ ] **Step 3:** Run `pnpm --filter @raseed/web test -- Billing Projects`. Expected: FAIL.
- [ ] **Step 4:** Implement it, reusing the extra-seats section's structure (`Billing.tsx:370-400`) and `act()`/PayPanel.
- [ ] **Step 5:** Run (PASS), then `pnpm --filter @raseed/web lint` (PASS).
- [ ] **Step 6:** Commit `feat(web): extra projects on the Billing page`.

### Task 6: USD prices on the landing page and Billing page

**Files:**
- Modify: `apps/web/src/routes/landing/LandingPricing.tsx`
- Modify: `apps/web/src/routes/Billing.tsx` (plans table)
- Modify: `apps/web/src/locales/{ar,en}/landing.json`, `billing.json`
- Test: `apps/web/src/routes/landing/LandingPricing.test.tsx`, `Billing.test.tsx`

- [ ] **Step 1:** Write the landing tests:
  - Each plan card shows `$75` / `$140` / `$230` monthly and `$750` / `$1,400` / `$2,300` annually, followed by the "or the equivalent in local currency" line in both languages.
  - ENTERPRISE says "Up to 5 projects".
  - The footnotes say "Extra user: $15 per month" and "Extra project: $40 per month".
  - No KES amount appears on the landing page.
- [ ] **Step 2:** Write the Billing test. Each plan row shows the KES price (what is charged, R6) with the USD figure under it as `≈ $230`.
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4:** Implement it, reading the USD columns from `GET /billing/plans`. No constants in the web code.
- [ ] **Step 5:** Run (PASS), then `pnpm test:e2e:browser -- landing` (PASS, after updating `e2e/landing.spec.ts` expectations).
- [ ] **Step 6:** Commit `feat(web): USD reference prices on landing and billing`.

### Task 7: Company currency (API)

**Files:**
- Create: `apps/api/prisma/migrations/20261210100000_m8_company_currency/migration.sql` (column `currency VARCHAR(3) NOT NULL DEFAULT 'KES'` with `CHECK (currency IN ('KES','EGP','TRY','USD'))`)
- Modify: `schema.prisma` (`Company.currency`)
- Modify: `packages/shared/src/enums.ts` (`Currency` const and `CurrencyValue`)
- Modify: `packages/shared/src/schemas/m3a.ts` (`updateCompanySchema.currency` optional)
- Modify: `packages/shared/src/schemas/sync.ts` (reference `company.currency`)
- Modify: `apps/api/src/company/company.service.ts`, `auth/auth.service.ts` (`issue`: `company.currency`), `me/me.controller.ts`, the sync reference builder (grep `hiddenIssueFields` in `src/sync`)
- Modify: `apps/api/src/reports/report-labels.ts`, `reports/pdf/report.template.ts`, `reports/excel.renderer.ts`
- Test: `apps/api/test/company.e2e-spec.ts`, `apps/api/src/reports/report-labels.test.ts`, the PDF/Excel renderer tests

**Interfaces:**
- Produces:
  - `Currency = { KES, EGP, TRY, USD }` in shared.
  - `AuthResult.company.currency`, `GET /me` `company.currency`, and `syncReference.company.currency`, all typed `CurrencyValue`.
  - Error code `CURRENCY_LOCKED` (409, details `{ movements: number }`).
  - `reportLabels[locale].words.currency` and `reportLabels[locale].currency[CurrencyValue]`.

- [ ] **Step 1:** Write the e2e tests:
  - On a fresh company, `PATCH /company { currency: 'EGP' }` succeeds, and login, `/me` and the sync reference return `EGP`.
  - After one movement exists, `PATCH { currency: 'TRY' }` gives 409 `CURRENCY_LOCKED`.
  - `PATCH { currency: 'EUR' }` gives 422.
  - A non-MANAGEMENT caller gets 403.
  - Review Focus 5: a sync push of a RECEIPT queued before the change is accepted after it, with the amount unchanged.
- [ ] **Step 2:** Write the renderer test. An Arabic PDF and an Excel export for an EGP company carry «العملة: جنيه» in the header block next to «تاريخ الإنشاء».
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4:** Implement it. Count movements under the company lock (`EntitlementsService.lockCompany`) before the update, and audit the change in `COMPANY_UPDATED`.
- [ ] **Step 5:** Run `test:e2e -- company auth sync reports` and the unit tests (PASS).
- [ ] **Step 6:** Commit `feat(company): per-company currency label, locked after the first movement`.

### Task 8: Company currency (web)

**Files:**
- Modify: `apps/web/src/auth/AuthProvider.tsx` (session `company.currency`, plus a `useCompanyCurrency()` hook next to the timezone hook at line 345)
- Modify: `apps/web/src/offline/reference.ts` (store and read `company.currency`)
- Modify: `apps/web/src/routes/CompanySettings.tsx` (currency select, disabled with a reason when locked)
- Modify: `apps/web/src/routes/MovementEntry.tsx`, `components/PriceEntry.tsx`, `routes/SyncIssues.tsx`, `routes/ItemCard.tsx:224`
- Modify: `apps/web/src/locales/{ar,en}/movements.json`, `common.json`, `settings.json`
- Test: `MovementEntry.test.tsx`, `MovementEntry.offline.test.tsx`, `CompanySettings.test.tsx`, `ItemCard.test.tsx`

**Interfaces:**
- Consumes: Task 7's `company.currency` and `CURRENCY_LOCKED`.
- Produces:
  - Locale keys `common:currency.{KES,EGP,TRY,USD}`, replacing `common:currency.kes`.
  - `movements:entry.price` = "Unit price ({{currency}})" / «سعر الوحدة ({{currency}})», and likewise `entry.cost` and `card.price.label`.

- [ ] **Step 1:** Write the tests:
  - With a session currency of `EGP`, the receipt form label reads «سعر الوحدة (جنيه)» in Arabic and "Unit price (EGP)" in English.
  - Offline with the cached reference, the label still reads «جنيه».
  - The item card value unit reads «جنيه».
  - The settings select saves through `PATCH /company`. On a 409 `CURRENCY_LOCKED` it shows the translated message and goes back to the saved value.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement it. Do not change any billing or platform string: those stay KES (R6, R7).
- [ ] **Step 4:** Run the web tests, `pnpm --filter @raseed/web lint`, and the locale parity test (PASS).
- [ ] **Step 5:** Commit `feat(web): currency labels from the company setting`.

### Task 9: Password change, forced first-login change, Management reset (API)

**Files:**
- Create: `apps/api/prisma/migrations/20261210110000_m8_must_change_password/migration.sql` (`users."mustChangePassword" BOOLEAN NOT NULL DEFAULT false`)
- Create: `apps/api/src/auth/decorators/allow-when-password-change-required.decorator.ts`
- Modify: `schema.prisma`, `auth/auth.service.ts`, `auth/auth.controller.ts`
- Modify: `tenancy/tenant-session-check.ts` (`verify`), `tenancy/tenant-transaction.interceptor.ts` (pass the route mark)
- Modify: `users/users.service.ts` (`create` sets the flag; new `resetPassword`), `users/users.controller.ts`, `me/me.controller.ts`
- Modify: `packages/shared/src/schemas/auth.ts`, `errors.ts`
- Test: `apps/api/test/password-change.e2e-spec.ts`, plus the route-inventory test in `test/password-gate.e2e-spec.ts` built like `subscription-readonly.e2e-spec.ts`

**Interfaces:**
- Produces, shared:
  - `changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordField }).strict()`, with a refine that the two differ
  - `AuthResult.user.mustChangePassword: boolean`
- Produces, routes:
  - `POST /auth/change-password` (authenticated, any role, `@AllowWhenReadOnly()`, `@AllowWhenPasswordChangeRequired()`) returns the same body as login and sets the refresh cookie (R10).
  - `POST /users/:id/reset-password` (`@Roles(Role.MANAGEMENT)`, write class) returns `{ temporaryPassword: string }`, sets `mustChangePassword`, bumps `sessionVersion` and audits `USER_PASSWORD_RESET`. It refuses a reset of oneself with `CANNOT_RESET_OWN_PASSWORD`.
- Produces, the gate: `TenantSessionCheck.verify` throws 403 `PASSWORD_CHANGE_REQUIRED` when `user.mustChangePassword` is true and the route lacks `@AllowWhenPasswordChangeRequired()`. Allowed routes: `POST /auth/change-password`, `POST /auth/logout`, `GET /me`, `PATCH /me/locale`.
- Produces, error codes: `PASSWORD_CHANGE_REQUIRED`, `WRONG_CURRENT_PASSWORD`, `CANNOT_RESET_OWN_PASSWORD`. Audit actions: `USER_PASSWORD_CHANGED`, `USER_PASSWORD_RESET`.

- [ ] **Step 1:** Write the e2e tests:
  - A user created by MANAGEMENT logs in with `mustChangePassword: true`. `GET /items` gives 403 `PASSWORD_CHANGE_REQUIRED`, and `GET /me` gives 200.
  - `change-password` with the wrong current password gives 401 `WRONG_CURRENT_PASSWORD`. With the right one it returns tokens with `mustChangePassword: false`. The old access token now gives `SESSION_REPLACED`, and `GET /items` with the new token gives 200.
  - The new password works at login and the old one doesn't.
  - MANAGEMENT `reset-password` on a storekeeper returns a 16+ character temporary password. The storekeeper's next request gives `SESSION_REPLACED`. Logging in with the temporary password gives `mustChangePassword: true`.
  - A reset of oneself gives 409.
  - A STORES_MANAGER calling reset gets 403.
  - Review Focus 1: a sync push from a flagged user gives 403 `PASSWORD_CHANGE_REQUIRED`, and no `sync_commands` row is written.
- [ ] **Step 2:** Write the route-inventory test. It enumerates every route with `DiscoveryService`. Every non-public route without the decorator returns `PASSWORD_CHANGE_REQUIRED` for a flagged user, and the allowlist is exactly the four routes above.
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4:** Implement it. Reuse `generateTemporaryPassword()` and the `issue()` path. The self-service change writes the hash, `mustChangePassword false` and the `sessionVersion` increment in one tenant transaction, and audits through the D-009 swallow path.
- [ ] **Step 5:** Run the new specs plus `auth`, `users`, `sync` and `subscription-readonly` (PASS).
- [ ] **Step 6:** Commit `feat(auth): change password, forced change of temporary passwords, manager reset`.

### Task 10: Password screens (web)

**Files:**
- Create: `apps/web/src/routes/ChangePassword.tsx`
- Modify: `apps/web/src/App.tsx` (route `/account/password`; `RequireAuth` redirects every route there while `session.user.mustChangePassword`)
- Modify: `apps/web/src/auth/AuthProvider.tsx` (session flag; on a 403 `PASSWORD_CHANGE_REQUIRED` from any query, set the flag)
- Modify: the shell user menu in `components/shell/` (a "Change password" item)
- Modify: `routes/Users.tsx` (a "Reset password" row action for MANAGEMENT, reusing `TemporaryPasswordDialog`)
- Modify: `api/queries.ts`, `locales/{ar,en}/auth.json`, `settings.json`, `errors.json`
- Test: `ChangePassword.test.tsx`, `Users.test.tsx`, `App.test.tsx`

**Interfaces:**
- Consumes: Task 9's routes, `AuthResult.user.mustChangePassword` and the error codes.

- [ ] **Step 1:** Write the tests:
  - A session with `mustChangePassword` that navigates to `/items` lands on `/account/password` with the heading «تغيير كلمة المرور المؤقتة», and the nav is hidden.
  - Submitting with mismatched confirmation shows an inline error. A valid submit calls `api.changePassword`, stores the new tokens and navigates to `/`.
  - From the user menu (flag false), the same screen is titled «تغيير كلمة المرور».
  - On `Users`, MANAGEMENT sees "Reset password" on other users only. Confirming it shows `TemporaryPasswordDialog` with the returned password. A STORES_MANAGER sees no action (view only).
  - Review Focus 2: a query returning `SESSION_REPLACED` after a change in another tab shows the existing replaced-session message.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement it. The outbox is untouched: sync pauses on `PASSWORD_CHANGE_REQUIRED` like the read-only pause in `offline/sync.ts` and resumes after the change.
- [ ] **Step 4:** Run the web tests and lint (PASS).
- [ ] **Step 5:** Commit `feat(web): change-password screen, forced first-login change, manager reset`.

### Task 11: Email provider and forgot-password (API)

**Files:**
- Create: `apps/api/prisma/migrations/20261210120000_m8_password_reset_tokens/migration.sql`. It creates the table `password_reset_tokens(id uuid pk, "companyId" uuid, "userId" uuid, "tokenHash" char(64) unique, "expiresAt" timestamptz, "usedAt" timestamptz null, "createdAt" timestamptz default now())`, with a composite FK `(companyId, userId)` to users, FORCE RLS with `tenant_isolation`, and an `auth_bootstrap` **SELECT** policy for `raseed_auth` copied from the `users` one in `20261107054430_m0_rls`.
- Create: `apps/api/src/email/email-provider.ts` (interface), `email/fake.provider.ts`, `email/resend.provider.ts`, `email/email.registry.ts`, `email/email.module.ts`, `email/templates.ts`
- Modify: `config/env.ts` (`EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM`; production refuses `fake`)
- Modify: `auth/auth.service.ts`, `auth/auth.controller.ts`
- Modify: `packages/shared/src/schemas/auth.ts`
- Modify: `.env.example`, `docs/DEPLOY-RAILWAY.md`, `scripts/staging-up.sh` (leaves `EMAIL_PROVIDER` unset)
- Test: `apps/api/test/password-reset.e2e-spec.ts`, `apps/api/src/email/resend.provider.test.ts`, `test/boot-guard.e2e-spec.ts`

**Interfaces:**
- Produces, the provider seam:
  - `interface EmailProvider { send(msg: { to: string; subject: string; text: string; html: string }): Promise<void> }`
  - `EmailRegistry.provider(): EmailProvider | null`
  - `FakeEmailProvider.sent: Array<{ to; subject; text; html }>`, readable in tests through DI
- Produces, shared:
  - `forgotPasswordSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict()`
  - `resetPasswordSchema = z.object({ token: z.string().min(20).max(100), newPassword: passwordField }).strict()`
- Produces, routes (both `@Public()`, throttled on the login bucket, `@HttpCode`):
  - `POST /auth/forgot-password` → 202 `{}`, always
  - `POST /auth/reset-password` → 204, or 400 `RESET_LINK_INVALID`
- Produces, emails: `templates.ts` exports `passwordResetEmail(locale, link)` and `passwordChangedEmail(locale)`, in the recipient's `users.locale`.

- [ ] **Step 1:** Write the e2e tests (`EMAIL_PROVIDER=fake`):
  - Forgot with a known email gives 202, and one email is sent to that address in the user's locale. Its link matches `/reset-password?token=`.
  - Forgot with an unknown email gives 202 with no email, and the response time is within the dummy-hash range (reuse `passwords.dummyVerify`).
  - Reset with the token and a valid new password gives 204. Logging in with the new password works, the old `sessionVersion` tokens fail, `mustChangePassword` is false, and a "password changed" email is sent.
  - The same token again gives 400 `RESET_LINK_INVALID`.
  - A second forgot voids the first token, so the first link gives 400 (Review Focus 3).
  - A token past 30 minutes on the simulated clock gives 400.
  - A deactivated user gives 202 with no email.
  - Company B's RLS context cannot read company A's token rows (`rls.e2e-spec.ts` table list gains `password_reset_tokens`).
- [ ] **Step 2:** Write the boot-guard test. `NODE_ENV=production EMAIL_PROVIDER=fake` refuses to boot, and `EMAIL_PROVIDER=resend` without `RESEND_API_KEY` refuses to boot.
- [ ] **Step 3:** Write the Resend unit test. It posts `{ from, to, subject, html, text }` to `https://api.resend.com/emails` with `Authorization: Bearer <key>` (mocked fetch), and a non-2xx answer throws.
- [ ] **Step 4:** Run. Expected: FAIL.
- [ ] **Step 5:** Implement it. The user lookup goes through `unsafeCrossTenantAuth` as in `login`. Inserting the token and voiding older ones happen in `runInTenant`. The reset reads the token by hash cross-tenant, then writes the hash, `usedAt` and the `sessionVersion` bump in one `runInTenant`. A send failure is logged at error level and never changes the 202.
- [ ] **Step 6:** Run the new specs plus `auth`, `rls` and `boot-guard` (PASS).
- [ ] **Step 7:** Commit `feat(auth): forgot-password by email through a Resend provider seam`.

### Task 12: Forgot-password and reset pages (web)

**Files:**
- Create: `apps/web/src/routes/ForgotPassword.tsx`, `apps/web/src/routes/ResetPassword.tsx`
- Modify: `App.tsx` (public routes `/forgot-password`, `/reset-password`)
- Modify: `routes/Login.tsx` (link using the existing `login.forgot` key)
- Modify: `api/queries.ts`, `locales/{ar,en}/auth.json`
- Test: `ForgotPassword.test.tsx`, `ResetPassword.test.tsx`, `Login.test.tsx`

- [ ] **Step 1:** Write the tests:
  - The login page links to `/forgot-password`.
  - Submitting an email always shows the same confirmation: "If an account uses this email, we sent a link. No email on your account? Ask your company's administrator to reset your password." (AR equivalent written in the same tone as `auth.json`).
  - `/reset-password?token=x` with a valid new password and confirmation calls the API, then shows success and a link to `/login`.
  - A 400 `RESET_LINK_INVALID` shows «انتهت صلاحية الرابط أو استُخدم» with a link back to `/forgot-password`.
  - `dir="ltr"` on the email input.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement it, reusing the Login page's layout and the `Field`/`Button` components.
- [ ] **Step 4:** Run the web tests and lint (PASS).
- [ ] **Step 5:** Commit `feat(web): forgot-password and reset pages`.

### Task 13: Browser end-to-end for M8

**Files:**
- Create: `e2e/m8-partner-feedback.spec.ts`

- [ ] **Step 1:** Write the specs:
  - (a) MANAGEMENT adds a storekeeper. The storekeeper logs in, is forced to `/account/password`, changes the password and records a receipt whose label reads «سعر الوحدة (شلن)».
  - (b) MANAGEMENT resets that storekeeper's password from Users, and the dialog shows a temporary password.
  - (c) On a BASIC company at 1 project, "Add project" is disabled. MANAGEMENT buys 1 extra project through the fake checkout, then adds the 2nd project.
  - (d) On a fresh company, MANAGEMENT sets the currency to EGP in settings, and the receipt label reads «سعر الوحدة (جنيه)».
  - (e) Desktop offline: at a 1440×900 viewport, go offline, record an issue, go online, and the outbox drains to 0 (checklists 05 and 07).
  - (f) The landing page shows `$230` and "Up to 5 projects".
- [ ] **Step 2:** Run `pnpm test:e2e:browser -- m8`. Expected: PASS. Then run the full `pnpm test:e2e:browser` (all green).
- [ ] **Step 3:** Commit `test(e2e): M8 partner feedback flows`.

### Task 14: Decisions, checklists, close-out, manual

**Files:**
- Modify: `docs/DECISIONS.md` (D-067 onward, one per ruling R1–R10)
- Modify: `docs/raseed-checklists/*.md` (tick the items this milestone did, keeping each tag; add evidence lines)
- Modify: `docs/raseed-checklists/00-AUDIT.md` (gaps 1, 29–31 and 33–34 marked done, with commit hashes)
- Create: `docs/M8-CLOSEOUT.md` (what was built, rulings, "Owed to you": R2, R6 and R9, the Paystack USD question, Egyptian and Turkish card tests, the partner's sales-summary draft)
- Modify (git-ignored, not committed): `out/manual/src/manual.html`

- [ ] **Step 1:** Write the D-entries and the close-out. Tick the checklist items with evidence (test names and commit hashes).
- [ ] **Step 2:** Update the manual:
  - Fix the cover and TOC glyphs: check the `@font-face` on the cover and TOC text, and that IBM Plex Sans Arabic covers every glyph used there.
  - Unify the terms per Task 1.
  - Add «يعمل على الكمبيوتر والهاتف من أي متصفح» to chapter 1 and the install section.
  - Say in chapter 7 that offline works the same on a computer, after one online visit per device.
  - State in chapter 4 that the stores manager's view of «المستخدمون» is «للعرض فقط».
  - Add a password section to chapter 3: forgot password, changing the temporary password at first login, and the manager reset. Take fresh screenshots via `out/manual/tools/shoot.spec.ts`.
  - Update chapter 8 prices: USD with «أو ما يعادلها بالعملة المحلية», Enterprise up to 5 projects, and extra projects on every plan.
  - Add a note on the company currency setting.
- [ ] **Step 3:** Run `node out/manual/tools/check-labels.mjs` (0 missing) and `node out/manual/tools/render-manual.mjs`. Render pages 1–2 with `pdf-pages.mjs` and look at them: no broken glyphs.
- [ ] **Step 4:** Commit the docs: `docs: M8 decisions, checklist evidence, close-out`.

## Out of scope (separate plans)

- **Ship blockers in audit gaps 2–6:** error tracking and JSON logs, uptime monitoring, Railway first-deploy checks, staging backups, CSP. These get their own plan before the Railway ship.
- **Real USD or local-currency billing:** waits on Paystack's answer (R6).
- **Turkish language, privacy law for Egypt and Turkey, trademarks:** owner and lawyer items (gap 37).
- **The partner's 3–4 page sales summary:** reviewed when the draft arrives (gap 36).
