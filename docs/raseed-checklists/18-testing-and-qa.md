# 18 Testing and QA

*M16 (2026-12-15, branch `m16-checklists-15-18`, record in `docs/M16-CLOSEOUT.md`). Each done item carries an "M16
evidence" pointer: a `file:symbol`, a test name, a commit or a D-number. Paths are under `apps/api/` unless they start
with another top folder. Items marked "(audit-18)" were found already done when the code was read for the M16 audit
(`.superpowers/sdd/2026-12-15-m16-checklists-15-18/audit-18.md`). Lines that a decision meets differently keep their
wording and are ticked "Amended", with the D-entry under them. What is left is marked **[owner]**, or "Deferred" with
where. The suites run in CI, not on a workstation.*

## Strategy
- [x] Test pyramid: many unit tests for domain logic, solid API e2e tests against a real Postgres, a focused set of browser E2E tests
  - M16 evidence (audit-18):
    - unit: `src/**/*.test.ts` (Jest), `packages/shared` and `apps/web` (Vitest);
    - API e2e: `test/*.e2e-spec.ts` against Postgres;
    - browser: `e2e/*.spec.ts` (Playwright).

    CI runs each as its own job in `.github/workflows/ci.yml`. Counts at M15: `docs/M15-CLOSEOUT.md`.
- [x] Valuation engine and limit enforcement written test-first (spec requirement)
  - M16 evidence (audit-18): the M1 plan writes each failing test first, `docs/superpowers/plans/2026-11-08-m1-catalog-movements-valuation.md` (for example "Expected: FAIL — `Cannot find module './replay'`"). Test and code landed together in `6bf2f68` (engine) and `43490e9` (limits), so git alone does not show the RED step.
- [x] Each bug fix adds a test that fails without the fix
  - M16 evidence (D-142): `.github/pull_request_template.md` asks a bug fix for the test that fails without it and how it was seen failing; `docs/AGENT-HANDOVER.md` §4 states the rule. The practice is in the close-outs' mutation checks (for example checklist 09: "With `lockCompany` removed from `assertCanAddSeat` it fails with ten 201s").

## Unit (Jest for API, Vitest for web and shared)
- [x] Valuation replay, including the cement example
  - M16 evidence (audit-18): `src/valuation/replay.test.ts` "values the cement example from HANDOVER 7.3"; `packages/shared/src/money.test.ts` "reproduces the cement example from HANDOVER section 7.3".
- [x] Money/qty helpers and rounding
  - M16 evidence (audit-18): `packages/shared/src/money.test.ts`, `format.test.ts`, `schemas/decimal.test.ts`, `imports/parse-decimal.test.ts`; `src/billing/pricing.test.ts` "rounds up to the next shilling", "stays exact past 2^53 (50 annual seats over a year)".
- [x] Date parsing for imports (every format in the spec plus invalid samples)
  - M16 evidence (audit-18; checklist 14, D-040): `packages/shared/src/imports/parse-date.test.ts` (every `HANDOVER.md` format, Arabic-Indic digits, both Excel serial systems, ambiguous and invalid samples).
- [x] Subscription state machine with simulated clock
  - M16 evidence (audit-18): `packages/shared/src/subscription.test.ts` (`resolveSubscription` 1 ms either side of each edge); `src/billing/subscription.service.test.ts` (an injected `Clock`); e2e `ctx.clock.advance` (`test/payments.e2e-spec.ts`).
- [x] Permission matrix helpers
  - M16 evidence (audit-18): `src/auth/guards/roles.guard.test.ts`; `test/fixtures/role-matrix.ts` with `test/role-matrix.e2e-spec.ts` "every tenant route has a matrix entry"; `src/billing/subscription-access.decorators.test.ts`.
- [x] Proration calculations
  - M16 evidence (audit-18): `src/billing/pricing.test.ts` `describe('prorate')` (upgrade, extra seats, extra projects, a day-0 upgrade in a 31-day month).

