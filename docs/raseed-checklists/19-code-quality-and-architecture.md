# 19 Code Quality and Architecture

*M18 (2026-12-17, branch `m18-checklists-19-22`, record in `docs/M18-CLOSEOUT.md`). Each done item carries an "M18
evidence" pointer: a `file:symbol`, a test, a CI run id or a D-number. Items marked "(audit-19)" were found already
done when the code was read for the M18 audit (`.superpowers/sdd/2026-12-17-m18-checklists-19-22/audit-19.md`, which
read master `57086f7`, before the history rewrite) and were checked again against the branch for this tick. Lines a
decision meets differently keep their wording and are ticked "Amended" with the D-entry. "Not built by decision"
lines stay open with their D-entry. What is left is marked "Deferred" with where, or **[owner]**. The suites run in
CI, not on a workstation.*

## Monorepo
- [x] pnpm workspaces: `apps/api`, `apps/web`, `packages/shared` as specified
  - M18 evidence (audit-19): `pnpm-workspace.yaml` (`apps/*`, `packages/*`) holds exactly `apps/api`, `apps/web` and `packages/shared`.
- [x] pnpm recursive scripts for build, test, lint across packages (Turborepo optional for caching)
  - M18 evidence (audit-19): root `package.json` `build` (`pnpm -r build`), `test` (`pnpm -r --workspace-concurrency=1 test` plus the script and error-code tests), `lint` (`pnpm -r lint` plus `lint:rtl`, `lint:tokens`, `lint:migrations`, `lint:root`), `typecheck` (`pnpm -r typecheck` plus `typecheck:root`). No Turborepo: CI time is set by the e2e suites, not by build caching.
- [x] Node and pnpm versions pinned (`.nvmrc`, `packageManager`)
  - M18 evidence (audit-19): `.nvmrc` `24.17.0`; root `package.json` `packageManager: pnpm@9.12.0` and `engines.node`.
- [x] Shared package has no runtime dependency on API or web code
  - M18 evidence (audit-19): `packages/shared/package.json` `dependencies` are `decimal.js` and `zod` only; no `@raseed/api`, `@raseed/web` or `../apps` import in `packages/shared/src`.

## TypeScript
- [ ] `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` where practical
  - M18 status (audit-19 row 5): `tsconfig.base.json` sets `strict` and `noUncheckedIndexedAccess`; `exactOptionalPropertyTypes` is off everywhere. Turning it on gave shared 2 errors, api 171 and web 138 (measured in the audit). **Deferred (M18 close-out):** shared-only was offered as a small step and not built in M18.
  - *2026-12-18 close-out: N/A today (D-190): `strict` and `noUncheckedIndexedAccess` are on; `exactOptionalPropertyTypes` is not practical (309 errors for no behaviour change).*
- [x] No `any`; `unknown` with narrowing
  - M18 evidence (audit-19): `@typescript-eslint/no-explicit-any: 'error'` in `eslint-shared.cjs` `baseConfig` (every package, D-164), and lint is clean. The one `any` in source is `apps/web/src/lazyRoute.ts` `ComponentType<any>`, with a reasoned `eslint-disable-next-line`.
- [ ] Shared Zod schemas are the single source of types for DTOs
  - M18 status (audit-19 row 7): every request body goes through a shared schema (`ZodValidationPipe`); response shapes are partly shared (`packages/shared/src/schemas/responses.ts`), but `apps/web/src/api/queries.ts` still declares about 32 local response interfaces. **Deferred (M18 close-out):** move them one domain at a time.
  - *2026-12-18 close-out: Amended (D-190): every request body is a shared schema; response types move to `packages/shared` when their screen changes, not in one sweep (33 local interfaces in `apps/web/src/api/queries.ts` today).*
- [x] Enums (roles, movement types, error codes, statuses) defined once in shared
  - M18 evidence (audit-19): `packages/shared/src/enums.ts` and `errors.ts` `ERROR_CODES`; the Prisma enums are a forced second copy, pinned by `apps/api/src/prisma/enums-mirror.test.ts`.

