# 22 Product Analytics

*M18 (2026-12-17, branch `m18-checklists-19-22`, record in `docs/M18-CLOSEOUT.md`). The owner chose metrics derived
from Raseed's own database and no analytics tool (owner answer O1): a nightly count-only rollup (D-170) and the
platform console's Metrics page (D-172), defined in `docs/analytics-events.md`. Lines written for an event tool keep
their wording and are ticked "Amended" (or N/A) with the D-entry. Each done item carries an "M18 evidence" pointer: a
`file:symbol`, a test, a CI run id or a D-number. The audit is
`.superpowers/sdd/2026-12-17-m18-checklists-19-22/audit-22.md`. What is left is **[owner]** or "Deferred" with where.*

## Principles
- [x] Measure to answer specific questions, not to collect everything
  - M18 evidence: `docs/analytics-events.md` "The questions it answers" maps each question to the numbers that answer it, with each number's formula, sources and exclusions.
- [x] No personal data or business data values (prices, quantities, item names) in analytics events
  - M18 evidence (D-170): `company_activity_weeks` and `company_milestones` hold counts, enums, dates, a plan id and a refunded-KES sum; never a name, quantity, price or free text. The cancel note is never read (M18-a). Pinned by `test/metrics-rollup.e2e-spec.ts` "catalog: each table holds exactly its count, enum and date columns (no name, quantity, price or free text)". `raseed_platform` still cannot read movements, users or audit rows (`test/platform-role.e2e-spec.ts`).
- [x] Analytics tool chosen with data location and privacy in mind (PostHog EU/self-hosted, or Plausible for the marketing site) **[owner]**
  - **Amended (owner answer O1, D-170): no third-party tool.** Every number comes from rows the company already has, so there is no new subprocessor, client event, consent banner or CSP change (`docs/privacy/subprocessors.md`, `storage-and-cookies.md`).
- [x] Analytics disabled in local and test environments
  - N/A (D-170): there is no tool to disable. The rollup runs only when called: the production cron will call `POST /jobs/metrics-rollup` daily once released (`docker/ops/backup.sh` `run_jobs`), and tests call it explicitly.

## Key metrics
- [x] Trial signups per week, by source — *2026-12-18 audit: PARTIAL; per week built (`GET /platform/metrics`, D-172); by source not built (signup has no source field).*
  - M26 evidence (D-197): signup asks, optionally, how the owner heard of Raseed (search engine, social media, friend or colleague, sales contact, other): `Signup.tsx`, stored as `companies."signupSource"` (no CHECK constraint, zod validates; plan ruling 6) and counted per week as `signupsBySource` (always all six keys, `UNKNOWN` for none given), shown by `apps/web/src/platform/Metrics.tsx`. Tests: `Signup.test.tsx` ("the source select is optional…", "choosing 'Friend or colleague' sends signupSource REFERRAL"); `test/auth.e2e-spec.ts` (a source is stored, none is null, an unknown one is refused); `Metrics.test.tsx` "the signups-by-source table…"; `platform-metrics.test.ts`; `platform-metrics.e2e-spec.ts`. Companies that signed up before M26 count under `UNKNOWN` (never backfilled).
  - M18 status: per week is built (`signups` in `GET /platform/metrics`, from `companies.createdAt`; D-172). **By source is not:** signup asks nothing about it, and the signup-source select was out of the M18 cut (controller scope ruling). **Deferred (M18 close-out).**
