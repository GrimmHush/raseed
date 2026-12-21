# M26 close-out: help and growth

> **After this was written (2026-12-20):** the owner said "merge" and then "release". Pull request #57 is merged and
> M26 is live as `release-2026-12-20`, with M25. Where the text below says "not merged" or "not released", read this
> note instead. The release record is the first note of `docs/AGENT-HANDOVER.md` section 1.
>
> **The release's Playwright report (added 2026-12-22, checklist 18):** the last CI run of pull request #57,
> https://github.com/GrimmHush/raseed/actions/runs/50603897541 (head `a18487f5`, every job green), artifact
> `playwright-report`, kept until 2027-01-03.

**In plain words.** M26 gives people help inside and outside the app, and gives the owner two numbers about growth:
- anyone with the link can read a **help centre** at `/help`, in English and Arabic, with a search box and ten
  articles, one of them "What's new"; search engines are still kept out;
- a small "?" beside **average cost**, **price pending** and **in transit** opens a short explanation and a "Learn more"
  link into the help centre;
- **signup** asks, optionally, how the owner heard of Raseed, and the **welcome email** goes once to the signup owner
  after they verify their address;
- the platform console's Metrics page counts **signups by source** and shows the **sync issue rate**, the share of
  offline-queue commands the server refused;
- when the owner announces one, every signed-in user sees a dismissible **maintenance notice**; two new runbooks say
  how to announce a window and how to set up a new customer.

What is still owed: the owner's word on three decisions (the setup service's price and time, the quiet hours, a native
read of the Arabic articles), on when to merge and release, and a look on a real phone ("Owed to you" below). The CI
runs and the reviews are recorded under "Verification".

- **Plan:** `docs/superpowers/plans/2026-12-20-m26-help-and-growth.md`.
- **Rulings and the run log:** the SDD ledger, `.superpowers/sdd/2026-12-20-m26-help-and-growth/progress.md`, with the
  task briefs, reports and review packages beside it (git-ignored scratch, deleted at merge: everything a later reader
  needs is in this file and D-197).