## API architecture (NestJS)
- [x] Module per domain: auth, tenancy, catalog, projects, users, movements, valuation, transfers, plans-vs-actual, assets, alerts, reports, imports, exports, subscriptions, payments, audit, platform-admin, sync
  - M18 evidence (audit-19): one `*.module.ts` per domain under `apps/api/src/`. The names differ, not the split: subscriptions and payments are `billing/`, plans-vs-actual is `plans/`, exports live in `reports/`, and tenancy is `tenancy/` plus `TenantTransactionInterceptor`, not a module.
- [x] Controllers thin; business rules in services; valuation as pure functions
  - M18 evidence (audit-19, D-169): the largest controller is `auth.controller.ts` at about 245 lines; `src/valuation/replay.ts` is pure (no database in its signature), with `replay.property.test.ts`. M18 moved the last data calls out of four controllers (next line).
- [x] No Prisma calls from controllers
  - M18 evidence (D-169): the queries in `MeController`, `ItemCardController`, `PublicController` and `BillingController` moved to `MeService`, `ItemCardService.printable`, `PlanPricesService.publicPlans` and `BillingService.printableInvoice`. `apps/api/eslint.config.mjs` refuses `**/prisma/prisma.service` (and `.*`) in `src/**/*.controller.ts`, except `src/health/**` and `src/jobs/**`; `apps/api/test/lint-guards.test.ts` "refuses the import in a controller, value or type-only", "refuses it with an explicit .js extension", "allows it in health.controller.ts and jobs.controller.ts, and in a service". What the rule cannot see is listed in D-169.
- [x] Transactions handled through one helper that also sets tenant context
  - M18 evidence (audit-19): `PrismaService.runInTenant` (`apps/api/src/prisma/prisma.service.ts`) and the request-scoped `TenantTransactionInterceptor`; the only other `$transaction` is signup on `unsafeCrossTenantAuth` (D-003), and the scoped client hides `$transaction` (`tenancy/tenant.extension.ts`).
- [ ] Domain events (movement posted, transfer received, price set) used to trigger alerts and replays rather than scattered calls
  - N/A today (owner, 2026-12-18): not built by decision (D-175): alerts derive on read (D-027) and replays run inside the posting transaction (D-012, D-016).
  - Not built by decision (D-175): alerts are derived on read (D-027), and a replay runs inside the posting transaction under the ledger lock because the negative-stock check needs it before the commit (D-012, D-016). There is no event emitter in `apps/api/src`.
- [x] Config validated at boot
  - M18 evidence (audit-19): `apps/api/src/config/env.ts` `parseEnv` (zod plus the production guards), run first by `main.ts` and `instrument.ts`.

## Web architecture (React + Vite)
- [ ] Feature folders mirror API domains
  - M18 status (audit-19 row 15): `apps/web/src` is split by layer (`routes/`, `components/`, `api/`, `offline/`, `platform/`, …), not by feature. **Deferred (M18 close-out):** about 200 file moves for no behaviour change.
  - *2026-12-18 close-out: N/A today (D-190): about 200 file moves for no behaviour change.*
- [x] Server state through one API layer (`apps/web/src/api`); local UI state in components
  - M18 evidence (audit-19): `apps/web/src/api/client.ts` and `queries.ts`; the one raw `fetch(` outside `api/` is the injectable connectivity probe (`offline/connectivity.ts`).
- [x] Offline data layer (Dexie + outbox) isolated behind one module
  - M18 status (audit-19 row 17): `apps/web/src/offline/` holds it, but three files reach past it: `components/shell/HomeProject.tsx` imports `dexie`, `auth/deviceId.ts` imports `offline/db`, and `routes/SyncIssues.tsx` imports its types. **Deferred (M18 close-out):** expose them from `offline/` and add a `no-restricted-imports` guard.
  - M19 evidence (D-182): `offline/device.ts` (`readStoredDeviceId`, `storeDeviceId`) and `offline/reference.ts` `watchReference` now serve `auth/deviceId.ts` and `HomeProject.tsx`; `SyncIssues.tsx` keeps a type-only import, which is allowed. An `@typescript-eslint/no-restricted-imports` block in `apps/web/eslint.config.mjs` refuses `dexie` and a value import of `offline/db` outside `src/offline` (tests and `src/test/**` exempt); `lint-guards.test.ts` "the offline store is reached only through src/offline (M19)" pins it from both sides.