- [x] Activation rate (definition from checklist 21)
  - M18 evidence (D-170, D-172): `activated`, `activationRate` and `activationPending` per signup week, from `company_milestones.activatedAt` (checklist 21's definition, owner answers O2 and Q3). Tests: `src/metrics/activation.test.ts`, `src/platform/platform-metrics.test.ts`, `test/metrics-rollup.e2e-spec.ts`; CI runs 50071035607 and 50083355723.
- [x] Trial to paid conversion
  - M18 evidence (D-172): `paid` and `trialToPaidRate` per signup week: companies with a PAID SUBSCRIPTION invoice (not a `payments` row, since an unapplied payment is a row too). `docs/analytics-events.md` "Cohort numbers".
- [x] Monthly recurring revenue, churn, expansion (upgrades, extra seats)
  - M18 evidence (D-172): `mrrKes`, `newMrrKes`, `expansionMrrKes`, `contractionMrrKes`, `churnedMrrKes`, worked out company by company against the week before (`apps/api/src/platform/platform-metrics.ts` `computeMetrics`). At **list price**, extra projects left out: a list-price rise shows as expansion before each company's notice period ends (D-172 Consequences; per-company priced MRR is an owner option, M18 close-out). The T8 review's Monday price-rise case (a rise effective Monday 00:00 Nairobi belongs to that week) has a test in `platform-metrics.test.ts`, shown failing on the old code first.
- [x] Weekly active companies and weekly active storekeepers
  - M18 evidence (D-170): `activeCompanies` (a counted movement in the week) and `activeStorekeepers` (distinct users with a counted movement whose current role is STOREKEEPER) from the rollup.
- [x] Movements recorded per active project per week
  - M18 evidence (D-170): `movements`, `activeProjects` and `movementsPerActiveProject`; imports, VOID rows, correction replacements and edit-request rows are left out (`COUNTED_MOVEMENT_WHERE`).
- [x] Share of movements recorded offline
  - M18 evidence (D-170): `movementsViaQueue` and `viaQueueShare`. The marker is the audit row's `requestId` of the form `<request>:<command>`, written only by `/sync/commands`, so it means "through the offline queue". The discriminating pair (a `/sync/commands` movement counts, an online POST with a `clientCommandId` does not) is in `test/metrics-rollup.e2e-spec.ts` (Review Focus 2).
- [x] Sync issue rate — *2026-12-18 audit: GAP; rejected sync commands are not stored server-side (only the 7-day `sync batch` log line).*
  - M26 evidence (D-197): `syncApplied` and `syncRejected`, per company per week on `company_activity_weeks`, written by `/sync/commands` (`SyncService`); `syncIssueRate` = `syncRejected / (syncApplied + syncRejected)` on the platform console's Metrics page (`docs/analytics-events.md`). Duplicates and `SUBSCRIPTION_READ_ONLY` rejections are not counted (plan ruling 4). Tests: `test/sync.e2e-spec.ts`, `test/platform-metrics.e2e-spec.ts`, `test/metrics-rollup.e2e-spec.ts`, `platform-metrics.test.ts`, `Metrics.test.tsx`. **What stays open:** the rejected commands themselves are still not stored: the count says how many, not which or why (`docs/runbooks/ops-review.md` "Weekly" 3).
  - M18 status (audit-22 row 12): not built. Rejected commands are not stored on the server; the `sync batch` log line (kept 7 days) is the only record. A per-day counter table was out of the M18 cut. **Deferred (M18 close-out).**
- [x] Time to first movement after signup
  - M18 evidence (D-170, D-172): `company_milestones.firstMovementAt` (the first counted movement) and `medianHoursToFirstMovement` per signup week.

## Events
- [x] Naming convention documented (`object_action`, e.g. `movement_created`, `transfer_received`)
  - **Amended (D-172): the audit actions are the events.** They are `OBJECT_ACTION` in upper snake case (the `action` values the API writes, labelled in `apps/api/src/reports/report-labels.ts` `AuditActionCode`); `docs/analytics-events.md` "Naming" writes the convention down.
- [x] Core events: signup_completed, project_created, user_invited, movement_created (with type and online/offline), transfer_dispatched, transfer_received, price_set, report_exported, import_completed, plan_upgraded, subscription_cancelled
  - **Amended (D-172): each is an existing audit action; nothing new is emitted.** The mapping is `docs/analytics-events.md` "The audit-action mapping" (for example `COMPANY_CREATED`, `USER_CREATED` for user_invited since users are created, not invited (D-011), `MOVEMENT_CREATED` with the via-queue marker, `SUBSCRIPTION_CANCELLED` with its reason code).
- [x] Properties limited to IDs, role, plan, locale, platform, app version
  - **Amended (D-170): no event payload leaves the tenant; only the rollup's counts, enums and dates do,** pinned by the catalog test above. The platform route answers counts, codes and ratios, never a company id or name (`test/platform-metrics.e2e-spec.ts` "carries counts and codes only: no company id or name, and writes no platform audit row").
- [x] Event schema in `docs/analytics-events.md`
  - M18 evidence: `docs/analytics-events.md`: the questions, the weeks, every definition, the exclusions, the audit-action mapping, the naming and "No client events".

## Business reporting
- [x] Platform admin dashboard with the key metrics above, computed from the database where possible
  - M18 evidence (D-172): `GET /platform/metrics?weeks=1..26` and the console page `apps/web/src/platform/Metrics.tsx` (a KPI row for the last full week, a 12-week table, the cancel reasons; no chart library). Tests: `test/platform-metrics.e2e-spec.ts`, `Metrics.test.tsx`, the a11y scans `platform-metrics-{ar,en}`, the role-matrix row; CI run 50083355723, with the review fixes in 50090891430.
- [ ] Monthly review with the business partner — *2026-12-18 audit: OWNER; `docs/SLO.md` defines it; not held and no partner or day named.*
  - M18 status: `docs/SLO.md` "The monthly review" item 5 makes the error-budget meeting the monthly review with the partner, read from `/platform/metrics`. Not held yet. **[owner]:** name the partner and the day.

## Verify before done
- [ ] Trigger each core event in staging; screenshot in the analytics tool — *2026-12-18 audit: PARTIAL; `test/metrics-rollup.e2e-spec.ts` covers the core actions; OWNER: screenshot of the production Metrics page after the 2026-12-18 release (none recorded).*
  - M18 status (no staging, no tool; D-170, D-175): the equivalent check is half done. `test/metrics-rollup.e2e-spec.ts` runs the core actions on a fixture company, then the job, and asserts each count (CI run 50071035607, with the edge-week and decoy tests in 50078089606). **[owner]:** after the release, a screenshot of the Metrics page on production.
- [x] Event payload sample reviewed: no personal or business values
  - **Amended (D-170, D-172): the rollup columns and the route's answer are what was reviewed.** The catalog test pins the columns; the platform e2e checks the answer carries no company id or name; the T7 and T8 reviews read both.
