# M1 — Catalog, Projects, Users, Movements and Valuation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A storekeeper can record receipts and issues against a project's store, a stores manager controls the item catalog, management creates projects and users within plan limits, and every balance and value is computed server-side by a deterministic, replayable valuation engine.

**Architecture:** Three new API modules (catalog, projects/users, movements) sit on the M0 tenancy stack — every handler runs inside the per-request `runInTenant` transaction, so the Prisma extension injects `companyId` and Postgres RLS backs it. Valuation lives in `apps/api/src/valuation` as a pure function over an ordered ledger, never in `@raseed/shared`, because `@raseed/shared` is bundled into the browser and HANDOVER §13 forbids shipping the formulas client-side. `ItemBalance` is a cache of that function's output, rebuilt by replaying the whole `(projectId, itemId)` ledger, so a late price or a back-dated movement needs no incremental-update logic. Limit enforcement takes a `SELECT … FOR UPDATE` row lock on the company inside the request transaction, which is why the counting and the insert cannot race.

**Tech Stack:** NestJS 10, Prisma 6.1 + PostgreSQL 16, zod 3.23, decimal.js 10.4, React 18 + Vite 6 + Tailwind 3.4, Jest 29 (API unit + e2e), Vitest 2.1 (web + shared), Playwright (new in this milestone).

**Spec:** `HANDOVER.md` — M1 is row M1 of §16, argued from §4 (roles), §5 (plans, seats, hard enforcement, single device), §7.1 (catalog), §7.2 (movement ledger), §7.3 (valuation and replay), §8 screens 4/5/12/13, §12 (i18n and RTL), §13 (security and audit). Supporting records: `docs/DECISIONS.md` (D-001…D-009 and the Q-table), `docs/M0-RULINGS.md` (carry-forwards).

**Done when (HANDOVER §16):** the cement example test passes, and limits are enforced under concurrent requests.

---

## Global Constraints

Every task's requirements implicitly include this section.

- **HANDOVER.md wins.** Where this plan and the spec disagree, the spec is right and the plan is the defect. Record the conflict and the ruling; do not silently follow the plan.
- **Tenancy.** Every new tenant table carries `companyId`, is registered in `apps/api/src/tenancy/tenant-models.ts`, and has RLS `ENABLE` + `FORCE` with a `tenant_isolation` policy. A model absent from `TENANT_MODELS` passes through unscoped — that is a data-leak bug, and the guard test in `tenant.extension.test.ts` fails on it.
- **No new privileges for `raseed_auth`.** It is the only role reachable by unauthenticated traffic. New tables grant to `raseed_app` only, explicitly, in the migration.
- **No business logic client-side** (HANDOVER §13: "formulas fully protected"). Balances, costs, limits and permissions are computed by the API. The web app displays server values and never recomputes them.
- **Money and quantities** use Prisma `Decimal` and `decimal.js` via `dec()` from `@raseed/shared`. Never JS floats for persisted values (HANDOVER §7.3). Money scale 2, quantity scale 3 (`MONEY_DP`, `QTY_DP`).
- **Stable error codes only.** Services throw `DomainException` with a code from `ERROR_CODES`. The API never returns an English sentence meant for a user (HANDOVER §12). Every new code gets a key in **both** `apps/web/src/locales/en/errors.json` and `apps/web/src/locales/ar/errors.json`; `locales.test.ts` enforces parity.
- **i18n.** All user-facing strings come from the catalogues. Arabic is the default. Western digits (0-9) in both languages, with thousands separators (HANDOVER §12).
- **Logical CSS only.** `ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`. `pnpm lint:rtl` fails the build on a physical utility; `logical-css-ignore` is the documented escape and needs a reason.
- **Validation** with a zod schema from `@raseed/shared` on every endpoint, applied per-parameter via `ZodValidationPipe`.
- **Audit** every create, void, approve, settings, user and billing change (HANDOVER §13) through `AuditService.record`, inside the request transaction.
- **Authenticated by default.** `JwtAuthGuard` is global; `@Public()` opts out. Role restriction via `@Roles(...)`. The UI hiding a button is not security (HANDOVER §4) — every rule is enforced in the service too.
- **Tests must be proven to fail first.** Each task's test steps run before implementation and must fail for the stated reason. A test that passes before the code exists is testing nothing.
- **Commits** are small and focused, one per task step group, message in the conventional style, ending with the attribution line the session is configured to use.

---

## Review Focus

Five input classes the spec implies but which no task's happy path exercises. Each has a test, placed in the task that owns the code.

1. **Decimal scale truncation on write.** A quantity with 4+ decimal places, or a unit price with 3+, is silently rounded by the Postgres column type, after which the ledger's running balance stops matching the sum of its rows. Expected: the API rounds explicitly at the boundary (`roundQty`, `roundMoney`) so the stored value and the returned value are the same number. — *Task 3 (column scale), Task 9 (boundary rounding).*
2. **Two concurrent issues each passing the balance check.** Both read "90 available", both issue 60, and the store goes to -30. Expected: the second fails with `INSUFFICIENT_STOCK`. A read-then-write check cannot deliver that; the balance row must be locked. — *Task 9.*
3. **Replay order when `occurredAt` and `createdAt` tie.** A bulk import or a sync batch writes two movements in the same millisecond; valuation must still be deterministic across runs, or the same ledger values differently on each replay. Expected: `(occurredAt, createdAt, id)` ordering, with `id` as the final tie-break. — *Task 4.*
4. **`Intl.NumberFormat('ar')` yields Eastern Arabic digits** (`١٢٣`) by default, which HANDOVER §12 forbids. Expected: Western digits with separators in both languages. — *Task 2.*
5. **Mutations against an archived project or a deactivated item.** HANDOVER §5 says an archived project "keeps data read-only"; §7.1 says an item with movements can be deactivated. Expected: a movement into an archived project is rejected with `PROJECT_ARCHIVED`; an inbound movement for a deactivated item is rejected with `ITEM_INACTIVE`, while an **outbound** movement is still allowed, because stock already on hand must be issuable. — *Task 9.*

---

## File Structure

### `packages/shared/src/`
| File | Responsibility |
|---|---|
| `enums.ts` *(modify)* | Add `MovementType`, `MovementDirection`, `ReturnReason`, `fixedDirectionOf`, `DEFAULT_BACKDATE_LIMIT_DAYS` |
| `errors.ts` *(modify)* | Add the 11 M1 error codes |
| `format.ts` *(create)* | `formatQty`, `formatMoney`, `formatInt` — Western digits in every locale |
| `schemas/catalog.ts` *(create)* | Category and item schemas |
| `schemas/project.ts` *(create)* | Project create/update schemas |
| `schemas/user.ts` *(modify)* | Add `createUserSchema`, `updateUserSchema` |
| `schemas/movement.ts` *(create)* | Receipt, issue, opening-balance, set-price, item-card query schemas |

### `apps/api/src/`
| File | Responsibility |
|---|---|
| `valuation/replay.ts` *(create)* | The pure engine: `replay(movements) → ReplayResult` |
| `valuation/movement-order.ts` *(create)* | `compareMovements` — the deterministic ledger order |
| `valuation/valuation.service.ts` *(create)* | Rebuilds persisted `unitCost`/`totalValue`/`ItemBalance` from `replay` |
| `valuation/valuation.module.ts` *(create)* | Wiring |
| `entitlements/entitlements.service.ts` *(create)* | Project and seat limits under a company row lock |
| `entitlements/entitlements.module.ts` *(create)* | Wiring |
| `projects/project-access.service.ts` *(create)* | `assertCanAccess(projectId)` — the single project-scoping rule |
| `projects/projects.service.ts` / `.controller.ts` / `.module.ts` *(create)* | Project CRUD, archive, settings |
| `users/users.service.ts` / `.controller.ts` / `.module.ts` *(create)* | User create with one-time password, list, deactivate, reassign |
| `catalog/categories.service.ts`, `items.service.ts`, `catalog.controller.ts`, `catalog.module.ts` *(create)* | Categories and items; code immutability |
| `movements/movements.service.ts` / `.controller.ts` / `.module.ts` *(create)* | Opening balance, receipt, issue, set price |
| `movements/item-card.service.ts` / `item-card.controller.ts` *(create)* | Ledger with running balance; stock balance lookup |
| `common/configure-app.ts` *(create)* | `configureApp(app)` — helmet, cookies, CORS, filter, shared by `main.ts` and the e2e harness |
| `app.module.ts`, `main.ts` *(modify)* | Register the new modules; use `configureApp` |
| `prisma/schema.prisma` *(modify)* | `Category`, `Item`, `Movement`, `ItemBalance`, `Company.backdateLimitDays` |

### `apps/web/src/`
| File | Responsibility |
|---|---|
| `components/AppNav.tsx` *(create)* | Role-aware navigation |
| `routes/Projects.tsx`, `routes/Users.tsx` *(create)* | Settings screens 13 with seat counter |
| `routes/Catalog.tsx`, `routes/ItemForm.tsx` *(create)* | Screen 12 |
| `routes/MovementEntry.tsx` *(create)* | Screen 4, mobile-first |
| `routes/ItemCard.tsx` *(create)* | Screen 5 |
| `components/ItemPicker.tsx` *(create)* | Searchable by code or name, either language |
| `api/queries.ts` *(create)* | Typed wrappers over `authedFetch` |
| `locales/{en,ar}/*.json` *(modify/create)* | `catalog`, `movements`, `settings` namespaces + error keys |

### `e2e/`
| File | Responsibility |
|---|---|
| `playwright.config.ts` *(create)* | Boots API + web, one Chromium project |
| `e2e/auth-session.spec.ts` *(create)* | The M0 browser-seam test |
| `e2e/m1-flow.spec.ts` *(create)* | Project → item → receipt → issue → item card, in Arabic |

---

## Task 1: Playwright harness, the browser-seam test, and `configureApp`

M0 proved signup server-side (53 e2e tests) and client-side (80 web tests) but never in a browser: the API suite called the endpoints directly and the web suite stubbed `fetch`, so the seam between them — the refresh cookie's `Path`, the `/api` prefix, the pre-paint `dir` — was covered by nothing. M0's final review made this M1's first item. `configureApp` lands here because this test boots the real `main.ts`, and a browser test is worthless if the app it boots is configured differently from the app the suite tests (`docs/M0-RULINGS.md` ruling 52).

**Files:**
- Create: `apps/api/src/common/configure-app.ts`
- Modify: `apps/api/src/main.ts`, `apps/api/test/helpers/app.ts`
- Create: `playwright.config.ts`, `e2e/auth-session.spec.ts`, `e2e/.gitignore`
- Modify: `package.json` (root: `test:e2e:browser` script, `@playwright/test` devDependency), `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: `getEnv()` from `apps/api/src/config/env.ts`; `AllExceptionsFilter`.
- Produces: `configureApp(app: INestApplication): void` — applies helmet, `cookieParser`, the CORS allowlist and `AllExceptionsFilter`. Called by `main.ts` and `createTestApp`. It deliberately does **not** set `trust proxy`: supertest talks to the socket directly, and the hop count is environment-specific (D-007).

- [ ] **Step 1: Write the failing test** — `e2e/auth-session.spec.ts`

Two specs. The first is the M0 criterion; the second is the assertion M0's ruling insisted on, because a cookie that is set but never *sent* looks identical in the browser.

```ts
import { expect, test } from '@playwright/test';

const password = 'correct horse battery';