- **Decision:** D-197 (new).
- **Branch:** `m26-help-and-growth`, cut from master after "Merge M25: CI and quality" (pull request #56). Pull request
  #57.
- **Process:** subagent-driven, one fresh implementer and one fresh reviewer per task, one writer at a time (ledger
  ruling 9). Task 6 was reviewed on opus (tenancy, raw SQL, the hot path). Tasks 1, 2, 4, 7 and 8 each had a fix round
  (Task 8 two); Tasks 3, 5, 6 and 9 were approved without one. Task 4's review found the banner announced assertively
  (ledger ruling 10); Task 7's found e2e cases that could not fail; Task 2's found a failed article load shown as "not
  found". Task 8's second fix round (`docs: the maintenance check uses a browser that has not dismissed the window`) was
  re-reviewed and came back clean: 2 addressed, 0 open. The commit history has one commit whose e2e assertion was
  repaired by the next task's commit: the signup-source commit's `platform-metrics.e2e-spec.ts` (repaired by the next task's
  commit, the sync issue rate); read the two together when bisecting.

**Status:** M26 is built, reviewed (ten task reviews, one whole-branch review, one fix wave, one scoped re-review), on
pull request #57, not merged, not released. Merge and release wait for the owner's word.

## Release position

- **API (additive; `docs/API-CHANGELOG.md` "M26"):** `POST /auth/signup` accepts an optional `signupSource` (five codes,
  422 outside them); `GET /me` gains `maintenance` (`{ startsAt, endsAt }` or null); each week of `GET
  /platform/metrics` gains `signupsBySource`, `syncApplied`, `syncRejected` and `syncIssueRate`. `CLIENT_LEVEL` stays 2.
  `GET /legal/status` is unchanged. No new route, error code or audit action.
- **Two migrations, both expand-only,** each with its `-- Rollback:` line:
  - `20261222100000_m26_signup_source`: `ALTER TABLE "companies" ADD COLUMN "signupSource" VARCHAR(20)`. Rollback: drop
    the column; nothing else reads it.
  - `20261222110000_m26_sync_outcomes`: `company_activity_weeks` gains `"syncApplied"` and `"syncRejected"`, `INTEGER NOT
    NULL DEFAULT 0`. Rollback: drop both columns.
  The previous release's API runs on both. Table-level grants and the tenant policy cover the new columns.
- **Release the API first, then the web** (`docs/DEPLOY-RAILWAY.md` section 5). `platformMetricsWeekSchema` is strict,
  but it constrains only the API's output and its tests; the console never parses the answer. An old console works with
  the new API. The new console's Metrics page threw against an API without the four keys; the final fix wave made it read
  them defensively, so it now shows zeros and dashes until the API is released.
- **One new variable pair, optional:** `MAINTENANCE_STARTS_AT` and `MAINTENANCE_ENDS_AT` (`docs/INFRASTRUCTURE.md`
  section 3). Both or neither, or the API refuses to boot. Unset in production until a window is announced.
- **Eight screenshot baselines were replaced** (the four `item-card-*` and four `signup-*` PNGs in
  `e2e/visual.spec.ts-snapshots/`): the item card gained tips and the signup gained a question. They were deleted, then
  restored from CI's `visual-snapshots` artifacts and checked by eye (`docs/runbooks/visual-baselines.md`); all 28
  baselines are present again.
- **No new dependency.** Initial JS 205.94 KB gzip of 210 KB (after Task 4); each help chunk about 2 KB.
- **Rollback.** The previous release's web and API run on this schema. Dropping the three columns is the migrations'
  rollback lines.
- **After the release:** the upgrade fixture is rewritten against the new release schema (`docs/runbooks/release-qa.md`
  section A, "Gates", item 1), and the release-qa "M26 checks" are done.

## What M26 delivered, per task

D-190 part 4's M26 line, item by item (D-197 has the detail):

| Task | What changed | Symbols and tests |
|---|---|---|
| 1 (`feat(web): contextual help on average cost, price pending and in transit`; fix `fix(web): a press inside a help tip's note does not close it`) | `HelpTip` and three placements: average cost and price pending on the item card, in transit once under the Transfers header | `HelpTip` in `apps/web/src/components/ui/HelpTip.tsx`; `HelpTip.test.tsx`, `ItemCard.test.tsx`, `Transfers.test.tsx` |
| 2 (`feat(web): a public help centre with search, in both languages`; fix `fix(web): the help page says when its articles could not load; the getting-started steps match the dashboard`) | The public help page, search with the Arabic fold, in-app link handling, the lazy chunk per language | `Help.tsx`, `HELP_SLUGS`, `loadArticles`, `filterArticles` in `apps/web/src/help/articles.ts`; `articles.test.ts`, `routes/Help.test.tsx` |
| 3 (`docs(web): eight help articles and What's new, in both languages`) | The eight articles (getting started, roles, movements, transfers, valuation, imports, offline "Working without a connection", billing and FAQ) and `whats-new`, in en and ar | `apps/web/src/help/content/{en,ar}/*.md`; `articles.test.ts` |
| 4 (`feat: a planned-maintenance notice on /me, shown to every signed-in user`; fix `fix(web): the maintenance notice is a status region, not an alert`) | The two variables, `maintenance` on `/me`, the banner | `maintenanceNotice()` in `apps/api/src/me/maintenance.ts`; `MeService.me`; `env.ts`; `MaintenanceBanner.tsx`; `formatDay` and `formatClock` in `relativeTime.ts`; `maintenance.test.ts`, `me.service.test.ts`, `env.test.ts`, `MaintenanceBanner.test.tsx` |
| 5 (`feat: an optional signup source, counted per week on the platform metrics`) | `signupSource` on the signup form, schema and company; `signupsBySource` on the metrics | `SIGNUP_SOURCES` in `packages/shared/src/signup-source.ts`; `signupSchema`; `platformMetricsWeekSchema`; `AuthService.signup`; `computeMetrics`; `Signup.tsx`; `Metrics.tsx`; migration `20261222100000_m26_signup_source` |
| 6 (`refactor(api): a metrics company always states its signup source`; `feat: the sync issue rate, counted per company per week`) | The sync counters and the issue rate | `SyncService.recordOutcomes`, `countOutcomes` in `apps/api/src/sync/sync-outcomes.ts`; `MetricsRollupJob`; `computeMetrics`; migration `20261222110000_m26_sync_outcomes`; `sync.service.test.ts`, `platform-metrics.test.ts`, `sync.e2e-spec.ts`, `metrics-rollup.e2e-spec.ts`, `platform-metrics.e2e-spec.ts` |
| 7 (`feat(email): a welcome email after the owner verifies their address`; fix `test(api): the welcome email's cases fail when the owner or first-verification rule is removed`) | The welcome email, once, to the signup owner | `welcomeEmail` in `apps/api/src/email/templates.ts`; `AuthService.verifyEmail`; `templates.test.ts`; `email-verification.e2e-spec.ts` "the welcome email" |
| 8 (`docs: the setup-service and maintenance-window runbooks; checklist evidence for M26`; fixes `docs: a Railway variable change needs Deploy pressed; the maintenance runbook says so`, `docs: the maintenance check uses a browser that has not dismissed the window`) | Two runbooks; checklist evidence on 20 to 24; the calendar's `help-review` row; THREAT-MODEL, data inventory, analytics-events and INFRASTRUCTURE updated | `docs/runbooks/maintenance-window.md`, `docs/runbooks/setup-service.md`; `docs/operations-calendar.md`; `scripts/ci/web-image-smoke.sh` now checks `/help` and `/help/faq` answer noindex |
| 9 (`test(e2e): help centre, help tips, the maintenance banner and the phone help step`) | Browser cases, written, not run locally | `e2e/a11y.spec.ts`, `e2e/mobile-storekeeper.spec.ts`, `e2e/helpers/help-articles.ts` |
| 10 (`docs: M26 records`) | D-197, this file, the API changelog block, the handover, release-qa "M26 checks" | docs only |

The plan's commit is `docs: the M26 plan (help and growth)`. Tasks ran in the order 1, 2, 5, 6, 3, 4, 7, 8, 9, 10
(ledger ruling 9).

## Lines touched

Checklist 20 to 24 and `00-AUDIT.md` carry the M26 evidence (each line cites D-197). The boxes:

- **21 ticked:** contextual help; the public help centre in both languages; searchable; the in-app changelog ("What's
  new"); planned maintenance notices; the setup service process documented end to end.
- **21 left open, amended:** the transactional templates line. The welcome is built; the invite and payment-failed
  emails are ruled out; SMS and WhatsApp stay open.
- **20 left open, amended:** the maintenance window policy. The runbook is written; the quiet hours are the owner's.
- **22 ticked:** trial signups per week by source; the sync issue rate. Still open: the rejected commands themselves are
  not stored (the count says how many, not which or why).
- **23 left open:** the help centre line; it goes live with the release.
- **24:** the help-review line is "mechanism in place", no cycle logged; its three old "N/A until a help centre exists"
  notes are marked superseded.
- **`00-AUDIT.md`** gaps 18 and 27 and rows 21 and 22 say what was built. `00-OWNER-ACTIONS.md` gains the setup
  service's price (section 3), the quiet-window hours (section 6) and the Arabic read (section 6).

## The measured numbers

| Measure | Before M26 | After |
|---|---|---|
| Initial JS (gzip level 9, `check-bundle-size.mjs`) | 205.65 KB (budget 210 KB) | 205.81 KB after Task 2; 205.94 KB after Task 4 (headroom about 4.06 KB) |
| Help chunks | none | about 2 KB each, one per language (limit 100 KB per lazy chunk) |
| Screenshot baselines | 28 | 28 (eight replaced from CI's artifacts) |

The bundle figures are from one local web build in each of Tasks 2 and 4 (plan ruling 9); the Task 4 fix removed
imports and the bundle was not rebuilt after it.

## The rulings

D-197 holds the four owner answers, the plan's nine rulings and the ledger's eighteen rulings verbatim. The ledger's
rulings, quoted from the ledger here as well (the ledger is deleted at merge):

- Ruling 1: a payment-failed email is not built. No server-side trigger exists (Paystack sends no failed-charge event;
  a failure is seen only by the user watching the pay panel, who reads it on screen). The renewal, grace and read-only
  emails remain the dunning. Cost if wrong: one template and a send in `recordOutcome`.
- Ruling 2: an invite email is not built (D-011: users are created with a temporary password, not invited). *Cost if
  wrong (added by these records):* one template, and the invite flow D-011 rules out.
- Ruling 3: What's new is hand-written, in both languages; `pnpm release:notes` is not its source. *Cost if wrong
  (added):* a generator that writes Arabic, or a release-notes source in both languages.
- Ruling 4: the sync counters live on `company_activity_weeks` (two columns), written by the sync route; no new table.
  `SUBSCRIPTION_READ_ONLY` rejections are not counted (the client resends them). *Cost if wrong (added):* a table, or
  a count of those rejections, which would double-count every command the client resends after payment.
- Ruling 5: the maintenance notice comes from two API env vars and rides `GET /me`; no table, no console screen. *Cost
  if wrong (added):* a table and a console screen; the `/me` field stays.
- Ruling 6: the reporting rule in `computeMetrics` is NOT changed to "status is not null" (the advisor's proposal) — a
  null status is already legal and counted, and a sync-created row only lags the rollup by a day, as every current-week
  figure does — if wrong, `reportingCompanies` over-counts by companies that synced since the last rollup, for a day.
- Ruling 7: the in-transit tip sits on Transfers, not the dashboard — avoids a button inside a link and four dashboard
  baselines — if wrong, one `help` slot on `StatTile` and four baselines.
- Ruling 8: the reviewer's Minor "a press on the note's link in Safari closes the note before the click" is fixed now,
  not parked — on iPhones a tap does not focus a link, so "Learn more" could be dead for phone users — if wrong, one
  small commit.
- Ruling 9: tasks run 1, 2, 5, then 3, 4, 6, 7 … where a review is running, the next implementer is the next task that
  shares no file with the diff under review (Task 5 overlaps Task 2's review; Task 3 shares articles.test.ts, Task 4
  shares common.json) — saves a review's wall time per task — if wrong, a fix round waits for the overlapping
  implementer to finish. Never two writers at once.
- Ruling 10: the finding stands against the plan's "kit Alert": the banner becomes role="status", built like the other
  shell banners. Why: the plan named Alert for looks, not for urgency; an assertive routine notice is an accessibility
  defect. Cost if wrong: one small component restyle.
- Ruling 11: the e2e mutation checks the reviewer asks for cannot run locally (owner rule: database suites run only in
  CI). The cases are made discriminating by construction and the implementer argues each from the code; the unit
  mutations do run locally. Cost if wrong: an e2e case that still cannot fail, caught only by the final review.
- Ruling 12: the final review runs on opus, not the session's own model. Why: the weekly usage limit stood at 94% and a
  560 KB diff on the top model could stop the milestone mid-review. Cost if wrong: a seam defect a stronger reviewer
  would have caught reaches the owner's merge decision.
- Ruling 13: Task 10's fix round is folded into the final review's single fix wave. Why: the same five documents must be
  edited again for the final review and CI results; one writer, one pass. Cost if wrong: none to the code; the records
  stay wrong for one more step.
- Ruling 14: the three tenancy tests are fixed in the test, not the product: the caller's own company_activity_weeks is
  left out of its before/after comparison; tenant B's comparison stays complete. Why: counting a caller's own refused
  commands is the feature (D-197); the invariant that matters is nothing changes in another tenant. Cost if wrong: a
  refused request that should leave no trace keeps writing one counter row in the caller's own company.
- Ruling 15: the tenancy tests leave out A's whole company_activity_weeks table, not only its syncRejected column:
  stands; no request path writes that table's other columns, and tenant B's comparison is whole. Cost if wrong: a future
  probe that wrongly changes A's own week row goes unseen by these three tests.
- Ruling 16: the tight tip button's overlap with the average-cost value is judged on run 2's screenshots before the
  item-card baselines are accepted. Outcome: the screenshots show the tile lined up; baselines accepted. Still not seen:
  the open tip, and whether the closed button's lower 14 px, which overlaps the top of the value, feels wrong to tap.
  Cost if wrong: a slightly awkward tap target on one figure.
- Ruling 17: D-197 calls API-first "a tidy-up, not a requirement": stands; true since Metrics.tsx now degrades. Cost if
  wrong: none beyond a dashed cell during a deploy.
- Ruling 18: left as they are: the plan still quotes the old welcome-email subject (a historical record); the Arabic
  subject test only bans the word for three. Cost if wrong: none.

Plan rulings, in short: 1 no payment-failed email; 2 no invite email; 3 What's new hand-written; 4 the sync counters on
`company_activity_weeks`; 5 the notice from two variables; 6 no CHECK on `signupSource`; 7 a window still counts against
availability; 8 the help page not `offlineOk`-gated; 9 one local web build in Tasks 2 and 4.

## Facts the plan stated wrongly, corrected on the way

- The maintenance banner is `apps/web/src/components/MaintenanceBanner.tsx` (not `shell/`) and a `role="status"`
  region, not the kit `Alert` (ruling 10).
- A Railway dashboard variable change is staged until Deploy is pressed (`docs/DEPLOY-RAILWAY.md` section 11); the first
  draft of the maintenance runbook said saving restarts the API, and the review caught it against the deploy doc.
- The offline article is titled "Working without a connection", not "Working offline".
- No shared test file exists for `packages/shared/src/schemas/platform.ts`; the schema is covered through
  `platform-metrics.test.ts` and the Metrics web tests (a plan defect, Tasks 5 and 6).
- Arabic "in transit" is `قيد الشحن` (`docs/glossary-ar-en.md`); `apps/web/src/locales/locales.test.ts` bans `قيد النقل`.
- The welcome email's brief named a support address no template has; the template reuses the cancellation email's
  "Open Help & support" line.

## Deferred (not blocking; none is wrong data today)

The SDD ledger is deleted at merge, so every parked finding is here.

**Triaged by the whole-branch review:**
- **Not verified (Task 6):** whether Prisma runs the rollup's `companyActivityWeek.upsert` as a native `INSERT ... ON
  CONFLICT`. The review found it meets Prisma 6.1.0's documented criteria for the native upsert; if it does not, a sync
  insert between its select and insert fails that company's rollup run once with P2002, and the next run repairs it.
  Still not observed in a database.

**Fixed in the final fix wave (no longer deferred):** the welcome email's steps now match the guide (settings first); the
Metrics page reads the four M26 keys defensively; the deploy-order claim is corrected in six places; `roles.md` "Seats",
the price-pending tip and step 5 of getting started say what is true; the maintenance runbook says the dismissal is per
browser and that the private-window check needs a fresh sign-in and may ask for the second factor (this was Task 8's
dropped deferred item); the average-cost tile's label and value line up with their neighbours; `syncRejected`'s meaning
("refusals; a retried command counts again") is in the code, the shared schema and `docs/analytics-events.md`; the
`MetricsRollupJob` class comment is complete; `countOutcomes` runs inside the `try`; the a11y spec asserts the
dismissal key before its reload; the three tenancy tests leave the caller's own week row out (ledger ruling 14).

**Parked minors:**
- Task 1: after a press on plain text in an open `HelpTip` note, focus goes to the body and only the button closes the
  note (Escape and click-away no longer reach it). The iOS tap order is reasoned, not tested on a device (the owner's
  real-phone pass). The open note's layout in the narrow item-card figure cell is for CI to show (the restored baseline
  and the 320 px accessibility scan).
- Task 2: the help page's loading and error states have no `h1`; pressing "Try again" drops focus to the body (the
  status region still announces); the `defaultPrevented` guard on in-app links is untested; "Try again" may fail again
  when the browser caches a failed module fetch (needs a browser to see).
- Task 3: the reviewer did not check the Arabic movements and valuation articles word for word, nor the transfer-overdue default
  (3 days) and the short-alert days (30).
- Task 4: the banner's state is computed only at render (stale up to 5 minutes, until the next `/me` read); the bidi
  isolate around the date in the Arabic sentence and the dark-theme contrast are to be looked at in a browser; the
  Western-digit assertions in `MaintenanceBanner.test` and `relativeTime.test` may pass without `numberingSystem`
  depending on Node's ICU default; the bundle was not rebuilt after the fix round.
- Task 5: `Metrics.test.tsx` pins totals from two weeks only.
- Task 6: (2) `metrics-rollup.test.ts` never exercises the `planId === null` half (add status
  null with planId 'BASIC', expecting no status in the update); (3) a company with no subscription that gains one next
  week re-snapshots its ended week (one line in the docs); (4) the sync e2e case "own company and no other" cannot fail
  (make company b sync too, or drop it); (5) the sync e2e `SUBSCRIPTION_READ_ONLY` case does not assert the codes;
  (7) each non-empty batch costs one more pooled transaction, awaited (said in D-197 item 6).
- Task 7: the `'fr'` locale-fallback assertion has no mutation evidence; the A to B to A address path sends a second
  welcome (accepted by the brief; it goes only to a link-verified address); the e2e address change goes through
  `ctx.owner.user.update` (say so in a comment); a Gmail dot or `+tag` variant of the signup address also qualifies (each
  is link-verified first). The e2e cases of Tasks 6, 7 and 9 were written and traced from the code, not run (ruling 11).
- Task 8: none beyond its reviews' fixes (the second round's re-review came back clean). Its one deferred minor, that the
  private-window check needs a fresh sign-in and may ask for a second factor, is fixed in the final fix wave (runbook
  sections 3 and 6, release-qa "M26 checks").
- Task 9: the open tip at 320 px in the item card's two-column cell has not been seen (the fix wave made an open tip wrap
  below its label; run 2's screenshots show only the closed tile, lined up); the banner's contrast, about 5.3:1, is by
  arithmetic.
- Stale line, fixed by Task 8: `docs/runbooks/ops-review.md` "Weekly" 3 said a rejected command is stored nowhere; it
  now says the count exists and the commands are still not stored. Checklist 22 line 38 keeps the old M18 status as
  history.

## Owed to you

### 1. Decisions

D-197 holds every ruling, each reversible. These need your word, most important first:

1. **What does the setup service cost, and how much of your time does it include?** (hours of walkthrough, rounds of
   corrections). `docs/runbooks/setup-service.md` invents neither; it says to quote a customer only what you have
   decided (`00-OWNER-ACTIONS.md` section 3). Until then the checklist 21 line is ticked for the process, not the offer.
2. **Which hours are the quiet window** for a release or a planned maintenance window, in your customers' time zone?
   (`00-OWNER-ACTIONS.md` section 6.) The maintenance runbook names none and says to choose with the customers you
   announce to. Tell an agent, who writes them into `docs/runbooks/maintenance-window.md` and `release-qa.md`.
3. **A native reader for the Arabic.** The ten Arabic help articles, the Arabic tip strings, the Arabic maintenance
   banner and the Arabic welcome email were written with the glossary and the existing locale files, and no native
   reader has seen the prose (`00-OWNER-ACTIONS.md` section 6). The business partner can send corrections as a list; they
   are text changes only.
4. **Do you accept the three rulings you may not have expected?** No invite email and no payment-failed email (ledger
   rulings 1 and 2: D-011 and Paystack's missing event), and an announced window still counting against availability
   (plan ruling 7). Each has a cost if wrong in D-197.
5. **When do you merge and release?** Both are yours to order. Read the `gate` check on pull request #57 first
   (Verification). The steps are in `docs/runbooks/release-qa.md` "M26 checks": the two migrations applied, `/help`
   open signed out and noindex, search, an article in Arabic, the two tips, a signup with and without a source and the
   Metrics page, one maintenance window set and cleared, and the welcome email arriving once. Release the API first,
   then the web.
6. **A look on a real phone,** which no test here can give: the help tip's tap order on an iPhone, the open note on a
   narrow screen, the average-cost tap target (the closed button's lower 14 px overlaps the top of the value), the
   Arabic date inside the maintenance banner and the banner's dark-theme contrast.
7. **M25's own open owner decisions** stay open; they are listed in `docs/M25-CLOSEOUT.md`.

### 2. Still the owner's, unchanged by M26

The WhatsApp support number and the support hours (they go in `SupportDialog` when chosen), role guides, videos, and
the status page's own settings (`00-OWNER-ACTIONS.md`). A hosted demo company and phone verification stay N/A (D-190).
If the help content outgrows ten articles or needs images, move it out of the bundle before the 100 KB lazy limit is
near.

## Verification

What is true now. Each task ran, before its commit, the root `pnpm lint` and `pnpm typecheck` and the focused unit files
that need no database (web with `pnpm exec vitest run <files>`, API and shared with `jest <file>`), never a whole suite,
the API e2e suite or the browser suite (the owner's rule: tests run in CI). One local web build was run in Task 2 and one
in Task 4 to read the bundle figures: initial JS 205.94 KB of 210 KB after Task 4. The e2e specs of Tasks 6, 7 and 9 were
written and traced from the code and are left for CI.

**CI run 1 on pull request #57.** Passed: lint, typecheck and unit tests; the production build; the production images;
the fresh clone; the upgrade from the release (both migrations); gitleaks. Browser e2e: 171 passed, 8 failed, all eight
the deleted screenshot baselines (the four `item-card-*` and the four `signup-*`), as planned. API e2e: 2164 passed, 3
failed, all three in `apps/api/test/tenancy-generated.e2e-spec.ts` ("a body naming any of B's rows is refused and writes
nothing" and the two cross-project body probes). Cause: each compared the caller's whole tenant snapshot before and
after its refused probes, and `SyncService.recordOutcomes` now counts a refused `POST /sync/commands` command in the
caller's own `company_activity_weeks` row (D-197), so that one table changed. The product is right and the test was too
broad: the fix (ledger ruling 14) leaves that table out of tenant A's comparison, keeps tenant B's whole, and asserts A's
applied count did not move.

**The whole-branch review** (opus, ledger ruling 12): "ready after the listed fixes", no Critical, one Important in code
(the welcome email skipped the guide's step 1) and the planned one about the eight baselines. Its minors and the Task 10
review's findings were fixed in one wave (ledger ruling 13): the welcome email, the Metrics page's defensive read, the
deploy-order text, the help text, the tile alignment and the small items listed under "Deferred". The wave's unit tests,
root lint and typecheck were run locally; the API and browser suites were not.

**The fix wave's scoped re-review:** every finding addressed (the tile alignment first by reasoning, then confirmed by
run 2's screenshots); no Critical or Important; residual minors parked with rulings 15 to 18.

**CI run 2 on pull request #57** (the head with the fix wave and the restored `signup-*` baselines). Passed: the API e2e
suite against Postgres (the three tenancy tests and the welcome-email cases included); lint, typecheck and unit tests; the
production build; the production images; the fresh clone; the upgrade from the release; gitleaks. Browser e2e: 175
passed, 4 failed, exactly the four `item-card-*` baselines that were still deleted. The `gate` check failed on those four
only.

**The baselines.** The four `signup-*` baselines came from run 1's `visual-snapshots` artifact and the four `item-card-*`
from run 2's, each opened and checked per `docs/runbooks/visual-baselines.md`. In run 1's item-card shots the "Average
cost" label and value sat lower than "Quantity" and "Value" (the help-tip button made that label row taller); the fix
wave corrected it, and run 2's shots show the three labels on one line and the three values on one line, in English and
Arabic, on the desktop and the phone.

The run on the final head is recorded in the pull request, not here.