- [ ] Permission checks in the UI use the same permission matrix as the API (shared)
  - M18 status (audit-19 row 18): only the `Role` enum is shared; each side lists its own roles. The shared matrix was the plan's optional Task 15, dropped first for size (M18 close-out). `test/role-matrix.e2e-spec.ts` covers the API side only.
  - *2026-12-18 close-out: Amended (D-190): the API is the authority (57 `@Roles` sites, `test/role-matrix.e2e-spec.ts`); the web's role checks only hide what the API would refuse.*
- [x] No business calculations in the client beyond pre-validation (spec: formulas protected)
  - M18 evidence (audit-19): the web's decimal arithmetic is pre-validation only (`components/movementBody.ts`, `offline/outbox.ts`, `routes/TransferDetail.tsx`, `routes/EditRequests.tsx`); the dashboard setup card (M18, D-173) shows counts the API computes.

## Linting and formatting
- [ ] ESLint with TypeScript, React, React Hooks, jsx-a11y, import rules
  - M18 evidence (D-164): `@typescript-eslint` (with type-aware promise rules), `eslint-plugin-react`, `react-hooks` and, new in M18, `eslint-plugin-jsx-a11y` `recommended` on `apps/web/src/**/*.tsx` (`apps/web/eslint.config.mjs`). Left open for the "import rules": there is no import plugin. The boundaries that matter are TypeScript's resolution plus `no-restricted-imports` (the controller guard, D-169); no D-entry rules out a plugin.
  - *2026-12-18 close-out: Amended (D-190): TypeScript resolution plus `no-restricted-imports` (D-169, D-182) are the import rules; no import plugin.*
- [x] ESLint 8 is end-of-life: plan the move to ESLint 9 flat config
  - M18 evidence (D-164, owner answer O5): ESLint 9.39.5 with flat config, one `eslint.config.mjs` per package plus the root's, and `eslint-shared.cjs` for what they share; the `.eslintrc.cjs` files and `eslint-browser-floor.cjs` are gone. Characterization first: `apps/api/test/lint-guards.test.ts` pins every guard from both sides, green on ESLint 8 and unchanged on 9. ESLint 10 waits for `eslint-plugin-react` and `jsx-a11y` to declare it. CI run 50040737697.
- [x] Rule or check banning hardcoded UI strings and physical direction utilities
  - M18 evidence (audit-19): `react/jsx-no-literals` on `apps/web/src/**/*.tsx` (`apps/web/eslint.config.mjs`; `lint-guards.test.ts` "refuses a word as JSX text in apps/web/src") and `scripts/check-logical-css.mjs` (`pnpm lint:rtl`). Props are not checked by the rule.
- [ ] Prettier with Tailwind plugin
  - N/A today (owner, 2026-12-18): no Prettier by decision (O8, D-175).
  - Not built by decision (owner answer O8, D-175): no Prettier. `.editorconfig`, typed lint and review keep style; CI is the gate.
- [x] Pre-commit hooks (lint-staged); CI fails on warnings
  - **Amended (owner answer O8, D-175): no hooks; CI is the one gate.** CI fails on warnings: every ESLint call is `--max-warnings 0` (`apps/*/package.json`, `packages/shared/package.json`, root `lint:root`), and ESLint 9 reports unused disable directives, which then fail too (D-164).

## Database and migrations
- [x] Prisma migrations committed; no `db push` outside local prototyping
  - M18 evidence (audit-19): `apps/api/prisma/migrations/` (M18 adds one, `20261218100000_m18_metrics_rollup`); no `db push` in any script or workflow. `README.md` says to apply migrations with `db:deploy`, never `db:migrate`.