## Property-based (fast-check)
- [x] Random movement sequences: no negative stock, replay equals incremental, voids restore prior state
  - M16 evidence (audit-18; checklist 11): `src/valuation/replay.property.test.ts` (seed 20261214, 10,000 runs each); `test/valuation-property.e2e-spec.ts` (stored equals a fresh replay).
- [x] Random import rows: parser never throws, always classifies valid or invalid
  - M16 evidence (audit-18 B1): `src/imports/pipeline/row-schema.property.test.ts`, seed 20261215, 10,000 runs per property (`cf6f36c`):
    - "%s: readRow never throws and puts every column in exactly one of values or failed …" over all five templates;
    - "ITEMS: the full row rules never throw, and every row is valid (planned) or invalid (an ERROR), never both or neither";
    - the same for MOVEMENTS.

    At least 100 valid and 100 invalid rows are required, so neither half holds vacuously.

## API e2e (Jest + real test DB)
- [x] Every endpoint: happy path, validation failure, unauthorized, wrong role, wrong tenant, wrong project
  - M16 evidence (audit-18 B2): `test/role-matrix.e2e-spec.ts`:
    - "every tenant and platform route answers 401 UNAUTHENTICATED with no token, and nothing past the guards runs" (`cf6f36c`);
    - "every role gets exactly the matrix answer" (wrong role; allowed roles are admitted).

    Also `test/tenancy-generated.e2e-spec.ts` (wrong tenant and project, from the route inventory).
  - Amended (D-145): validation is proven statically, every route argument having a zod pipe (`test/validation-coverage.e2e-spec.ts`), not by a 422 request per route.
- [x] Tenancy and role matrix tests generated from the route list (checklist 09)
  - M16 evidence (audit-18; checklist 09, `00-AUDIT.md` gap 13): `test/tenancy-generated.e2e-spec.ts` and `test/role-matrix.e2e-spec.ts`, both from `test/helpers/route-inventory.ts`.
- [x] Concurrency tests (seat limits, last-unit issue, double transfer receive)
  - M16 evidence:
    - `test/users.e2e-spec.ts` "10 parallel adds at seat 2 of 3 give exactly 1 success";
    - `test/movements.e2e-spec.ts` "rejects the second of two concurrent issues that together exceed the balance";
    - `test/transfers.e2e-spec.ts` "two receives racing (audit-18 B3)": "two receives of one transfer with different clientCommandIds: exactly one 201, the other TRANSFER_NOT_IN_TRANSIT; one receipt only" (`cf6f36c`).