test('a signed-up user survives a reload and can switch to Arabic', async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;
  await page.goto('/signup');
  await page.getByLabel('Company name').fill('Playwright Contractors');
  await page.getByLabel('Your name').fill('Seam Tester');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('heading', { name: 'لوحة المعلومات' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  await page.reload();
  await expect(page.getByRole('heading', { name: 'لوحة المعلومات' })).toBeVisible();

  await page.getByRole('button', { name: /English/ }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('the reload restores the session through POST /api/auth/refresh', async ({ page }) => {
  const email = `e2e-${Date.now()}-refresh@example.com`;
  await page.goto('/signup');
  await page.getByLabel('Company name').fill('Refresh Contractors');
  await page.getByLabel('Your name').fill('Seam Tester');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'لوحة المعلومات' })).toBeVisible();

  const refresh = page.waitForResponse(
    (r) => r.url().endsWith('/api/auth/refresh') && r.request().method() === 'POST',
  );
  await page.reload();
  // The URL assertion is the point: a cookie scoped to the wrong Path is set
  // successfully and simply never sent, which no cookie assertion detects.
  expect((await refresh).status()).toBe(200);
});
```

Signup renders Arabic because `Company.defaultLocale` is `ar` and the signup form posts `locale: 'ar'` by default. If the first assertion fails on language rather than on direction, that is a real product bug, not a test bug — report it.

A third spec, because HANDOVER §16 lists "single-device sessions" in M1's row and M0 built the mechanism without ever demonstrating it in a browser:

```ts
test('logging in on a second device signs the first one out with a translated message', async ({ browser }) => {
  // Two browser contexts are two devices: each generates its own deviceId,
  // which is what the server binds the session to (HANDOVER section 5).
  const first = await browser.newContext();
  const second = await browser.newContext();
  // sign up in `first`, then log in as the same account in `second`,
  // then act in `first`.
  await firstPage.getByRole('link', { name: 'لوحة المعلومات' }).click();
  await expect(firstPage.getByText('تم فتح هذا الحساب على جهاز آخر')).toBeVisible();
});
```

The assertion is on the Arabic string from `errors.json`, not on a status code: §5 requires "the client logs out with a clear message", and a server returning `SESSION_REPLACED` that the client renders as "Something went wrong" satisfies the API tests and fails the user.

- [ ] **Step 2: Write `playwright.config.ts`**

`testDir: './e2e'`, one `chromium` project, `use.baseURL: 'http://localhost:5173'`, `webServer` as a two-entry array: the API (`pnpm --filter @raseed/api start`, port 3000, built first) and the web dev server (`pnpm --filter @raseed/web dev`, port 5173), both with `reuseExistingServer: !process.env.CI`. The web dev server already proxies `/api` to port 3000 (`apps/web/vite.config.ts`), which is what keeps the two same-origin and the refresh cookie sendable (D-006).

The API must run against the **test** database, not the dev one: these specs create companies. Set `env: { DATABASE_URL: process.env.TEST_DATABASE_URL, … }` on the API `webServer` entry, mirroring `apps/api/test/setup-env.ts`, and fail fast if `TEST_DATABASE_URL` is unset.

- [ ] **Step 3: Add `@playwright/test` and the scripts**

Pin an exact version in the root `package.json` devDependencies. Add `"test:e2e:browser": "playwright test"`. Add `e2e/.gitignore` for `test-results/` and `playwright-report/`. Run `npx playwright install chromium`.

- [ ] **Step 4: Run the tests to verify they fail**

Run: `pnpm test:e2e:browser`
Expected: the servers boot and the specs fail on whatever is actually broken at the seam. **Record the failure reason in the task report**: that reason is the only evidence M0's exit criterion was genuinely untested rather than merely undemonstrated. If all three specs pass on the first run, say so plainly — the gap was documentation, not behaviour, and that is a perfectly good outcome to report.

- [ ] **Step 5: Extract `configureApp` and use it in both places**

Move the helmet/`cookieParser`/CORS/filter block out of `main.ts` into `configureApp(app)`, call it from `main.ts`, and replace the duplicated block in `createTestApp` with a call to it. `apps/api/test/http-security.e2e-spec.ts` covers helmet and the CORS allowlist and must stay green — it is what proves the extraction did not drop a control.

- [ ] **Step 6: Fix whatever the browser test caught**

Fix forward in the layer that owns the bug, and note in the report which layer that was. If the fix touches the refresh cookie, update D-005/D-006 in `docs/DECISIONS.md`.

- [ ] **Step 7: Run the full suite**

Run: `pnpm lint && pnpm typecheck && pnpm test && pnpm --filter @raseed/api test:e2e && pnpm test:e2e:browser`
Expected: all pass. The M0 baselines are shared 23, api unit 73, web 81, api e2e 138 — a drop in any of those is a regression, not a tidy-up.

- [ ] **Step 8: Add the browser job to CI**

A fourth job in `.github/workflows/ci.yml`: the same Postgres service and four-role provisioning as the e2e job, `pnpm --filter @raseed/shared build`, `pnpm --filter @raseed/api build`, `npx playwright install --with-deps chromium`, then `pnpm test:e2e:browser`. Upload `playwright-report/` on failure.

- [ ] **Step 9: Commit**

```bash
git add playwright.config.ts e2e package.json pnpm-lock.yaml apps/api/src/common/configure-app.ts apps/api/src/main.ts apps/api/test/helpers/app.ts .github/workflows/ci.yml
git commit -m "test: prove the signup-to-dashboard flow in a real browser"
```

---

## Task 2: Shared vocabulary — enums, error codes, number formatting, schemas

Everything later tasks validate against. One task because these are all small additions to one package plus its two locale catalogues, and splitting them would mean a reviewer gating a zod schema with no consumer.

**Files:**
- Modify: `packages/shared/src/enums.ts`, `packages/shared/src/errors.ts`, `packages/shared/src/index.ts`, `packages/shared/src/schemas/user.ts`
- Create: `packages/shared/src/format.ts`, `packages/shared/src/format.test.ts`, `packages/shared/src/schemas/catalog.ts`, `packages/shared/src/schemas/project.ts`, `packages/shared/src/schemas/movement.ts`, `packages/shared/src/schemas/movement.test.ts`
- Modify: `apps/web/src/locales/en/errors.json`, `apps/web/src/locales/ar/errors.json`

**Interfaces:**
- Consumes: `dec`, `MONEY_DP`, `QTY_DP` from `money.ts`; `localeSchema` from `schemas/auth.ts`.
- Produces: everything below. Later tasks import these names and no others.

### Movement direction, and why it exists

HANDOVER §7.2 lists nine movement types and says `qty` is "always positive; direction from type". That holds for seven of them. `ADJUSTMENT` is a stock-count correction in either direction, and `VOID` reverses whatever it voids. Rather than allow a signed `qty` — which would break every `SUM(qty)` in later reports — `Movement` carries a persisted `direction`, fixed for the seven and supplied (or derived from the voided row) for the other two. Record this in `docs/DECISIONS.md` as **D-010**.

- [ ] **Step 1: Write the failing tests** — `packages/shared/src/format.test.ts`

Review Focus 4. `Intl.NumberFormat('ar')` returns Eastern Arabic digits by default, which HANDOVER §12 forbids in both languages.

```ts
import { describe, expect, it } from 'vitest';
import { formatInt, formatMoney, formatQty } from './format';

describe('formatMoney', () => {
  it('uses Western digits and separators in Arabic', () => {
    expect(formatMoney('123000', 'ar')).toBe('123,000.00');
  });
  it('uses Western digits and separators in English', () => {
    expect(formatMoney('123000', 'en')).toBe('123,000.00');
  });
  it('contains no Eastern Arabic digits in Arabic', () => {
    expect(formatMoney('1234.5', 'ar')).not.toMatch(/[٠-٩۰-۹]/);
  });
  it('rounds to 2 places half-up', () => {
    expect(formatMoney('0.005', 'en')).toBe('0.01');
  });
});

describe('formatQty', () => {
  it('shows up to 3 places and drops trailing zeros', () => {
    expect(formatQty('90', 'en')).toBe('90');
    expect(formatQty('90.5', 'en')).toBe('90.5');
    expect(formatQty('0.125', 'ar')).toBe('0.125');
  });
});

describe('formatInt', () => {
  it('formats a seat counter in Arabic with Western digits', () => {
    expect(formatInt(3, 'ar')).toBe('3');
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @raseed/shared test -- format`
Expected: FAIL — `Cannot find module './format'`.

- [ ] **Step 3: Implement `packages/shared/src/format.ts`**

```ts
export function formatMoney(value: Decimal.Value, locale: LocaleValue): string
export function formatQty(value: Decimal.Value, locale: LocaleValue): string
export function formatInt(value: number, locale: LocaleValue): string
```

Force Western digits by appending the numbering-system subtag to the locale (`ar-u-nu-latn`) rather than by post-processing the output: a replacement table silently misses a digit range, and `-u-nu-latn` is the mechanism `Intl` provides for exactly this. Round with `roundMoney`/`roundQty` before formatting so the rounding mode is decimal.js's half-up, not `Intl`'s half-even.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter @raseed/shared test -- format`
Expected: PASS (6 tests). Do not add tests to reach a different number -- if the
count disagrees with the file, the plan's count is the thing that is wrong.

- [ ] **Step 5: Add the enums to `enums.ts`**

```ts
export const MovementType = {
  OPENING_BALANCE: 'OPENING_BALANCE', RECEIPT: 'RECEIPT', ISSUE: 'ISSUE',
  RETURN_FROM_SITE: 'RETURN_FROM_SITE', RETURN_TO_SUPPLIER: 'RETURN_TO_SUPPLIER',
  TRANSFER_OUT: 'TRANSFER_OUT', TRANSFER_IN: 'TRANSFER_IN',
  ADJUSTMENT: 'ADJUSTMENT', VOID: 'VOID',
} as const;
export type MovementTypeValue = (typeof MovementType)[keyof typeof MovementType];

export const MovementDirection = { IN: 'IN', OUT: 'OUT' } as const;
export type MovementDirectionValue = (typeof MovementDirection)[keyof typeof MovementDirection];

/** The direction a type fixes, or null when it depends on the row (ADJUSTMENT, VOID). See D-010. */
export function fixedDirectionOf(type: MovementTypeValue): MovementDirectionValue | null;

export const ReturnReason = {
  EXCESS: 'EXCESS', DAMAGED: 'DAMAGED', NOT_MATCHING_SPEC: 'NOT_MATCHING_SPEC', OTHER: 'OTHER',
} as const;
export type ReturnReasonValue = (typeof ReturnReason)[keyof typeof ReturnReason];

/** HANDOVER section 7.2: back-dating beyond this needs STORES_MANAGER. */
export const DEFAULT_BACKDATE_LIMIT_DAYS = 7;

/** The three types M1 exposes over HTTP. The engine handles all nine (see the M1 plan). */
export const M1_MOVEMENT_TYPES: readonly MovementTypeValue[];
```

`fixedDirectionOf` returns `IN` for `OPENING_BALANCE`, `RECEIPT`, `RETURN_FROM_SITE`, `TRANSFER_IN`; `OUT` for `ISSUE`, `RETURN_TO_SUPPLIER`, `TRANSFER_OUT`; `null` for `ADJUSTMENT` and `VOID`. Add a test asserting it is total over `Object.values(MovementType)` — a type added later without a direction must fail a test, not default silently to `IN`.

- [ ] **Step 6: Add the error codes to `errors.ts`**

Appended to `ERROR_CODES`, never reordered or renamed (the file's own comment explains why: an offline client may hold a queued command it will report with the old code).

```
ITEM_CODE_TAKEN, ITEM_CODE_IMMUTABLE, ITEM_INACTIVE, INSUFFICIENT_STOCK,
PROJECT_ARCHIVED, BACKDATE_NOT_ALLOWED, PRICE_NOT_ALLOWED, PRICE_ALREADY_SET,
PROJECT_NAME_TAKEN, CATEGORY_NAME_TAKEN, HOME_PROJECT_REQUIRED
```

- [ ] **Step 7: Add both catalogue halves**

`apps/web/src/locales/en/errors.json`:

```json
"ITEM_CODE_TAKEN": "That item code is already in use.",
"ITEM_CODE_IMMUTABLE": "An item code cannot change once the item has movements.",
"ITEM_INACTIVE": "That item is deactivated. Reactivate it to record an inbound movement.",
"INSUFFICIENT_STOCK": "Not enough stock available.",
"PROJECT_ARCHIVED": "This project is archived and cannot be changed.",
"BACKDATE_NOT_ALLOWED": "That date is older than your back-dating limit. Ask a stores manager to record it.",
"PRICE_NOT_ALLOWED": "You cannot enter prices on this project.",
"PRICE_ALREADY_SET": "This receipt already has a price.",
"PROJECT_NAME_TAKEN": "A project with that name already exists.",
"CATEGORY_NAME_TAKEN": "A category with that name already exists.",
"HOME_PROJECT_REQUIRED": "Choose the project this user will work on."
```

`apps/web/src/locales/ar/errors.json`:

```json
"ITEM_CODE_TAKEN": "هذا الرمز مستخدم بالفعل لصنف آخر.",
"ITEM_CODE_IMMUTABLE": "لا يمكن تغيير رمز الصنف بعد تسجيل أول حركة.",
"ITEM_INACTIVE": "هذا الصنف غير مُفعَّل. فعِّله أولاً لتسجيل حركة إدخال.",
"INSUFFICIENT_STOCK": "الكمية المتاحة غير كافية.",
"PROJECT_ARCHIVED": "هذا المشروع مؤرشف، ولا يمكن تعديل بياناته.",
"BACKDATE_NOT_ALLOWED": "التاريخ أقدم من الحد المسموح. اطلب من مدير المخازن تسجيلها.",
"PRICE_NOT_ALLOWED": "لا تملك صلاحية إدخال الأسعار في هذا المشروع.",
"PRICE_ALREADY_SET": "تم إدخال سعر هذا الاستلام بالفعل.",
"PROJECT_NAME_TAKEN": "يوجد مشروع بهذا الاسم بالفعل.",
"CATEGORY_NAME_TAKEN": "يوجد تصنيف بهذا الاسم بالفعل.",
"HOME_PROJECT_REQUIRED": "اختر المشروع الذي سيعمل عليه هذا المستخدم."
```

Write these with the Write/Edit tools, not a shell heredoc. During M0, four separate attempts to write non-Latin content through a quoted heredoc produced silent corruption that every structural test passed — key parity holds and an Arabic-range regex is satisfied by any Arabic bytes, so nothing catches it but reading the file.

- [ ] **Step 8: Write the schema tests** — `packages/shared/src/schemas/movement.test.ts`

```ts
it('rejects a receipt with a non-positive quantity', () => {
  expect(createReceiptSchema.safeParse({ ...base, qty: '0' }).success).toBe(false);
});
it('rejects a quantity with more than 3 decimal places', () => {
  expect(createReceiptSchema.safeParse({ ...base, qty: '1.0001' }).success).toBe(false);
});
it('accepts a receipt with no unit price (price pending)', () => {
  expect(createReceiptSchema.parse({ ...base, unitPrice: undefined }).unitPrice).toBeUndefined();
});
it('accepts a zero unit price, which is a free delivery rather than a missing price', () => {
  expect(createReceiptSchema.parse({ ...base, unitPrice: '0' }).unitPrice).toBe('0');
});
it('requires returnNote when the reason is OTHER', () => {
  expect(createIssueSchema.safeParse({ ...issueBase, returnReason: 'OTHER' }).success).toBe(false);
});
it('rejects an occurredAt in the future', () => {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
  expect(createIssueSchema.safeParse({ ...issueBase, occurredAt: tomorrow }).success).toBe(false);
});
```

An item with neither `nameEn` nor `nameAr` is a `.refine` on `createItemSchema` (HANDOVER §7.1: "at least one required") and fails as `VALIDATION_FAILED` — it needs no error code of its own.

- [ ] **Step 9: Run them to verify they fail, then write the schemas**

Run: `pnpm --filter @raseed/shared test`
Expected: FAIL — module not found.

Quantities and prices cross the wire as **strings**, not numbers: a JSON number cannot carry a decimal exactly, and HANDOVER §7.3 forbids floats for persisted values. Use a `decimalString(maxDp)` helper that trims, rejects anything `dec()` refuses, and bounds the scale.

```ts
// schemas/catalog.ts
export const createCategorySchema  // { nameEn?, nameAr?, } at least one, max 120
export const createItemSchema      // { code, nameEn?, nameAr?, categoryId, unit, minQty?, tracksExpiry?, dimensions?, pcsPerBox?, m2PerBox?, notes?, customFields? }
export const updateItemSchema      // createItemSchema minus `code`, all optional, plus `active`
export const itemQuerySchema       // { q?, categoryId?, active?, cursor?, limit? }

// schemas/project.ts
export const createProjectSchema   // { name }
export const updateProjectSchema   // { name?, storekeeperCanEnterPrices?, requireApprovalOverPlan?, extraSeats? }

// schemas/user.ts (additions)
export const createUserSchema      // { name, email?, phone?, role, homeProjectId, locale? } — refine: email or phone
export const updateUserSchema      // { name?, role?, homeProjectId?, locale?, active? }

// schemas/movement.ts
export const createOpeningBalanceSchema  // { projectId, itemId, qty, unitCost, occurredAt }
export const createReceiptSchema         // { projectId, itemId, qty, unitPrice?, supplier?, docNo?, expiryDate?, occurredAt, customFields? }
export const createIssueSchema           // { projectId, itemId, qty, block?, floor?, apartment?, element?, supervisor?, occurredAt, customFields? }
export const setReceiptPriceSchema       // { unitPrice }
export const itemCardQuerySchema         // { projectId?, from?, to?, cursor?, limit? }
```

`createItemSchema.code` is uppercased and trimmed in the schema, so `cement-01` and `CEMENT-01` cannot both exist — the uniqueness index is on the stored value, and normalising at the boundary is what makes the index mean what the client expects.

- [ ] **Step 10: Export from `index.ts`, run the whole suite**

Run: `pnpm --filter @raseed/shared test && pnpm --filter @raseed/web test -- locales && pnpm typecheck`
Expected: PASS. `locales.test.ts` proves en/ar parity over the new keys; if it passes without the Arabic file having been edited, the parity test has a hole — report it.

- [ ] **Step 11: Record D-010 in `docs/DECISIONS.md`** (persisted `direction`), and update the Q-table rows for **Q2** and **Q6** to the rulings this milestone adopts: Q2 — ACCOUNTANT is scoped to its `homeProjectId` in v1, no join table yet, a later `AccountantProject` table being purely additive; Q6 — `RETURN_FROM_SITE` re-enters at the originating issue's `unitCost` when the return references one, and at the current average otherwise, which is HANDOVER §7.3's stated order of preference and replaces the "current average always" assumption recorded during M0.

- [ ] **Step 12: Commit**

```bash
git add packages/shared/src apps/web/src/locales docs/DECISIONS.md
git commit -m "feat(shared): add movement vocabulary, M1 error codes and Western-digit formatting"
```

---

## Task 3: Schema, migration, RLS and least-privilege grants

**Files:**
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/tenancy/tenant-models.ts`, `apps/api/test/helpers/app.ts` (`resetDb` truncate list)
- Create: `apps/api/prisma/migrations/<timestamp>_m1_catalog_movements/migration.sql`

**Interfaces:**
- Produces: the `Category`, `Item`, `Movement`, `ItemBalance` Prisma models and `Company.backdateLimitDays`, which every later API task reads.

- [ ] **Step 1: Add the models to `schema.prisma`**

Follow the M0 conventions exactly: `@db.Uuid` ids, `@db.VarChar(n)` strings, `createdAt`/`updatedAt`, `@@map` to a snake_case plural table, `onDelete: Cascade` from `Company`.

Decimal columns and their scales — Review Focus 1:

| Column | Type | Why |
|---|---|---|
| `Movement.qty` | `@db.Decimal(18, 3)` | `QTY_DP` is 3 |
| `Movement.unitPrice`, `unitCost` | `@db.Decimal(18, 4)` | Unit costs need more scale than money: an average of 820.0000 divided across 150 bags must not be truncated at 2 before it is multiplied back up. This holds for the **entered** `unitPrice` too, not just the computed `unitCost` — HANDOVER §14 says the pilot's historical prices come from spreadsheets where a unit price was derived by dividing a bulk total by a quantity, so values like `816.6667` are real input that M4's import must accept. `@raseed/shared` validates `unitPrice` at 4 decimal places for that reason, with a 14-digit integer cap (18 − 4). The UI still *presents* money at 2 places via `formatMoney` |
| `Movement.totalValue` | `@db.Decimal(18, 2)` | `MONEY_DP` is 2 |
| `ItemBalance.qty` | `@db.Decimal(18, 3)` | |
| `ItemBalance.avgCost` | `@db.Decimal(18, 4)` | |
| `ItemBalance.value` | `@db.Decimal(18, 2)` | |
| `Item.minQty`, `pcsPerBox`, `m2PerBox` | `@db.Decimal(18, 3)` | |

New enums `MovementType`, `MovementDirection`, `ReturnReason`, mirroring `packages/shared/src/enums.ts` value for value.

`Movement` follows HANDOVER §15's field list, plus `companyId` and three columns the spec's sketch does not name:

- `direction MovementDirection` — D-010, explained in Task 2.
- `sourceUnitCost Decimal? @db.Decimal(18, 4)` — the cost a row enters at when that cost was established elsewhere: a `TRANSFER_IN` enters at the source project's average (§7.3) and a `RETURN_FROM_SITE` at the cost it was issued at (§7.3, Q6). Without it, `replay`'s `LedgerMovement.sourceUnitCost` has nowhere to come from and those two rules become unimplementable in M2 without a migration.
- `sourceMovementId String? @db.Uuid` — the movement that cost came from, so a return is traceable to its issue rather than merely annotated with a number. Nullable and self-referential; M1 writes neither column (it ships no returns or transfers), and that is exactly why they must exist now rather than after the ledger holds pilot data.

Constraints that matter:

- `@@unique([clientCommandId])` — offline idempotency (M5 relies on it; the column exists from here).
- `@@unique([voidsMovementId])` — one void per movement.
- `@@index([companyId, projectId, itemId, occurredAt, createdAt, id])` — the replay read order, so a 10k-movement item card meets §13's 2s target without a sort.
- `@@index([companyId, projectId, pricePending])` — the price-pending alert (§7.8).
- `ItemBalance` keys `@@id([projectId, itemId])` and carries `companyId` (required by the tenancy extension and RLS).
- `Item` keeps `@@unique([companyId, code])` from §15.
- `Category` gets `@@unique([companyId, nameEn])` and `@@unique([companyId, nameAr])`, each nullable — Postgres treats NULLs as distinct, so a category with only an Arabic name does not collide with every other English-only category.

`Company.backdateLimitDays Int @default(7)` — HANDOVER §7.2's "setting, default 7", which had no field to read.

- [ ] **Step 2: Generate the migration**

Run: `pnpm --filter @raseed/api db:migrate -- --name m1_catalog_movements --create-only`

`--create-only` because the generated SQL needs the RLS and grant statements appended before it is applied. If the generate step fails on a locked Prisma engine DLL, a `pnpm dev` watcher is holding it — stop the watcher, do not work around it.

- [ ] **Step 3: Append RLS, FORCE, policies and grants to the migration SQL**

For each of `categories`, `items`, `movements`, `item_balances`, following `20261107054430_m0_rls/migration.sql`:

```sql
ALTER TABLE "items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "items"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
```

No `auth_bootstrap` policy on any of them: nothing pre-authentication touches the catalog or the ledger.

Then the grants. `docker/init-db.sql` declares default privileges for `raseed_owner` to `raseed_app` only, so `raseed_app` is already covered and `raseed_auth` already receives nothing — but assert it rather than assume it, because this is the hole M0's ruling 70 closed and a later milestone will add more tables:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON "categories", "items", "item_balances" TO "raseed_app";

-- Append-only ledger (HANDOVER 7.2): "Rows are never updated in place for
-- quantities or costs that users entered" -- corrections are a VOID row plus a
-- new movement.
--
-- The REVOKE is load-bearing and MUST come first. `ALTER DEFAULT PRIVILEGES`
-- in docker/init-db.sql already granted table-level UPDATE and DELETE on every
-- future table to raseed_app, and PostgreSQL grants are ADDITIVE: a
-- column-level GRANT layered on a table-level one restricts nothing. Without
-- these two lines the column list below is decoration and the append-only
-- guarantee reads as true while being false.
REVOKE UPDATE, DELETE ON "movements" FROM "raseed_app";
GRANT SELECT, INSERT ON "movements" TO "raseed_app";
GRANT UPDATE ("unitCost", "totalValue", "unitPrice", "pricePending", "voided") ON "movements" TO "raseed_app";

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.role_table_grants
             WHERE grantee = 'raseed_auth' AND table_name IN ('categories','items','movements','item_balances')) THEN
    RAISE EXCEPTION 'raseed_auth must hold no privilege on the M1 tables';
  END IF;
END $$;
```

Column-level `GRANT UPDATE` is the mechanism that makes the append-only rule structural rather than a convention: `qty`, `occurredAt`, `projectId` and `itemId` cannot be rewritten by the application role at all, so a service bug cannot quietly restate history. `unitPrice`/`pricePending` are updatable because §7.3's late-price flow sets them; `voided` because M2's void flow does; `unitCost`/`totalValue` because replay owns them.

- [ ] **Step 4: Register the models in `tenant-models.ts`**

Add `Category: 'companyId'`, `Item: 'companyId'`, `Movement: 'companyId'`, `ItemBalance: 'companyId'`.

- [ ] **Step 5: Run the guard tests to verify they would have failed**

Run: `pnpm --filter @raseed/api test -- tenant.extension`
Expected: PASS. Then **prove the guard works**: temporarily delete the `Movement` line from `TENANT_MODELS` and re-run — it must FAIL naming `Movement`. Restore the line. A registry guard nobody has seen fail is a registry guard that does not run.

- [ ] **Step 5b: Prove the append-only grant actually binds**

A grant nobody has watched refuse something is a grant that may not work. Create `apps/api/test/append-only.e2e-spec.ts`, which connects as the **app** role (`TEST_DATABASE_URL`, not the admin URL) inside a tenant context and asserts:

```ts
it('refuses to rewrite a movement quantity', async () => {
  await expect(
    prisma.runInTenant(ctx, (db) => db.$executeRaw`UPDATE "movements" SET "qty" = 1 WHERE "id" = ${id}::uuid`),
  ).rejects.toThrow(/permission denied/i);
});
it('refuses to delete a movement', async () => { … });
it('allows the valuation columns to be written', async () => { … });
```

The third assertion is what stops the revoke from being over-broad: if it fails, `recompute` in Task 9 cannot work, and finding that out here is far cheaper than finding it out there.

- [ ] **Step 6: Extend `resetDb` and apply the migration**

`resetDb` in `apps/api/test/helpers/app.ts` truncates in dependency order; add the four new tables ahead of `projects`:

```ts
'TRUNCATE TABLE audit_logs, movements, item_balances, items, categories, users, projects, subscriptions, companies CASCADE'
```

Run: `pnpm --filter @raseed/api db:deploy && pnpm --filter @raseed/api db:deploy:test`
Expected: both report the migration applied.

- [ ] **Step 7: Verify the boot guard covers the new tables**

Run: `pnpm --filter @raseed/api test:e2e -- boot-guard`
Expected: PASS. The guard derives its table list from the catalog (every table with a `companyId` column), so the four new tables are covered without being registered anywhere — but confirm it: in a scratch copy of the test database run `ALTER TABLE movements NO FORCE ROW LEVEL SECURITY` and check that boot refuses, then restore. Report the exact error text.

- [ ] **Step 8: Run the full suite and commit**

Run: `pnpm lint && pnpm typecheck && pnpm test && pnpm --filter @raseed/api test:e2e`

```bash
git add apps/api/prisma apps/api/src/tenancy/tenant-models.ts apps/api/test/helpers/app.ts
git commit -m "feat(api): add catalog and ledger tables with forced RLS and append-only grants"
```

---

## Task 4: The valuation engine

The milestone's gate: "Cement example test passes". Written test-first, as HANDOVER §19 requires. Pure, synchronous, no database, no Nest — so the hard part is tested without a fixture.

**Files:**
- Create: `apps/api/src/valuation/movement-order.ts`, `apps/api/src/valuation/movement-order.test.ts`, `apps/api/src/valuation/replay.ts`, `apps/api/src/valuation/replay.test.ts`

**Interfaces:**
- Consumes: `dec`, `weightedAverage`, `roundMoney`, `roundQty`, `MovementType`, `MovementDirection` from `@raseed/shared`.
- Produces:

```ts
export interface LedgerMovement {
  id: string;
  type: MovementTypeValue;
  direction: MovementDirectionValue;
  qty: Decimal.Value;
  /** Entered price for inbound rows. Null when pricePending, or for outbound rows. */
  unitPrice: Decimal.Value | null;
  pricePending: boolean;
  /** TRANSFER_IN and RETURN_FROM_SITE enter at a cost established elsewhere (HANDOVER 7.3). */
  sourceUnitCost: Decimal.Value | null;
  occurredAt: Date;
  createdAt: Date;
  voided: boolean;
  /** The movement this row reverses, for VOID. */
  voidsMovementId: string | null;
}

export interface ValuedMovement {
  id: string;
  unitCost: Decimal;
  totalValue: Decimal;
  /** Running balance AFTER this movement — what the item card's balance column shows. */
  balanceQty: Decimal;
  balanceAvgCost: Decimal;
  balanceValue: Decimal;
}

export interface ReplayResult {
  movements: ValuedMovement[];
  qty: Decimal;
  avgCost: Decimal;
  value: Decimal;
  /** Non-zero means this balance is provisional (HANDOVER 7.3). */
  pricePendingCount: number;
}

/** Pure. Sorts its input; never mutates it. */
export function replay(movements: readonly LedgerMovement[]): ReplayResult;

export function compareMovements(a: LedgerMovement, b: LedgerMovement): number;
```

- [ ] **Step 1: Write the cement test** — `apps/api/src/valuation/replay.test.ts`

HANDOVER §7.3's worked example, verbatim. These five numbers are the milestone's acceptance criterion; do not adjust them to match an implementation.

```ts
it('values the cement example from HANDOVER 7.3', () => {
  const result = replay([
    inbound('m1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
    inbound('m2', 'RECEIPT', { qty: '50', unitPrice: '860', occurredAt: day(2) }),
    outbound('m3', 'ISSUE', { qty: '60', occurredAt: day(3) }),
  ]);

  const [r1, r2, i1] = result.movements;
  expect(r1.totalValue.toFixed(2)).toBe('80000.00');
  expect(r2.totalValue.toFixed(2)).toBe('43000.00');
  expect(r2.balanceQty.toFixed(0)).toBe('150');
  expect(r2.balanceAvgCost.toFixed(0)).toBe('820');
  expect(r2.balanceValue.toFixed(2)).toBe('123000.00');
  expect(i1.unitCost.toFixed(0)).toBe('820');
  expect(i1.totalValue.toFixed(2)).toBe('49200.00');
  expect(result.qty.toFixed(0)).toBe('90');
  expect(result.avgCost.toFixed(0)).toBe('820');
  expect(result.value.toFixed(2)).toBe('73800.00');
});
```

- [ ] **Step 2: Write the rest of the engine's tests**

Each pins a rule the spec states, in the spec's own terms.

```ts
it('leaves the average unchanged on an outbound movement', …)            // 7.3
it('values an outbound movement at the average at that moment, not the latest', …)
it('treats a price-pending receipt as qty-only and counts it as pending', …)  // 7.3
it('revalues every later movement once a pending price is set', …)       // 7.3 replay
it('enters a TRANSFER_IN at its sourceUnitCost, not the destination average', …)  // 7.3
it('enters a RETURN_FROM_SITE at its sourceUnitCost when it has one', …)  // Q6
it('enters a RETURN_FROM_SITE at the current average when it has none', …)  // Q6
it('excludes a voided movement and the VOID row that reverses it', …)    // 7.2
it('reverses in the opposite direction when a VOID has no matching row in the window', …)
it('returns a zero balance and a zero average for an empty ledger', …)
it('returns a zero average when the balance reaches exactly zero', …)
it('keeps the average when a zero-quantity movement is replayed', …)
it('values a zero-cost receipt at zero without treating it as price-pending', …)
it('does not mutate its input array', …)
```

Then Review Focus 3 — determinism — in `movement-order.test.ts`:

```ts
it('orders by occurredAt, then createdAt, then id', () => {
  const same = { occurredAt: day(1), createdAt: at(1) };
  const a = mk('aaa', same);
  const b = mk('bbb', same);
  expect(compareMovements(a, b)).toBeLessThan(0);
});

it('values a ledger identically however its rows arrive', () => {
  const ledger = [/* 6 movements, two sharing occurredAt and createdAt exactly */];
  const forward = replay(ledger);
  const reversed = replay([...ledger].reverse());
  expect(reversed.value.toFixed(2)).toBe(forward.value.toFixed(2));
  expect(reversed.movements.map((m) => m.id)).toEqual(forward.movements.map((m) => m.id));
});
```

The reversed-input test is the one that matters: a comparator that returns 0 for a tie leaves ordering to the sort's stability, which is input order, so the same ledger values differently depending on how it was read.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `pnpm --filter @raseed/api test -- valuation`
Expected: FAIL — `Cannot find module './replay'`.

- [ ] **Step 4: Implement `compareMovements`**

```ts
export function compareMovements(a: LedgerMovement, b: LedgerMovement): number {
  const byOccurred = a.occurredAt.getTime() - b.occurredAt.getTime();
  if (byOccurred !== 0) return byOccurred;
  const byCreated = a.createdAt.getTime() - b.createdAt.getTime();
  if (byCreated !== 0) return byCreated;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
```

Spelled out because the tie-break is the whole point and a signature alone does not determine it. `id` is a uuid v4, so the final order is arbitrary but **stable**, which is what determinism requires.

- [ ] **Step 5: Implement `replay`**

Fold over the sorted ledger carrying `{ qty, avgCost }`. Per row:

- A row counts as voided if **either** its own `voided` flag is set **or** a `VOID` row in the window targets it. The union is deliberate: requiring both to agree meant a `VOID` inserted without flipping its target's flag made the void do nothing, silently, with the error compounding forward — and that invariant would have been enforced in a different task entirely. A flagged row whose `VOID` lies outside the window is still excluded by its flag; a `VOID` whose target lies outside the window still applies its own reversal. A `VOID` that is itself voided reverses nothing.
- Inbound: `unitCost` is `sourceUnitCost ?? unitPrice ?? avgCost` — the current running average, **not** zero. An earlier draft of this plan said `?? 0`, which contradicted HANDOVER §7.3 ("or current avg if not traceable"), the Q6 row in `docs/DECISIONS.md`, and this task's own test `enters a RETURN_FROM_SITE at the current average when it has none`, which `?? 0` cannot pass. The rule generalises beyond returns: a `TRANSFER_IN` whose `sourceUnitCost` is missing degrades to the destination average rather than destroying value. Recorded as D-013. When `pricePending`, the cost contribution is zero and `pricePendingCount` increments, but `qty` still moves (HANDOVER §7.3: "quantity counts immediately"). Update the average with `weightedAverage`.
- Outbound: `unitCost` is the average **before** this row; `qty` decreases; the average is unchanged.
- `balanceValue` is `roundMoney(qty × roundUnitCost(avgCost))` rather than an accumulated sum, so the cached value can never drift from the quantity and average it is derived from — and so the three numbers a user sees on the item card multiply out by hand. One rule governs every stored money figure: **it derives from the rounded unit cost printed beside it.** That covers the movement pair (`unitCost` / `totalValue`) and the balance triple alike; two pairs under two rounding rules is worse than either rule applied uniformly, because a reader who learns one will be confidently wrong about the other.

Carry the average at full precision and round only on output. Rounding the average each step accumulates error across a long ledger — the cement example survives either way, which is exactly why a test cannot be the only thing holding this rule, and why the suite carries one fixture (`carries the average at full precision, so a rounded step does not feed the next one`) whose only job is to pin it.

`replay` is **total: it never throws.** A back-dated outbound can order before the receipt that supplied it, driving the running quantity negative — ordinary data, since HANDOVER §7.3 makes back-dating a first-class replay trigger, and a write-time check against the *final* balance does not catch it. A negative running quantity therefore contributes no cost basis (clamped to zero for the averaging step only), the real negative stays visible in `balanceQty`, and every offending movement id is listed in `ReplayResult.negativeAt`. The two callers then choose: Task 9's write path rejects with `INSUFFICIENT_STOCK`, which is exactly what a back-dated issue exceeding the balance at its own date is; Task 10's item card renders the row with a flag; and M4's import of the pilot's defective historical data gets the data-quality signal HANDOVER §14 asks for ("report, not silently fix"). A throwing engine would have turned a messy-data item card into a 500.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm --filter @raseed/api test -- valuation`
Expected: PASS. The suite reached 28 tests across the two files as implemented — the count
grew through review, so treat it as a floor rather than a target, and never add tests to
reach a number.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/valuation
git commit -m "feat(api): add the deterministic moving-average valuation engine"
```

---

## Task 5: Entitlements — project and seat limits under a row lock

HANDOVER §5's "hard enforcement" is non-negotiable and clause 4 names the mechanism: "Check limits inside a DB transaction with a row lock on the company (`SELECT ... FOR UPDATE`) to prevent races creating extra projects/users." The milestone's second gate is "limits enforced under concurrent requests", so the concurrency test is the deliverable, not a nicety. Test-first per §19.

**Files:**
- Create: `apps/api/src/entitlements/entitlements.service.ts`, `apps/api/src/entitlements/entitlements.module.ts`, `apps/api/test/entitlements.lock.e2e-spec.ts`

> **Pre-flight ruling F2.** The HTTP concurrency suite below cannot live in this task: it calls `POST /projects` and `POST /users`, which do not exist until Tasks 6 and 7. Leaving a suite red across two tasks would break this plan's own constraint that each task ends with a testable deliverable, and would train the next reviewers to tolerate red. **This task proves the lock directly, with no HTTP.** The three-project race moves to Task 6 and the four-user race to Task 7, each landing in the task that owns its endpoint. HANDOVER §16's gate is unchanged.

**Interfaces:**
- Consumes: `PrismaService.db`, `currentTenant()`.
- Produces:

```ts
@Injectable()
export class EntitlementsService {
  /** Locks the company row, counts ACTIVE projects, throws PLAN_PROJECT_LIMIT. */
  async assertCanAddProject(): Promise<void>;
  /** Locks the company row, counts active users in the project, throws SEAT_LIMIT. */
  async assertCanAddSeat(projectId: string): Promise<void>;
  /** For the UI's "2 of 3 used" counter (HANDOVER section 8.13). */
  async seatUsage(projectId: string): Promise<{ used: number; total: number }>;
  /** For the UI's "Add project" disabled state. */
  async projectUsage(): Promise<{ used: number; max: number | null }>;
}
```

Both `assert*` methods run inside the caller's request transaction — the one the `TenantTransactionInterceptor` already opened — so the lock they take is released when the request commits. `TenantDb` deliberately has no `$transaction` (M0 removed it, so a nested transaction is a compile error); do not reach for one.

- [ ] **Step 1: Write the lock proof** — `apps/api/test/entitlements.lock.e2e-spec.ts`

This is the mechanism test, and it needs no routes. Two `runInTenant` transactions on the same company, both calling `assertCanAddProject`; the second must block until the first commits.

```ts
it('serialises two concurrent limit checks on the same company', async () => {
  const order: string[] = [];
  let releaseFirst: () => void;
  const gate = new Promise<void>((r) => { releaseFirst = r; });

  const first = prisma.runInTenant(ctx(companyA), async () => {
    await entitlements.assertCanAddProject();
    order.push('first-locked');
    await gate;                       // hold the lock
    order.push('first-committing');
  });
  await waitFor(() => order.includes('first-locked'));

  const second = prisma.runInTenant(ctx(companyA), async () => {
    await entitlements.assertCanAddProject();
    order.push('second-locked');
  });
  // The second must NOT have acquired the lock while the first holds it.
  await delay(250);
  expect(order).not.toContain('second-locked');

  releaseFirst!();
  await Promise.all([first, second]);
  expect(order).toEqual(['first-locked', 'first-committing', 'second-locked']);
});

it('does not serialise checks for different companies', async () => {
  // Same shape, companyA and companyB: both must acquire immediately.
  // Without this, a lock on the wrong row (or a table lock) passes the test above.
});

it('throws TENANT_CONTEXT_MISSING when the lock selects no row', async () => {
  // A forged company id is filtered by RLS, so FOR UPDATE locks nothing and
  // returns zero rows -- which must not read as a successfully taken lock.
});
```

The second spec is the one that stops a false pass: a lock taken on the wrong row, or a `LOCK TABLE`, satisfies the first spec perfectly.

The HTTP races that Tasks 6 and 7 inherit are specified there. For reference, they assert that of three concurrent `POST /projects` on BASIC exactly one returns 201 and two return 409 `PLAN_PROJECT_LIMIT`, and that of four concurrent `POST /users` into a 3-seat project holding one user exactly two succeed — each followed by a database count, because a service that returns 409 *after* inserting the row passes a response-only assertion.

A pooling note that Tasks 6 and 7 both need: each in-flight request holds one
pooled connection for its whole duration, and `runInTenant` fails after
`maxWait: 5_000` rather than queueing. The e2e suite's pool must therefore be at
least 5 for the four-user race. If a concurrency test fails with P2028 rather
than 409, that is the connection ceiling, not the lock. Set `connection_limit`
in `.env.test.example` as part of THIS task, so both later tasks inherit it.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @raseed/api test:e2e -- entitlements`
Expected: FAIL — `EntitlementsService` does not exist. The lock specs need no HTTP
route, so this task goes green on its own.

- [ ] **Step 3: Implement `EntitlementsService`**

The lock, then the count, then return — the order is the mechanism:

```ts
await this.prisma.db.$queryRaw`
  SELECT "id" FROM "companies" WHERE "id" = ${companyId}::uuid FOR UPDATE`;
```

`$queryRaw` is **not** rewritten by the tenancy extension, so `companyId` is interpolated explicitly — as a parameter, never by string concatenation. RLS still applies to the statement, so a forged id selects zero rows and takes no lock; assert the result has exactly one row and throw `TENANT_CONTEXT_MISSING` otherwise, or a missing lock would read as a successful one.

`maxProjects` of `null` means unlimited (ENTERPRISE) — a `null >= n` comparison is false in JS, so a bare `>=` would accidentally do the right thing here for the wrong reason. Test it and branch on `null` explicitly.

Seat total is `plan.seatsPerProject + project.extraSeats`, read from the DB, never from the `SEATS_PER_PROJECT` constant — HANDOVER §5 says prices and limits live in the `Plan` table, not in code. `SEATS_PER_PROJECT` exists only to seed it.

- [ ] **Step 4: Run the lock proof**

Run: `pnpm --filter @raseed/api test:e2e -- entitlements`
Expected: PASS (3 tests). Then prove the proof: change the lock to
`SELECT "id" FROM "companies" WHERE "id" = ${companyId}::uuid` with no
`FOR UPDATE`, re-run, and confirm the first spec FAILS. Restore it. A
serialisation test that passes without a lock is testing the event loop.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/entitlements apps/api/test/entitlements.lock.e2e-spec.ts .env.test.example
git commit -m "feat(api): enforce project and seat limits under a company row lock"
```

---

## Task 6: Projects module and project access scoping

**Files:**
- Create: `apps/api/src/projects/projects.service.ts`, `projects.controller.ts`, `projects.module.ts`, `project-access.service.ts`, `projects.service.test.ts`
- Create: `apps/api/test/projects.e2e-spec.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Consumes: `EntitlementsService.assertCanAddProject`, `projectUsage`; `AuditService.record`; `createProjectSchema`, `updateProjectSchema`.
- Produces:

```ts
@Injectable()
export class ProjectAccessService {
  /**
   * The single project-scoping rule (HANDOVER section 4). Company-wide roles
   * (STORES_MANAGER, MANAGEMENT) reach every project; STOREKEEPER and
   * ACCOUNTANT reach only their homeProjectId (Q2). Throws FORBIDDEN.
   */
  async assertCanAccess(projectId: string): Promise<void>;
  /** Null means every project in the company. */
  scopeFilter(): { projectId?: string };
  /** Throws PROJECT_ARCHIVED. Call before any write that targets a project. */
  async assertWritable(projectId: string): Promise<void>;
}
```

Routes: `POST /projects` (MANAGEMENT), `GET /projects` (any role, scoped), `GET /projects/:id` (scoped), `PATCH /projects/:id` (MANAGEMENT, STORES_MANAGER for the two project settings per §4), `POST /projects/:id/archive` (MANAGEMENT).

- [ ] **Step 1: Write the failing e2e tests** — `apps/api/test/projects.e2e-spec.ts`

```ts
it('creates the first project and assigns the founding MANAGEMENT user to it', async () => {
  const res = await post('/projects', { name: 'SYMPHONY' }).expect(201);
  const founder = await ctx.owner.user.findUniqueOrThrow({ where: { id: tenant.userId } });
  expect(founder.homeProjectId).toBe(res.body.id);
});
it('does not reassign the founder when a second project is created', async () => { … });
it('rejects a duplicate project name with PROJECT_NAME_TAKEN', async () => { … });
it('refuses project creation to a STORES_MANAGER', async () => { … });  // 4: billing/plan is MANAGEMENT
it('lists only the home project for a STOREKEEPER', async () => { … });
it('lists every project for a STORES_MANAGER', async () => { … });
it('returns 404, not 403, for another company project', async () => { … });  // 13
it('frees a project slot when the project is archived', async () => { … });  // 5.6
it('rejects a PATCH against an archived project with PROJECT_ARCHIVED', async () => { … });
it('audits the creation with the project id and name', async () => { … });  // 13

// Relocated here by pre-flight ruling F2. HANDOVER 5.4 names the mechanism and
// 16 makes it a milestone gate, so it is proven in the task that owns the route.
it('rejects all but one of three concurrent project creations on BASIC', async () => {
  // BASIC allows 1 project; signup creates none.
  const results = await Promise.allSettled(
    ['Alpha', 'Beta', 'Gamma'].map((name) =>
      request(app.getHttpServer())
        .post('/projects')
        .set('authorization', `Bearer ${tenant.token}`)
        .send({ name }),
    ),
  );
  const created = results.filter((r) => r.status === 'fulfilled' && r.value.status === 201);
  const refused = results.filter((r) => r.status === 'fulfilled' && r.value.status === 409);

  expect(created).toHaveLength(1);
  expect(refused).toHaveLength(2);
  expect(refused.map((r) => (r as PromiseFulfilledResult<Response>).value.body.code))
    .toEqual([ERROR_CODES.PLAN_PROJECT_LIMIT, ERROR_CODES.PLAN_PROJECT_LIMIT]);
  // The row count is the assertion that matters: a service returning 409 AFTER
  // inserting passes a response-only check.
  expect(await ctx.owner.project.count({ where: { companyId: tenant.companyId } })).toBe(1);
});

it('allows unlimited projects on ENTERPRISE (maxProjects null)', async () => { … });  // 5
it('does not count an archived project against the project limit', async () => { … });  // 5.6
```

The founder auto-assignment is the Q1 ruling made concrete: signup creates a MANAGEMENT user with `homeProjectId: null` because no project exists yet, and leaving it null permanently would give every BASIC company a fourth seat for free. Creating the first project is the moment the hole closes.

A cross-company project id must return `NOT_FOUND`, not `FORBIDDEN`: RLS filters the row out, so the handler genuinely cannot see it, and a 403 would confirm the id exists in some other tenant.

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @raseed/api test:e2e -- projects`
Expected: FAIL — 404 on every route.

- [ ] **Step 3: Implement `ProjectAccessService`**

Read `role` and `homeProjectId` from `currentTenant()`, not from a request object: the interceptor has already revalidated both against the user row this request, which is the only reason they can be trusted (and `docs/M0-RULINGS.md` ruling 40 notes that reassigning a user's project therefore forces a re-login — M1's user screens must say so rather than discover it).

Use `COMPANY_WIDE_ROLES` from `@raseed/shared`, not a local literal.

- [ ] **Step 4: Implement `ProjectsService` and the controller**

`create` runs `assertCanAddProject()` first, then the insert, then the founder assignment, then the audit — all inside the request transaction, so a refused limit leaves nothing behind. Map the `@@unique([companyId, name])` violation to `PROJECT_NAME_TAKEN`.

Deriving the field from the input rather than from `meta.target` is mandatory here: D-004 records that Postgres withholds the unique-violation DETAIL line from RLS-subject roles, so `meta.target` is **always null** for every role this app connects as. A handler that branches on `meta.target` returns 500 instead of 409 — and does so intermittently, which is how it survives review. `Item.code` in Task 8 has the same trap.

`GET /projects` returns `projectUsage()` alongside the list, so the web app can disable "Add project" without a second call.

- [ ] **Step 5: Run the project and entitlement tests**

Run: `pnpm --filter @raseed/api test:e2e -- "projects|entitlements"`
Expected: PASS, including the project half of Task 5's concurrency suite.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/projects apps/api/src/app.module.ts apps/api/test/projects.e2e-spec.ts
git commit -m "feat(api): add projects with plan-limit enforcement and role scoping"
```

---

## Task 7: Users module, seat enforcement, and the logout audit

**Files:**
- Create: `apps/api/src/users/users.service.ts`, `users.controller.ts`, `users.module.ts`, `users.service.test.ts`
- Create: `apps/api/test/users.e2e-spec.ts`
- Modify: `apps/api/src/auth/auth.service.ts`, `apps/api/src/auth/auth.controller.ts` (logout audit), `apps/api/src/app.module.ts`

**Interfaces:**
- Consumes: `EntitlementsService.assertCanAddSeat`, `seatUsage`; `PasswordService.hash`; `AuditService.record`; `createUserSchema`, `updateUserSchema`.
- Produces: `UsersService` with `create`, `list`, `update`, `deactivate`, `reactivate`. `create` returns `{ user, temporaryPassword }` — the only time the password is ever readable.

Routes: all `@Roles(Role.MANAGEMENT)` per §4 ("manage users and roles"), except `GET /users`, which STORES_MANAGER may also read.

- [ ] **Step 1: Write the failing e2e tests**

```ts
it('creates a user and returns a one-time temporary password', async () => {
  const res = await post('/users', { name: 'Keeper', email: 'k@example.com', role: 'STOREKEEPER', homeProjectId: project.id }).expect(201);
  expect(res.body.temporaryPassword).toMatch(/^\S{16,}$/);
  expect(res.body.user.passwordHash).toBeUndefined();
});
it('lets the new user log in with the temporary password', async () => { … });
it('never returns the temporary password again', async () => {
  const created = await post('/users', { … }).expect(201);
  const fetched = await get(`/users`).expect(200);
  expect(JSON.stringify(fetched.body)).not.toContain(created.body.temporaryPassword);
});
it('rejects a user with no homeProjectId with HOME_PROJECT_REQUIRED', async () => { … });  // Q1
it('rejects an email already taken in another company with EMAIL_TAKEN', async () => { … });
it('reports seat usage per project', async () => {
  expect((await get('/users').expect(200)).body.seats).toEqual({ used: 2, total: 3 });
});
it('frees the seat on deactivation and allows a replacement', async () => { … });  // 5.6
it('refuses to reactivate a user when the project is full', async () => { … });
it('refuses user management to a STORES_MANAGER', async () => { … });
it('audits a role change with before and after', async () => { … });  // 13
it('audits a logout', async () => { … });  // M0-RULINGS ruling 38
it('never exposes passwordHash or sessionVersion through any user route', async () => { … });

// Relocated here by pre-flight ruling F2, the seat half of HANDOVER 16's
// "limits enforced under concurrent requests" gate.
it('rejects all but two of four concurrent user creations in a 3-seat project', async () => {
  // The project already holds one active user, so exactly two of the four win.
  const results = await Promise.allSettled(
    ['a', 'b', 'c', 'd'].map((k) =>
      request(app.getHttpServer())
        .post('/users')
        .set('authorization', `Bearer ${tenant.token}`)
        .send({ name: `User ${k}`, email: `seat-${k}@example.com`, role: 'STOREKEEPER', homeProjectId: project.id }),
    ),
  );
  const created = results.filter((r) => r.status === 'fulfilled' && r.value.status === 201);
  const refused = results.filter((r) => r.status === 'fulfilled' && r.value.status === 409);

  expect(created).toHaveLength(2);
  expect(refused).toHaveLength(2);
  expect(refused.every((r) => (r as PromiseFulfilledResult<Response>).value.body.code === ERROR_CODES.SEAT_LIMIT)).toBe(true);
  expect(await ctx.owner.user.count({ where: { homeProjectId: project.id, active: true } })).toBe(3);
});

it('counts extraSeats toward the project total', async () => { … });  // 5
```

The "never returns it again" test is the one that makes the one-time claim true. HANDOVER §8.2 wants invited users; there is no mail transport configured (`MAIL_FROM` exists, nothing sends), so M1 shows the password once to the MANAGEMENT user who created the account. Record as **D-011**, with the consequence that the password travels out of band and email invites are M2 or later.

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @raseed/api test:e2e -- users`
Expected: FAIL — 404 on every route.

- [ ] **Step 3: Implement `UsersService.create`**

`assertCanAddSeat(homeProjectId)` first, then generate the password, then hash, then insert, then audit. Generate with `randomBytes` from `node:crypto` — at least 16 characters, from an unambiguous alphabet (no `O`/`0`, `l`/`1`/`I`), because a manager will read it aloud or type it on a phone.

Email and phone are globally unique (M0's `@@unique` on each, with the reasoning in the schema comment: the login form has no company selector). A collision therefore maps to `EMAIL_TAKEN`/`PHONE_TAKEN` whichever company holds the address, exactly as signup does — and for the same reason it must not reveal which company. Reuse the field-from-input derivation; `meta.target` is null here too (D-004).

Unlike signup, this path runs **inside** a tenant context, so it uses `this.prisma.db`, never `prisma.auth`. `prisma.auth` has exactly four audited call sites and this is not a fifth: a cross-tenant client reachable from an authenticated management endpoint is a different and much worse thing than one reachable only pre-authentication. A duplicate address in another company therefore surfaces as a P2002 from the insert rather than a pre-check, which is correct — there is nothing to pre-check against that this role may legitimately see.

- [ ] **Step 4: Implement `update`, `deactivate`, `reactivate`, `list`**

`list` returns `{ users, seats }` per the UI's counter. `reactivate` re-checks the seat limit — deactivating frees a seat, so reactivating must take one. Changing `homeProjectId` into a full project must fail `SEAT_LIMIT`, and must take the seat it vacates into account when the move is within the same project.

Role and project changes force the user's next request to fail `UNAUTHENTICATED` (the interceptor revalidates both claims against the row). That is deliberate — the alternative is a storekeeper keeping access to their old site's stock — but the response must carry enough for the UI to explain it. Note in the report whether the current behaviour is good enough or needs a dedicated code; do not add a code speculatively.

- [ ] **Step 5: Audit logout**

`docs/M0-RULINGS.md` ruling 38 deferred this to M1 on the grounds that M1 brings user management, which §13 does cover. Logout mutates user state — it bumps `sessionVersion` and nulls `activeDeviceId` — so without a row nothing reconstructs who ended a session.

The reason it was deferred is the no-context fallback path in `AuthService.logout`: when there is no live tenant context it opens its own, and `AuditService` reads `currentTenant()`. Record from inside whichever context actually exists, and never guess a role — `audit_logs` has no role column, and `AuditService` deliberately does not read the context role because it is null (unresolved) on refresh and logout.

- [ ] **Step 6: Run the users and entitlement tests**

Run: `pnpm --filter @raseed/api test:e2e -- "users|entitlements|auth"`
Expected: PASS, including the seat half of Task 5's concurrency suite and the unchanged M0 auth suite.

- [ ] **Step 7: Record D-011 and commit**

```bash
git add apps/api/src/users apps/api/src/auth apps/api/src/app.module.ts apps/api/test/users.e2e-spec.ts docs/DECISIONS.md
git commit -m "feat(api): add user management with seat limits and one-time passwords"
```

---

## Task 8: Catalog — categories and items

HANDOVER §4: "The item catalog is controlled by STORES_MANAGER only (client requirement: 'one person controls the codes')."

**Files:**
- Create: `apps/api/src/catalog/categories.service.ts`, `items.service.ts`, `catalog.controller.ts`, `catalog.module.ts`, `items.service.test.ts`
- Create: `apps/api/test/catalog.e2e-spec.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Consumes: `createItemSchema`, `updateItemSchema`, `itemQuerySchema`, `createCategorySchema`; `AuditService`.
- Produces: `ItemsService` with `create`, `list`, `get`, `update`, and `CategoriesService` with `create`, `list`, `update`.

Routes: `GET` any authenticated role (the movement entry screen needs the picker); every write `@Roles(Role.STORES_MANAGER)`.

- [ ] **Step 1: Write the failing e2e tests**

```ts
it('creates an item with an Arabic name only', async () => { … });            // 7.1, 12
it('creates an item with an English name only', async () => { … });
it('rejects an item with neither name', async () => {                          // 7.1
  await post('/catalog/items', { code: 'X1', categoryId, unit: 'bag' }).expect(422);
});
it('normalises the code to upper case', async () => {
  expect((await post('/catalog/items', { code: 'cement-01', … }).expect(201)).body.code).toBe('CEMENT-01');
});
it('rejects a duplicate code with ITEM_CODE_TAKEN', async () => { … });        // 7.1
it('rejects a code differing only in case as a duplicate', async () => { … });
it('allows the same code in a different company', async () => { … });          // 13
it('allows a code change before the first movement', async () => { … });       // 7.1
it('rejects a code change after the first movement with ITEM_CODE_IMMUTABLE', async () => { … });
it('deactivates an item that has movements', async () => { … });               // 7.1
it('refuses to delete an item', async () => { … });                            // 7.1 never deleted
it('refuses catalog writes to a STOREKEEPER', async () => { … });              // 4
it('refuses catalog writes to a MANAGEMENT user', async () => {                // 4: one person controls the codes
  await post('/catalog/items', { … }).set(managementAuth).expect(403);
});
it('finds an item by code fragment, English name or Arabic name', async () => { … });  // 8.4
it('stores customFields without affecting any other field', async () => { … });  // 9
it('audits item creation and every field change', async () => { … });          // 13
```

The MANAGEMENT-refused test is the one worth keeping honest about. §4 gives MANAGEMENT "(none)" under Cannot, but the catalog row says STORES_MANAGER is "the ONLY role that can create/edit item codes", and §4's rules list repeats it. The specific rule beats the general table. Flag the tension in the report — if the client wants MANAGEMENT to be able to, that is a one-line change and a HANDOVER correction, not a redesign.

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @raseed/api test:e2e -- catalog`
Expected: FAIL — 404 on every route.

- [ ] **Step 3: Implement `CategoriesService`**

Map the two nullable unique indexes to `CATEGORY_NAME_TAKEN`. A category with only an Arabic name must not collide with every other English-only category — Postgres treats NULLs as distinct in a unique index, which is why Task 3 used two single-column indexes rather than one composite.

- [ ] **Step 4: Implement `ItemsService`**

`create`: the code arrives already uppercased and trimmed by the schema, so the DB index and the client's expectation agree. Map P2002 to `ITEM_CODE_TAKEN` — again from the input, not `meta.target` (D-004).

`update`: when `code` is present and differs from the stored value, count movements for the item; non-zero throws `ITEM_CODE_IMMUTABLE`. Do the count inside the request transaction, so a movement landing concurrently cannot slip between the check and the write.

`list`: search `q` across `code`, `nameEn` and `nameAr` with a case-insensitive contains, cursor-paginated on `(code, id)`. Return `nameEn` and `nameAr` both — §12 says the UI shows the user's language with the other as fallback, which is a presentation decision and belongs in the web app, not in the endpoint.

No delete route at all. HANDOVER §7.1: "Items with movements can be deactivated, never deleted." Not implementing it is stronger than implementing it with a guard.

- [ ] **Step 5: Run the catalog tests**

Run: `pnpm --filter @raseed/api test:e2e -- catalog`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/catalog apps/api/src/app.module.ts apps/api/test/catalog.e2e-spec.ts
git commit -m "feat(api): add the item catalog under stores-manager control"
```

---

## Task 9: Movements — opening balance, receipt, issue, and late pricing

Where the engine meets the database. Three Review Focus items live here.

**Files:**
- Create: `apps/api/src/movements/movements.service.ts`, `movements.controller.ts`, `movements.module.ts`, `movements.service.test.ts`
- Create: `apps/api/src/valuation/valuation.service.ts`, `valuation.module.ts`
- Create: `apps/api/test/movements.e2e-spec.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Consumes: `replay`, `compareMovements`; `ProjectAccessService.assertCanAccess`, `assertWritable`; `AuditService`; the movement schemas.
- Produces:

```ts
@Injectable()
export class ValuationService {
  /**
   * Replays the whole (projectId, itemId) ledger and writes the result:
   * every movement's unitCost and totalValue, plus the ItemBalance row.
   * Must be called inside the request transaction.
   */
  async recompute(projectId: string, itemId: string): Promise<ReplayResult>;
  /** Locks the balance row for update and returns the available quantity. */
  async lockBalance(projectId: string, itemId: string): Promise<Decimal>;
}
```

Replaying the whole ledger rather than "from the receipt's `occurredAt` forward" (HANDOVER §7.3's wording) is a deliberate simplification: the engine is pure and the ledger is indexed for exactly this read, so a partial replay buys a constant factor in exchange for a second code path that can disagree with the first. Revisit if §13's 2s item-card target is missed at 10k movements — measure before optimising, and record the measurement. Note it as **D-012**.

Routes: `POST /movements/opening-balance` (STORES_MANAGER), `POST /movements/receipt` and `POST /movements/issue` (STOREKEEPER, STORES_MANAGER), `PATCH /movements/:id/price` (ACCOUNTANT, STORES_MANAGER, MANAGEMENT — and STOREKEEPER only when the project's `storekeeperCanEnterPrices` is set).

- [ ] **Step 1: Write the failing e2e tests** — the over-issue race first

Review Focus 2. The critical one, and the only one that needs real concurrency.

```ts
it('rejects the second of two concurrent issues that together exceed the balance', async () => {
  await receipt({ qty: '100', unitPrice: '800' });
  const results = await Promise.allSettled([issue({ qty: '60' }), issue({ qty: '60' })]);
  const ok = results.filter((r) => r.status === 'fulfilled' && r.value.status === 201);
  const no = results.filter((r) => r.status === 'fulfilled' && r.value.status === 409);

  expect(ok).toHaveLength(1);
  expect(no).toHaveLength(1);
  expect((no[0] as PromiseFulfilledResult<Response>).value.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);

  const balance = await ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId, itemId } } });
  expect(balance.qty.toFixed(0)).toBe('40');
  expect(await ctx.owner.movement.count({ where: { projectId, itemId, type: 'ISSUE' } })).toBe(1);
});
```

The movement count is the assertion that matters. A service that returns 409 after inserting the row leaves the balance right and the ledger wrong, and the balance assertion alone passes.

- [ ] **Step 2: Write the rest**

```ts
it('values the cement example end-to-end through the HTTP API', async () => {
  // The same five numbers as Task 4, through real endpoints and a real database:
  // the engine being right does not prove the persistence of its output is.
  …
  expect(balance.qty.toFixed(0)).toBe('90');
  expect(balance.avgCost.toFixed(0)).toBe('820');
  expect(balance.value.toFixed(2)).toBe('73800.00');
});
it('rejects an issue larger than the balance with INSUFFICIENT_STOCK', async () => { … });  // 7.2
it('rejects an issue against an item with no balance row at all', async () => { … });
it('records a receipt with no price as pricePending', async () => { … });                  // 7.2
it('revalues the later issue when the price is set', async () => {                          // 7.3
  // receipt 100 pending, issue 60 at avg 0, then set price 800:
  // the ISSUE's totalValue must become 48,000 — the replay is the point.
});
it('rejects setting a price twice with PRICE_ALREADY_SET', async () => { … });
it('refuses a price entry by a STOREKEEPER when the project forbids it', async () => { … });  // 4
it('allows a price entry by a STOREKEEPER when storekeeperCanEnterPrices is set', async () => { … });  // 4
it('rejects a movement into another company project with NOT_FOUND', async () => { … });    // 13
it('rejects a movement into a project the STOREKEEPER does not belong to', async () => { … });  // 5.3
it('rejects a movement into an archived project with PROJECT_ARCHIVED', async () => { … });  // RF5
it('rejects a receipt for a deactivated item with ITEM_INACTIVE', async () => { … });        // RF5
it('allows an issue of a deactivated item that still has stock', async () => { … });         // RF5
it('rejects back-dating beyond backdateLimitDays for a STOREKEEPER', async () => { … });     // 7.2
it('allows a STORES_MANAGER to back-date beyond the limit', async () => { … });              // 7.2
it('stores qty at 3 decimal places and returns the stored value', async () => {              // RF1
  const res = await receipt({ qty: '1.5', unitPrice: '10.25' }).expect(201);
  expect(res.body.qty).toBe('1.5');
  const row = await ctx.owner.movement.findUniqueOrThrow({ where: { id: res.body.id } });
  expect(row.qty.toFixed(3)).toBe('1.500');
});
it('audits every movement with its type, project, item and quantity', async () => { … });    // 13
```

The revaluation test is the milestone's replay gate, and it has to assert the **issue's** value, not the balance: a balance recomputed from the latest average looks right even when the historical rows were never touched.

- [ ] **Step 3: Run them to verify they fail**

Run: `pnpm --filter @raseed/api test:e2e -- movements`
Expected: FAIL — 404 on every route.

- [ ] **Step 4: Implement `ValuationService`**

`lockBalance` takes `SELECT "qty" FROM "item_balances" WHERE … FOR UPDATE` — the lock, not a `findUnique`, is what closes Review Focus 2. A `(projectId, itemId)` with no row yet has nothing to lock, so take the company-row lock as the fallback for the first movement of an item, or two concurrent first issues both see "no balance" and both proceed.

`recompute` reads the ledger ordered by the Task 3 index, calls `replay`, then writes: `updateMany` per movement for `unitCost`/`totalValue`, and an upsert on `ItemBalance`. Those are the only columns Task 3 granted `UPDATE` on, so a mistake here fails loudly at the database rather than quietly rewriting history.

- [ ] **Step 5: Implement `MovementsService`**

Order inside the request transaction, and the order is the correctness argument:

1. `assertCanAccess(projectId)` then `assertWritable(projectId)` — scope, then archive state.
2. Load the item; reject `ITEM_INACTIVE` for an inbound type only.
3. `occurredAt` against `company.backdateLimitDays`; beyond it requires `STORES_MANAGER`.
4. For an outbound type: `lockBalance`, then compare — `INSUFFICIENT_STOCK` if short.
5. Round at the boundary (`roundQty`, `roundMoney`) so the stored and returned values match (Review Focus 1).
6. Insert the movement with its `direction` from `fixedDirectionOf(type)`. That
   function returns `null` for `ADJUSTMENT` and `VOID`; **throw** on null rather
   than asserting non-null with `!`. M1 ships none of those types, so the branch
   is unreachable today — which is exactly why a `!` would pass review here and
   then misfile every adjustment as `IN` when M2 adds it (pre-flight ruling F3).
7. `recompute(projectId, itemId)`.
8. `audit.record`.

`setPrice` rejects a movement that is not a `pricePending` `RECEIPT` (`PRICE_ALREADY_SET`), updates `unitPrice` and clears `pricePending`, then recomputes — which is the whole of §7.3's replay requirement, because the engine already handles it.

- [ ] **Step 6: Run the movement tests**

Run: `pnpm --filter @raseed/api test:e2e -- movements`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/movements apps/api/src/valuation apps/api/src/app.module.ts apps/api/test/movements.e2e-spec.ts docs/DECISIONS.md
git commit -m "feat(api): record receipts and issues with locked balances and replayed valuation"
```

---

## Task 10: Item card, stock balance, and the cross-tenant isolation matrix

HANDOVER §8.5 (screen 5) and §13's standing requirement that every endpoint be proven tenant-safe.

**Files:**
- Create: `apps/api/src/movements/item-card.service.ts`, `item-card.controller.ts`
- Create: `apps/api/test/item-card.e2e-spec.ts`
- Modify: `apps/api/test/tenant-isolation.e2e-spec.ts`

**Interfaces:**
- Produces: `GET /items/:itemId/card?projectId&from&to&cursor&limit` → `{ rows, balance, pricePendingCount, nextCursor }`, where each row carries the movement plus its `runningBalance`. `GET /stock/balance?projectId&itemId` → `{ qty, avgCost, value, provisional }`.

The running balance is computed server-side from the replay, not accumulated in the browser: HANDOVER §13 forbids client-side calculation, and a client that adds up a *paginated* ledger gets the wrong answer on page two regardless.

- [ ] **Step 1: Write the failing tests**

```ts
it('returns every movement with a running balance', async () => { … });         // 8.5
it('continues the running balance correctly across a page boundary', async () => {
  // 25 movements, limit 10: page 2 row 1 must continue from page 1 row 10,
  // which a client-side accumulation cannot do and a server-side one must.
});
it('filters by date range without breaking the running balance', async () => {
  // A window starting mid-ledger opens at the balance carried into it,
  // not at zero: the opening balance is what makes the window meaningful.
});
it('marks the balance provisional when a price is pending', async () => { … });  // 7.3
it('scopes to the home project for a STOREKEEPER', async () => { … });
it('consolidates across projects for a STORES_MANAGER when no projectId is given', async () => { … });  // 4
it('refuses the consolidated view to a STOREKEEPER', async () => { … });         // 4: never to STOREKEEPER
it('returns 404 for an item in another company', async () => { … });
```

- [ ] **Step 2: Run to verify they fail, then implement**

Run: `pnpm --filter @raseed/api test:e2e -- item-card`
Expected: FAIL — 404.

Implement by replaying the full ledger and slicing the requested window out of the result, so the running balance and the date-window opening balance both come from the same source of truth as `ItemBalance`.

Call `replay` **directly**, never `ValuationService.recompute` — `recompute`
writes, and this is a GET (pre-flight ruling F4). Beyond being wrong on its own
terms, after Task 3's `REVOKE UPDATE ON "movements"` the read path holds no
privilege on most of the columns `recompute` touches, so the wrong choice fails
at the database under load rather than in review. Add a read-only
`ValuationService.project(projectId, itemId)` that loads and replays without
writing, and have `recompute` call it. If that misses §13's 2s/10k target, measure it and record the number before changing the approach (D-012).

- [ ] **Step 3: Extend the isolation matrix**

`tenant-isolation.e2e-spec.ts` is M0's proof that company A cannot reach company B through any endpoint. Add every M1 route to it — read and write, with A's token against B's ids — and assert both the response and that B's rows are untouched. HANDOVER §13 says "through any endpoint", so this file has to grow with every milestone or the claim decays into a claim about M0's endpoints only.

Include the forged-tenant-key case: a request body naming B's `companyId` must be refused (`FORBIDDEN`) rather than rewritten, which is the behaviour M0's tenancy extension was deliberately built to have.

- [ ] **Step 4: Run the whole e2e suite and commit**

Run: `pnpm --filter @raseed/api test:e2e`
Expected: PASS, with the M0 baseline of 138 tests intact plus the new ones.

```bash
git add apps/api/src/movements apps/api/test
git commit -m "feat(api): add the item card ledger and extend the tenant isolation matrix"
```

---

## Task 11: Web — navigation and project screens

**Files:**
- Create: `apps/web/src/components/AppNav.tsx`, `apps/web/src/api/queries.ts`, `apps/web/src/routes/Projects.tsx`, and their `.test.tsx`
- Create: `apps/web/src/locales/en/settings.json`, `apps/web/src/locales/ar/settings.json`
- Modify: `apps/web/src/App.tsx`, `apps/web/src/components/AppHeader.tsx`, `apps/web/src/routes/Dashboard.tsx`

**Interfaces:**
- Consumes: `useAuth().authedFetch`; the project endpoints from Task 6.
- Produces: `apps/web/src/api/queries.ts` — one typed function per endpoint (`listProjects`, `createProject`, `listUsers`, `createUser`, `listItems`, `createItem`, `createReceipt`, `createIssue`, `getItemCard`, …), each a thin `authedFetch` wrapper returning a typed result. Tasks 12-14 add to this file and import from it.

- [ ] **Step 1: Write the failing tests**

```tsx
it('shows only the links the role may use', async () => {
  // STOREKEEPER sees movement entry and item card; not users, not catalog
  // writes, not the consolidated view (HANDOVER section 4).
});
it('disables "Add project" and explains why when the plan limit is reached', async () => { … });  // 5.1
it('shows the server PLAN_PROJECT_LIMIT message when creation is refused', async () => { … });
it('renders in Arabic with dir=rtl', async () => { … });                       // 12
it('uses Western digits for the project count in Arabic', async () => { … });  // 12
```

The disabled-button test and the refused-create test are both needed: HANDOVER §5 requires the UI to disable *and* the API to reject, and "the UI hiding a button is not security" (§4). Testing only the disabled state tests the half that does not protect anything.

- [ ] **Step 2: Run to verify they fail, then implement**

Run: `pnpm --filter @raseed/web test`
Expected: FAIL — module not found.

`AppNav` derives its links from `session.user.role` via `COMPANY_WIDE_ROLES`. Logical utilities only — `pnpm lint:rtl` fails the build otherwise. Every string from the catalogues; no inline text (§12).

- [ ] **Step 3: Wire the routes and run the suite**

Add `/settings/projects` to `App.tsx` behind `RequireAuth`. Replace the Dashboard's dead `trialDays` placeholder only if it is free to do so — the subscription banner is M6 and is not this task's business.

Run: `pnpm --filter @raseed/web test && pnpm lint:rtl && pnpm typecheck`
Expected: PASS, web baseline 81 plus the new tests.

- [ ] **Step 4: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): add role-aware navigation and the projects screen"
```

---

## Task 12: Web — users screen with the seat counter

HANDOVER §8.13: "users and roles (with seat counter '2 of 3 used')".

**Files:**
- Create: `apps/web/src/routes/Users.tsx`, `apps/web/src/routes/Users.test.tsx`, `apps/web/src/components/TemporaryPasswordDialog.tsx`
- Modify: `apps/web/src/api/queries.ts`, `apps/web/src/App.tsx`, `apps/web/src/locales/{en,ar}/settings.json`

- [ ] **Step 1: Write the failing tests**

```tsx
it('shows the seat counter as "2 of 3 used"', async () => { … });               // 8.13
it('shows the seat counter with Western digits in Arabic', async () => { … });  // 12
it('disables "Add user" when every seat is taken', async () => { … });          // 5.2
it('shows the temporary password once and does not re-request it', async () => { … });
it('warns that changing a user project signs that user out', async () => { … });  // M0-RULINGS ruling 40
it('shows the SEAT_LIMIT message when the server refuses', async () => { … });
it('shows a deactivated user as inactive and offers reactivation', async () => { … });  // 5.6
```

The project-change warning is the honest consequence of M0's revalidation of `homeProjectId`: reassigning a user forces their re-login, and a manager who is not told that will read it as a bug.

- [ ] **Step 2: Run to verify they fail, then implement**

The temporary password is shown in a dialog with a copy action and an explicit "this will not be shown again". It must not be written to `localStorage` or to a URL.

- [ ] **Step 3: Run the suite and commit**

Run: `pnpm --filter @raseed/web test && pnpm lint:rtl`

```bash
git add apps/web/src
git commit -m "feat(web): add the users screen with the seat counter"
```

---

## Task 13: Web — catalog screens

HANDOVER §8.12, STORES_MANAGER only.

**Files:**
- Create: `apps/web/src/routes/Catalog.tsx`, `apps/web/src/routes/ItemForm.tsx`, their tests, `apps/web/src/locales/{en,ar}/catalog.json`
- Modify: `apps/web/src/api/queries.ts`, `apps/web/src/App.tsx`

- [ ] **Step 1: Write the failing tests**

```tsx
it('shows nameAr in Arabic and falls back to nameEn when it is missing', async () => { … });  // 12
it('shows nameEn in English and falls back to nameAr when it is missing', async () => { … });
it('keeps the item code in Latin digits and letters in both languages', async () => { … });  // 12
it('searches by code, English name and Arabic name', async () => { … });        // 8.4
it('disables the code field once the item has movements', async () => { … });    // 7.1
it('shows ITEM_CODE_TAKEN against the code field', async () => { … });
it('requires at least one of the two names before submitting', async () => { … });  // 7.1
it('hides catalog editing from a STOREKEEPER', async () => { … });               // 4
```

The name-fallback pair is the test for a rule §12 states and nothing else enforces: an item created with only an English name must still be legible in the Arabic UI, and the fallback direction has to be right in both.

- [ ] **Step 2: Run to verify they fail, then implement**

Item codes stay Latin inside Arabic text — wrap them in `<bdi>` as `AppHeader` already does for company names, or an Arabic name beside a Latin code renders in the wrong visual order even though the DOM is correct.

- [ ] **Step 3: Run the suite and commit**

```bash
git add apps/web/src
git commit -m "feat(web): add the item catalog screens"
```

---

## Task 14: Web — movement entry and item card

HANDOVER §8.4 — "mobile-first: one screen with a type selector… Prevents over-issue" — and §8.5.

**Files:**
- Create: `apps/web/src/routes/MovementEntry.tsx`, `apps/web/src/routes/ItemCard.tsx`, `apps/web/src/components/ItemPicker.tsx`, their tests, `apps/web/src/locales/{en,ar}/movements.json`
- Modify: `apps/web/src/api/queries.ts`, `apps/web/src/App.tsx`

- [ ] **Step 1: Write the failing tests**

```tsx
it('offers receipt and issue, and opening balance only to a STORES_MANAGER', async () => { … });
it('shows the available quantity for the picked item and project', async () => { … });  // 8.4
it('warns before submitting an issue larger than the cached balance', async () => { … });  // 11
it('still shows INSUFFICIENT_STOCK when the server refuses', async () => {
  // The client check is an early warning; the server is authoritative (7.2).
  // Both paths must surface, or a stale cache looks like a successful issue.
});
it('hides the unit price field for a STOREKEEPER when the project forbids it', async () => { … });  // 4
it('defaults occurredAt to today and rejects a future date', async () => { … });  // 7.2
it('finds an item by Arabic name on a narrow viewport', async () => { … });        // 8.4, mobile-first
it('renders the running balance column with Western digits in Arabic', async () => { … });  // 12
it('shows a provisional-value notice when a price is pending', async () => { … });  // 7.3
```

- [ ] **Step 2: Run to verify they fail, then implement**

The client-side balance check is an early warning only (§11: "Client checks against cached balance before queuing to catch obvious errors early"). It must never suppress the server's answer, and both must reach the user — otherwise a stale cache turns a refused issue into an apparently successful one, which is the exact failure M5's sync issues exist to surface.

Mobile-first: numeric inputs get `inputMode="decimal"`, targets are at least 44px, and the layout works at 360px. Logical utilities only.

The item card's balance row carries `data-testid="balance-qty"` and
`data-testid="balance-value"` (pre-flight ruling F5). Task 15 asserts the
milestone's acceptance numbers through those hooks, and its assertions are not
to be rewritten to match whatever markup appears — the hooks are the cheaper
half of the contract.

- [ ] **Step 3: Run the full web suite and commit**

Run: `pnpm --filter @raseed/web test && pnpm lint:rtl && pnpm typecheck`

```bash
git add apps/web/src
git commit -m "feat(web): add mobile-first movement entry and the item card"
```

---

## Task 15: Playwright — the M1 flow end to end in Arabic

Task 1 proved the auth seam. This proves the milestone's own flow across the same seam, in the language the pilot customer will actually use.

**Files:**
- Create: `e2e/m1-flow.spec.ts`
- Modify: `.github/workflows/ci.yml` if the new spec needs a longer timeout

- [ ] **Step 1: Write the test**

```ts
test('a company can go from signup to a valued item card in Arabic', async ({ page }) => {
  // signup (Arabic by default) → create project SYMPHONY → add a storekeeper
  // → add category and item CEMENT-01 → receipt 100 @ 800 → receipt 50 @ 860
  // → issue 60 → open the item card.
  await expect(page.getByTestId('balance-qty')).toHaveText('90');
  await expect(page.getByTestId('balance-value')).toHaveText('73,800.00');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});
```

The same five numbers as Task 4 and Task 9, now through a browser. Three independent proofs of one rule is not redundancy here: the engine, its persistence, and its presentation are three different things that can each be wrong alone — and the Western-digit assertion in an RTL document is only meaningful at this layer.

- [ ] **Step 2: Run it**

Run: `pnpm test:e2e:browser`
Expected: PASS. If the numbers render as `٩٠` or `٧٣٨٠٠٫٠٠`, the formatting layer is bypassed somewhere — fix it in `format.ts`'s callers, not by changing the assertion.

- [ ] **Step 3: Run everything**

Run: `pnpm lint && pnpm typecheck && pnpm test && pnpm --filter @raseed/api test:e2e && pnpm test:e2e:browser && pnpm build`
Expected: all green. Report the final counts against the M0 baseline (shared 23, api unit 73, web 81, api e2e 138, RTL gate 15).

- [ ] **Step 4: Update the milestone record**

Append to `docs/DECISIONS.md` whatever is not already there — Task 2 landed D-010 (persisted movement direction) and the revised Q2/Q6 rows, so check before adding. Still owed: D-011 (one-time temporary passwords, no mail transport), D-012 (full-ledger replay rather than partial, with the measurement if one was taken), **D-013** (an inbound movement with no `sourceUnitCost` and no `unitPrice` enters at the current running average, never at zero — stated for `RETURN_FROM_SITE` by HANDOVER §7.3 and Q6, generalised here to `TRANSFER_IN`, so a missing source cost degrades the valuation instead of destroying it; the final wording is in `task-3`/`task-4`'s reports and covers both stored money pairs and the zero-balance case), and **D-014** (every tenant-scoped foreign key is composite on `(companyId, id)`, because foreign keys are not subject to RLS and a single-column reference lets one tenant's row point at another's. One consequence must be documented rather than discovered: an optional composite reference cannot use `ON DELETE SET NULL`, since nulling the pair would null the `NOT NULL` `companyId` — so `User.homeProjectId` no longer nulls when its project is deleted, and `DELETE FROM projects` now raises a foreign-key violation unless the caller clears `homeProjectId` first, in the same transaction. A whole-company cascade still succeeds. Whoever writes the project-delete endpoint must meet this as a stated rule, not as a runtime error). Tick HANDOVER §17's checklist items this milestone closes: per-item movement ledger with running balance, item catalog controlled by one role, error-reducing entry screen, weighted average valuation, four roles with clear permissions, project without accountant lets the storekeeper enter prices, plans and seat limits, single-device sessions.

- [ ] **Step 5: Commit**

```bash
git add e2e docs/DECISIONS.md
git commit -m "test: prove the M1 valuation flow in a browser in Arabic"
```

---

## Deferred to M2 and beyond

Named here so nothing in this plan looks like an oversight:

- **Returns, adjustments, voids, transfers, 24h lock and edit requests** — M2. The engine already values all nine movement types and the `voided`/`voidsMovementId`/`transferLineId` columns exist, so M2 adds endpoints and workflow, not valuation.
  - **Explicitly including the movement-entry type selector.** §8.4 names it "Receipt / Issue / Return / Transfer", and M1 ships only Receipt, Issue and (for STORES_MANAGER) Opening balance — because Return and Transfer need endpoints that are M2's by §16. Review flagged that this was absent from the deferred list, which it was; recorded here so the screen is understood as incomplete by design rather than by omission. The card already renders `voided` rows struck through per §7.4, so M2's void flow has its display waiting for it.
- **Plan lines, assets, alerts, dashboard tiles, reports, PDF and Excel** — M3. The dashboard tiles stay dashes.
- **Project lists (blocks, floors, elements) as pickers** — M3, with plan lines. M1 takes them as free text, which is what the pilot's spreadsheets contain anyway.
- **Per-project `minQty` override** (§7.1) — M3, where the min-quantity alert that reads it lives. `Item.minQty` is the company-wide default from M1.
- **Seven §7.1 item fields have no UI in M1**, decided during Task 13 rather than omitted: `tracksExpiry`, `dimensions`, `pcsPerBox`, `m2PerBox`, `imageUrl`, `notes` and `customFields`. All seven exist on the model and the API accepts them; only the *form* omits them. The reasoning: M1's exit criteria are the cement valuation test and limits under concurrency, and none of these touch either; the pilot customer's reference data for all 647 items — dimensions, pieces per box, square metres per box, the Image/Notes column — arrives through **M4's import** rather than hand entry, so seven inputs would serve nobody before then; and `customFields` has no UI by design, because §9's `FieldDefinition` is itself deferred. **`tracksExpiry` is the one with a real consumer** — §7.8's expiry alerts — so **M3 adds that field alongside the alert that reads it**. Adding all seven in M1 would also have forced a split of `ItemForm.tsx`, which review judged adequate at its current size and not before.
- **§8.12's "units" list** — a *unit* is a free-text string on `Item` in M1, and a managed unit list would need a table the schema does not have. Later milestone, not a missing screen.
- **A `(companyId, itemId)` index on `movements`** — deferred, with a stated trigger. The composite index leads with `companyId, projectId`, so the `hasMovements` probe and the movement `count` in the code-immutability path both scan one company's index entries when no movement matches. At the pilot's ~2,092 movements, and even at 100k per company, that is an index-condition scan of milliseconds rather than a table scan, and `detail()` is a rare user-initiated read. The `count` is the costlier of the two because it runs **while holding a row lock**. **Revisit when M4's historical import raises per-company movements by an order of magnitude**; if added, one index should serve both callers.
- **`FieldDefinition`** (§9) — M3 or M4. M1 stores and returns `customFields` JSONB on `Item` and `Movement`, and Task 8 tests that it affects nothing else, but company-defined field *definitions* have no screen until there is a form builder to put them in.
- **Onboarding wizard** (§8.2) — the screens it strings together (company profile, first project, invite users) all exist after M1; the wizard that sequences them is a later polish pass, not a capability.
- **Plan upgrade and downgrade** (§5) — M6. M1 enforces the limits of whatever plan a company is on and returns `PLAN_PROJECT_LIMIT` with an upgrade hint; acting on that hint needs billing.
- **Import centre** — M4. The `customFields` JSONB and `clientCommandId` columns exist from M1 so neither needs a migration later.
- **Offline outbox and sync** — M5.
- **READ_ONLY subscription enforcement on mutating and export endpoints** — M6. M1's endpoints will need the global guard applied to them then; the `SUBSCRIPTION_READ_ONLY` code already exists.
- **Rate-limited login** (D-008) — still open, and still needs a 429 mapping plus a new shared code and both catalogue halves when it lands.
- **Signup/login unaudited** (D-009) — unchanged in M1. Closing it needs `raseed_auth` privileges on `audit_logs`, and granting the pre-authentication role write access to the audit trail is a worse trade than the gap. Logout is audited as of Task 7 because it runs authenticated.
- **Partitioned tenant tables evading the boot guard** (`docs/M0-RULINGS.md` ruling 72) — the guard's `relkind IN ('r','p')` covers the partitioned parent; a partition's own RLS state is not checked. No partitioned tables exist in M1.
- **Email invites** — see D-011.