- [x] Every migration reviewed for locking and backward compatibility (checklist 20)
  - M18 evidence (D-141, D-165): `pnpm lint:migrations` (`scripts/check-migration-headers.mjs`) requires the `-- Rollback:` header; the expand-then-contract rule is in `docs/AGENT-HANDOVER.md` §4 and the PR template. New in M18: CI's `upgrade` job applies every migration since `release` to a release-built database with data and compares it with a fresh one, on every migration change (`scripts/ci/upgrade-from-release.sh`; first run CI 50044851746, with M18's own migration CI 50071035607). Lock timing on production-size data: checklist 20.
- [x] RLS policies, triggers, and role grants managed in migrations (raw SQL migrations as needed)
  - M18 evidence (audit-19): policies, triggers and grants are in `prisma/migrations/*/migration.sql`; M18's two tables follow the §4 tenant-table recipe (D-170). Login roles and passwords are outside migrations by necessity (`docker/init-db.sql`, `scripts/ci/create-roles.sh`).

## Documentation
- [x] `README.md`: setup, scripts, environments, architecture overview
  - M18 evidence (M18 Task 12): `README.md` has prerequisites, first run (`db:deploy`, never `db:migrate`), the commands, environments, an architecture overview and the four database roles.
- [x] `CLAUDE.md`: points to handover, decisions, and these checklists
  - M18 evidence (M18 Task 12): `CLAUDE.md`, pointers only: `docs/AGENT-HANDOVER.md` §4, `HANDOVER.md`, `docs/DECISIONS.md`, the close-outs, `docs/raseed-checklists/`, the CI-only test rule.
- [x] `docs/DECISIONS.md` ADRs kept current (spec requirement)
  - M18 evidence: D-163 to D-176, newest first.
- [x] `docs/reports.md` calculation definitions
  - M18 evidence (audit-19): `docs/reports.md`, read by `apps/api/src/reports/reports-doc.test.ts`.
- [x] `docs/runbooks/` operational procedures
  - M18 evidence (audit-19): 21 runbooks; M18 adds `release-rehearsal.md` and extends `release-qa.md`.
- [ ] `docs/glossary-ar-en.md` domain terms
  - **[owner], pending the native read (D-175): a draft.** `docs/glossary-ar-en.md` (M18 Task 12) was built from the shipped locale files and lists the Arabic terms used two ways today. The business partner's read is **[owner]** (D-029).

## Verify before done
- [x] `tsc --noEmit` clean across workspaces
  - M18 evidence: `pnpm typecheck` (all packages plus root) passed locally at the close-out commit and in CI's `check` job (run 50110954041 at `f2393b2`).
- [x] Lint clean with zero warnings
  - M18 evidence: `pnpm lint` (every ESLint call at `--max-warnings 0`, plus `lint:rtl`, `lint:tokens`, `lint:migrations`, `lint:root`) passed locally at the close-out commit and in CI run 50110954041.
- [x] knip output: no unused files, exports, or dependencies
  - M25: `pnpm lint:unused` (knip 6.57.0, `knip.jsonc`) is part of `pnpm lint`, so CI's `check` job runs it. First run: no unused files, one unused dependency kept on purpose (`web-vitals`, loaded by string from `scripts/perf/inp-trace.mjs`), 1 unused export and 4 unused exported types removed. Exports that only their own file uses (about 110) are not reported (`ignoreExportsUsedInFile`); an export used nowhere fails the lint. Each ignore and entry pattern has its reason in `knip.jsonc`.
- [x] Fresh clone to running app following README only
  - M25: the `fresh-clone` job of `.github/workflows/ci.yml` runs the commands of the README block between `<!-- setup:start -->` and `<!-- setup:end -->` (`scripts/ci/readme-setup.mjs`) on a clean checkout, builds, boots the API on the `.env.example` values and waits for `/health/ready`. It is in `gate` (`CODE_JOBS`). First green run: CI run 50518517325 on 2026-12-20, about 70 seconds (that run failed elsewhere, on two zod 4 regressions fixed since; D-196).