- [x] Sync endpoint: ordering, idempotency, partial failures, session replaced, read-only
  - M16 evidence (audit-18): `test/sync.e2e-spec.ts` (ordering, two parallel requests with one APPLIED and one DUPLICATE, a failure mid-batch, a replaced session's 401, a read-only company per command).
- [x] Transfers full flow including partial receipt and cancellation
  - M16 evidence (audit-18): `test/transfers.e2e-spec.ts` "full flow: dispatch 2 lines from A to B; …; PARTIALLY_RECEIVED …", the cancel tests; browser `e2e/m2-flow.spec.ts`.
- [x] Edit request flow (24h lock, approval executes void + new movement)
  - M16 evidence (audit-18): `test/edit-requests.e2e-spec.ts` (the full approval flow, two concurrent approvals); `test/corrections.e2e-spec.ts` (`EDIT_WINDOW_CLOSED` after 24 h).
- [x] Webhook signature, idempotency, and out-of-order events
  - M16 evidence (audit-18): `test/payments.e2e-spec.ts` covers:
    - the signature over the exact bytes, and a bad, missing or malformed signature;
    - the same signed body twice;
    - a replay after a lost outcome;
    - two attempts both paid;
    - a VERIFY failure, then the webhook.

    Also `test/payments-paystack.e2e-spec.ts` and the stale-invoice cases in `test/billing.e2e-spec.ts`.
- [x] Each test runs in an isolated transaction or schema; tests parallelizable
  - Amended (ruling M16-p, D-142): isolated by reset, serial by design. Each e2e test starts from `resetDb` on one database (`test/helpers/app.ts`), with `maxWorkers: 1` (`jest-e2e.config.js`). Playwright uses one worker (`playwright.config.ts`). A database per worker waits until CI time needs it.

## Browser E2E (Playwright)
- [x] Signup to first movement in Arabic and English
  - M16 evidence (audit-18 B4): `e2e/m1-flow.spec.ts` "a company can go from signup to a valued item card in …" runs once per language (`for (const lang of ['en', 'ar'] as const)`, `aca1fe3`).
- [x] Storekeeper: receipt, issue, return, transfer dispatch, transfer receive
  - M16 evidence (audit-18): `e2e/m8-partner-feedback.spec.ts` (storekeeper receipt), `e2e/m2-flow.spec.ts` (issue, dispatch, receive), `e2e/m5-offline.spec.ts` (receipts, issues and a return; receive), `e2e/keyboard-only.spec.ts` (receive).
- [x] Offline: record movements in offline mode, reconnect, sync
  - M16 evidence (audit-18): `e2e/m5-offline.spec.ts` "ten movements and a transfer receipt recorded offline sync on reconnect, …"; with the browser online and the API down: `e2e/offline-api-down.spec.ts` (`aca1fe3`).
- [x] Accountant: set price on pending receipt, valuation updates
  - M16 evidence (audit-18 B5): `e2e/m16-accountant-prices.spec.ts` "the accountant prices the receipt on the item card and the card is revalued" (2,000.00 → 3,300.00; the provisional notice goes; `aca1fe3`).
- [x] Manager: approve edit request, view dashboard, export report
  - M16 evidence (audit-18): `e2e/m2-flow.spec.ts` (the stores manager approves on `/edit-requests`); `e2e/m3b-flow.spec.ts` (dashboard; the report downloads as PDF and Excel).
- [x] Subscription: trial end, grace banner, read-only blocks actions and exports, payment restores
  - M16 evidence:
    - `e2e/m6-subscriptions.spec.ts` "a trial lapses to read-only, is paid by card, and the platform admin sees it active";
    - (audit-18 B6) "the grace banner shows the days left, and the stores manager still records a receipt" (`aca1fe3`).
- [x] Mobile viewport runs for storekeeper flows — *2026-12-18 audit: PARTIAL; still no mobile Playwright project (`playwright.config.ts` has one `chromium` project); `e2e/m1-flow.spec.ts` (360 px) and `e2e/a11y.spec.ts` (320 px forms) are the only narrow runs. M21's 390 px screenshots (release-qa M21 checks) are unrecorded.*
  - Deferred to M17 (ruling M16-p, D-142). Today `e2e/m1-flow.spec.ts` resizes to 360 px and `e2e/a11y.spec.ts` checks the movement forms at 320 px. There is no mobile Playwright project.
  - *2026-12-20 M25: `playwright.config.ts` has a second project, `mobile` (`devices['Pixel 7']`: 412x839, touch, a mobile user agent), which runs only `mobile-*.spec.ts` and `visual.spec.ts`; the `chromium` project ignores `mobile-*.spec.ts`. `e2e/mobile-storekeeper.spec.ts`, in English and Arabic: the `seedScreens` storekeeper signs in, the bottom bar shows and the sidebar does not, he opens Record from the bottom bar, receives 10 and issues 4 of item2 (35 before, from the seed), and the item card reads 41 in its figures and in the last ledger card's own labelled cell; no step scrolls sideways. Both projects run in the one `browser` job, one worker, so the phone specs add to its time (about 8 of its 20 minutes before this); the time after is recorded with the first green run. Open until that run is green.*
  - *2026-12-20 M25: ticked. In CI run 50561788055 the `mobile-storekeeper.spec.ts` journey (English and Arabic) and the `mobile-cls.spec.ts` cases were among the 143 browser tests that passed; the 28 failures were exactly the screenshot tests with no baseline yet. The browser job took 10.5 minutes (suite 9.1) with the phone project and every baseline written, against 8.5 before. That run's gate failed for two other defects, fixed since (`docs/M25-CLOSEOUT.md` "CI evidence").*
- [x] axe checks inside E2E runs
  - M16 evidence (audit-18; `00-AUDIT.md` gap 14): `e2e/a11y.spec.ts` (`@axe-core/playwright`, WCAG 2.2, every route in en and ar), part of the CI browser job.

## Visual regression
- [x] Screenshots of key screens in AR/EN, mobile/desktop compared on each PR — *2026-12-18 audit: GAP; `pnpm screens:capture` is manual and no `toHaveScreenshot` exists in `e2e/`.*
  - Deferred to M17 (ruling M16-p, D-142). `pnpm screens:capture` (`playwright.screens.config.ts`) captures screens for a manual before and after; nothing compares them.
  - *2026-12-20 M25: `e2e/visual.spec.ts` compares 28 screenshots (seven key screens, en and ar, the `mobile` and `chromium` projects) with `toHaveScreenshot` on every pull request; the baselines were written by CI run 50561788055 and are committed under `e2e/visual.spec.ts-snapshots/` (`docs/runbooks/visual-baselines.md`). Open until a run has compared all 28 against them and passed.*
  - *2026-12-20 M25: ticked. CI run 50578520918 compared all 28 against the committed baselines and they matched (the first comparison). Limits: seven key screens, not every screen, and a one percent tolerance (`maxDiffPixelRatio: 0.01`), so a small change can pass (`docs/M25-CLOSEOUT.md` "Deferred").*

## Load
- [ ] k6/Artillery scripts for movement save, sync, item card, dashboard (checklist 04) — *2026-12-18 audit: GAP as worded (no k6/Artillery); `test/perf/load.e2e-spec.ts` is the substitute (D-142).*
  - Deferred (ruling M16-p, D-142), as in checklist 04: no k6 or Artillery. The in-spec runner `test/perf/load.e2e-spec.ts` covers these four endpoints, and it must never point at production.
  - *2026-12-18 close-out: Amended (D-142, D-190), as checklist 04.*

## Test data
- [x] Seed scripts: small demo tenant, large performance tenant, pilot-like tenant from anonymized data
  - M16 evidence (audit-18 B8, `87abc33`, `716262d`):
    - `seed:demo` (`scripts/seed-demo.ts`, one company per language through a local API; the API's `/health` is matched to the database by NAME only, so an API on another host with a `raseed_test` database would pass);
    - `seed:large` (`test/seed/seed-large.seed-spec.ts` with `buildLargeTenant`, 2,000 items and 50,000 movements by default);
    - both refuse any database but `raseed_test` or `raseed_dev` on localhost (`scripts/seed-guard.ts`, `scripts/seed-guard.test.ts`);
    - pilot-like: `pilot:migrate` reads the pilot workbooks and `pilot:load` loads the result into a local API (`docs/DEPLOY-RAILWAY.md`, the pilot load section). Since M18 (D-163) the customer's originals are not in the repository: they are kept locally, git-ignored, in `out/pilot-original/` (the default `--source`); the tests use the synthetic fixture `apps/api/test/fixtures/pilot-synthetic/generate.ts`.
- [x] No real customer personal data in test fixtures
  - M16 evidence (owner ruling O3, D-135, `87abc33`): the Supervisor column of `docs/source/_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx` holds fake names; every other cell is unchanged, and the pilot e2e specs still pass. Synthetic fixtures use `@example.com`. The originals stay in git history (private repository) and in the git-ignored `out/pilot-original/`. Project names and prices are the customer's business data, not personal data.
  - M18 evidence (D-163, owner rulings 2026-12-17): the repository had been public since 2026-11-19; it was made private on 2026-12-17 and public again the same day for CI, by the owner's choice (D-163). `docs/source/` is no longer tracked; the originals are kept locally, git-ignored, in `out/pilot-original/`; the pilot e2e specs (`imports-pilot`, `load-pilot`, `migrate-pilot`) run on the synthetic fixture `apps/api/test/fixtures/pilot-synthetic/generate.ts`, written to a temporary folder at test time. History is rewritten after the M18 merge to remove `docs/source/` from every commit.

## Manual QA before each release
- [ ] Release checklist run on staging on a real Android phone and a desktop — *2026-12-18 audit: OWNER; the M14 to M20 release went live 2026-12-18 but `release-qa.md` item 25 has no record of a phone or desktop run.*
  - **[owner]** (the partner on Android, the owner on desktop). The checklist is `docs/runbooks/release-qa.md` §D item 25. There is no staging, so it runs on `raseedstock.com`. Ticked with the first release record.
- [ ] Arabic walkthrough by the business partner — *2026-12-18 audit: OWNER; no record for `release-qa.md` item 26.*
  - **[owner]** (partner): `docs/runbooks/release-qa.md` item 26.
- [ ] Exploratory session on the newest feature — *2026-12-18 audit: OWNER; no record for `release-qa.md` item 27.*
  - **[owner]**: `docs/runbooks/release-qa.md` item 27, recorded in the release's close-out.

## Coverage
- [ ] Coverage reported; domain modules (valuation, limits, subscriptions, sync) at 90%+ line and branch — *2026-12-18 audit: PARTIAL; reported in CI (`ci.yml` "Upload coverage", `test:coverage` for api and shared), not gated, not 90% (50.4% API statements at M16, D-142); no newer measurement found.*
  - Reported, not gated (ruling M16-o, D-142). `jest.config.js` (domain paths) and `packages/shared/vitest.config.ts` (`@vitest/coverage-v8`) collect it, and CI uploads the `coverage` artifact (`.github/workflows/ci.yml` "Upload coverage", `b0470cb`). First measurement: API unit 50.4% of statements, shared 99.7%. The API's database logic is covered by e2e, which is not measured. Not at 90%; the gate is M17's choice.
  - M17 status: M17 left the gate deferred, with the other D-142 deferrals, to M18 (ruling M17-c, CI minutes).
  - *2026-12-18 close-out: Amended (D-142, D-190): reported in CI, not gated.*
- [x] Coverage is a guide, not a target for UI code
  - M16 evidence (D-142): no threshold anywhere, and UI code (`apps/web`) is never gated.

## Verify before done
- [x] CI run with all suites green; link attached
  - M16 evidence: PR #33 head `17ab553`, https://github.com/GrimmHush/raseed/actions/runs/49576170307 (all 5 jobs green), recorded in `docs/M16-CLOSEOUT.md` "Evidence".
  - *2026-12-20 M25: https://github.com/GrimmHush/raseed/actions/runs/50578520918 (pull request #56, every job green, `gate` passed; recorded in `docs/M25-CLOSEOUT.md` "CI evidence").*
- [x] Coverage report for domain modules
  - M16 evidence (D-142): the CI `coverage` artifact (API Jest unit `coverage/` and shared Vitest, kept 14 days; `b0470cb`). Summary measured in Task 17: API domain paths 50.4% statements, 47.4% branches; shared 99.7% statements, 97.0% branches. The M16 close-out links the artifact of the PR's run.
- [x] Playwright HTML report for the release — *2026-12-18 audit: PARTIAL; `ci.yml` "Upload Playwright report" (`playwright-report`, `if: always()`) exists; no release run's artifact is linked in a close-out.*
  - `.github/workflows/ci.yml` "Upload Playwright report" now runs `if: always()` and keeps the report 14 days (`b0470cb`), so a green run has one too. Ticked when the release run's artifact is linked in the release's close-out.
  - *2026-12-22 audit: ticked. `release-2026-12-20` is the merge of pull request #57 (M26, carrying M25); that pull request's last run, https://github.com/GrimmHush/raseed/actions/runs/50603897541 (head `a18487f5`, every job green), holds the `playwright-report` artifact (7.2 MB, kept until 2027-01-03). Linked in `docs/M26-CLOSEOUT.md`'s release note. Each later release links its own run the same way.*
