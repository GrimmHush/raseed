# Handover for the next agent

Written 2026-12-04, after M4b (PR #6) and M5 (PR #7) merged to master; updated at the end of M6
(PR #8, merged), at the end of M7 (PR #9, merged as c409355), and on 2026-12-10 after M8 and the
first Railway deploy; on 2026-12-11 after M9 went live; on 2026-12-12 after M11 went live; and on 2026-12-13 at the end of the M12 build (branch only). Read this file first. The
specification is `HANDOVER.md`: it is binding, and everything below explains how we have worked
from it.

## 1. Where the build stands (updated 2026-12-18: M14 to M20 RELEASED)

> **Update 2026-12-25:**
> - **`release-2026-12-24.3` = master `104ca2bb`** is what runs: PR #78 (D-211), #79 (D-212), #80 (M30, D-213), #81 (M32, D-214:
>   the product is Raseed Stock) and #82 (D-215). `release-2026-12-24.2` put only the API and the payment page live: after a
>   release, read the deploy status of the API, the payment page AND the web.
> - **M33, PR #83, goes out as `release-2026-12-25`** (check the tag; D-216, `docs/M33-CLOSEOUT.md`): moving between screens, and the login, signup,
>   side panel, account menu and dashboard reworked. No migration, no API change. The guide and
>   manual pictures were retaken with it.
> - **M34, all four steps** (D-217 to D-222, `docs/M34-CLOSEOUT.md`), PR #85 to #90: live as `release-2026-12-25.2` = master `bdacc82a`.
> - **M35** (D-223 to D-227, `docs/M35-CLOSEOUT.md`), PR #91 to #95: live as `release-2026-12-26` = master `90d641fe`.
>   Then PR #96 to #98 (D-228, D-229: the longer walkthrough, and when a plan change starts), live as `release-2026-12-26.2` = master `150216d4`. Billing options
>   always shown, monthly/annual switch, urgent alerts, install card, walkthrough, dark mode. Colours are now in
>   `apps/web/palette.ts`. One migration, expand-only. Owed before the Paddle go-live: one real switch each way in test mode.
> - **M36** (D-234, `docs/M36-CLOSEOUT.md`), PR #104: live as `release-2026-12-27.2`. **M37** (D-235, `docs/M37-CLOSEOUT.md`), PR #105: live as
>   `release-2027-01-01` = master `ac94b0db`. One migration, expand-only.
> - **M38** (D-237 to D-244, `docs/M38-CLOSEOUT.md`), PR #109 to #115, stacked: built, not merged, not released. Ten feature gaps. Three migrations,
>   expand-only. Before any new index on `movements`, read D-241.
>
> **Update 2026-12-23 (Paddle is live in TEST mode; supersedes the notes below where they differ):**
> - **`release-2026-12-24` = master `b5560f6d`** is what runs: the Paddle go-live list (D-209) and M29 (D-210), no
>   migration. `release-2026-12-23.5` (`83a25082`) before it: the failed-renewal email and the undo fix (D-208). `release-2026-12-23.4` (`c07d9963`) before it: the payment address's front page (D-207). `release-2026-12-23.3` (`8adb55cf`) came before it: Paystack removed (D-205) and M28 (D-206), no migration.
>   `release-2026-12-23.2` (`0dba8da6`) came before it, and followed `release-2026-12-22.3` (`0c530367`: records,
>   Paystack's refusal cause, D-200), `release-2026-12-22.4` (`ec156375`: `/privacy` and `/refunds`) and
>   `release-2026-12-23` (`2cbc52ca`: PR #68, M31, two migrations). PR #69 (D-204) is the difference between those two.
> - **Payments go through Paddle** (`PAYMENT_PROVIDER=paddle`, `PADDLE_ENV=sandbox`; D-201 to D-204): no real money moves.
>   Going live is the owner's, not before early January 2027 (the owner, 2026-12-23): `docs/runbooks/paddle-go-live.md`,
>   which also ends the test subscriptions and the access they gave first (D-209).
> - **A sixth Railway service, `pay`**, serves the checkout page at `pay.raseedstock.com` (`docs/DEPLOY-RAILWAY.md` §4).
> - **There are no customers yet** (the owner, 2026-12-23): no step needs to protect existing ones.
> - **Terms version 2026-12-23 is published** (selling through Paddle), effective 2027-01-23. Version 2026-12-22 came before it.
> - **Paddle refused `pay.raseedstock.com`** on 2026-12-23 because its front page was a 404; it has had one since
>   `release-2026-12-23.4` (D-207), and Paddle has approved it and `raseedstock.com`.
> - **Paystack is removed** (D-205). The KES invoices, payments and refunds it made stay readable; a bank payment is still
>   entered by hand in the console.
> - **M28 is released** (D-206): busy states, `Money`/`Quantity`, the release guard, the large-table check, the
>   `screens` workflow. A new migration on a large table needs a `-- Large table: <reason>` line (`docs/OPERATIONS.md` §4).
> - **M29 is released** (D-210): the keyboard walk of every screen, smaller list answers, and stock figures on the
>   Items page for storekeepers and accountants, who were refused them. A list answer carries what its screen shows: a new
>   column needs its field added to the server's select and the shared schema.
> - **To stop Paddle**, never start with the variable: `docs/runbooks/paddle-stop.md`.
> - **Owed:** the rest of the "M31 checks" in `docs/runbooks/release-qa.md` (each says what is done; the declined
>   renewal ends on 2026-12-28); the USD 155 setup
>   fee, which waits for Paddle's answer on its tax category.
>
> **Update 2026-12-22 (two releases; supersedes the notes below where they differ):**
> - **`release-2026-12-22` = master `2a4cbd25`**, pushed about 05:12 UTC (08:12 Nairobi) on the owner's "merge and
>   release": M27 (PR #61, D-198), PR #59 (Paystack's own refusal reason in the log) and the third checklist audit
>   (PR #60). One migration, `20261223100000_m27_notice_kinds` (widens `billing_notices_kind_check`). After it: the
>   `api` container `1ada10b468b8` serving from 05:14 UTC, `/api/health/ready` 200 throughout, no error-level log line;
>   `web` rebuilt at 05:13 UTC with the WhatsApp number in the bundle.
> - **`release-2026-12-22.2` = master `28214d8f`**, about 05:30 UTC: PR #62, the legal texts (D-199). No migration. The
>   web Terms page has its three parts and the signup form links the Privacy Policy (seen in the Signup chunk). The
>   Terms flow stays dormant until the owner runs `legal:publish` (material, effective date at least 31 days after the
>   run day; `docs/legal/publish/2026-12-22/README.md`).
> - **The owner's decision, 2026-12-22:** skip the pre-release `pg_dump` and the migration rehearsal ("we are not live
>   yet") and release outside the 19:00 to 07:00 Nairobi quiet window. The newest copy of production was the 00:30 UTC
>   scheduled offsite backup. Logged in `docs/runbooks/release-rehearsal.md` (Log) as not run.
> - **Release notes and SBOMs:** `pnpm release:notes release-2026-12-20` (to master `28214d8f`; no "Unlabelled", no
>   "Breaking") and the SBOMs of CI run 50972616428 (PR #62's final green run) are in `out/releases/release-2026-12-22/`.
> - **CI flakes for M28** (added to the M28 item of `docs/raseed-checklists/00-AUDIT-2026-12-22.md`): on run
>   50972616428 the JIT-forced leg of `apps/api/test/sync-reference.e2e-spec.ts` measured 1,094 and 1,178 ms against
>   its 1,000 ms budget while the real snapshot stayed about 100 ms (95 to 1,178 ms across recent runs on identical
>   code); attempt 3 passed. The browser test "a session replaced while offline keeps the outbox, and it syncs after
>   signing in again" (`e2e/m5-offline.spec.ts:744`) failed once with a 401 and passed on rerun.
> - **Owed to the owner:** the "M27 checks" in `docs/runbooks/release-qa.md` (the CHECK lists `MAINTENANCE` and
>   `PAYMENT_FAILED` on production; an invite email and its set-password link, and a phone-only user with no email; the
>   maintenance email on a staging copy or a real window, never a test window on production; a failed M-Pesa payment
>   on Paystack test mode and the managers' email; the WhatsApp number, hours and reply line in both languages, with
>   `VITE_SUPPORT_WHATSAPP` unset or `254795029950`; `/help/whats-new` with the M27 entries), the M25 and M26 checks
>   still open from the 2026-12-20 release, items 25 to 27 on real devices, `legal:publish`, and Paystack live.
> - Checklist 21 "Support hours and response-time commitment published" is ticked (D-198). The upgrade fixture is on
>   the new release schema (58 migrations; a `PAYMENT_FAILED` and a `MAINTENANCE` notice added).
>
> **Update 2026-12-22 (M27 built):** M27 (the owner's answers of
> 2026-12-22) is built on branch `m27-owner-answers`, pull request #61, not merged, not released; both wait for the
> owner's word. Record: `docs/M27-CLOSEOUT.md`; decision D-198; plan `docs/superpowers/plans/2026-12-22-m27-owner-answers.md`.
> - **Settled by the owner:** the setup price (KES 20,000 or the dollar equivalent), the quiet window (19:00 to 07:00
>   Nairobi), the native Arabic read of M26 (passed), WhatsApp +254 795 029 950, hours Monday to Friday 08:00 to 17:00 Nairobi with a reply within one
>   business day, the M27 Arabic approved, and D-196's open items (M25) accepted as recommended.
> - **What it built:** an invite email with a 72-hour set-password link for a user created with an email; a maintenance
>   email to every active user with an email, once per window; a payment-failed email to the managers, once per failed
>   attempt; the WhatsApp number and hours in Help & support and on the landing page.
> - **One migration (expand-only):** `20261223100000_m27_notice_kinds` widens `billing_notices_kind_check`.
>   `docs/API-CHANGELOG.md` "M27": additive, `CLIENT_LEVEL` stays 2.
> - **Easy to break:** see §4, "Owner's answers (M27, D-198)". Setting a maintenance window now emails every user.
> - **Open for the owner** (`docs/M27-CLOSEOUT.md` "Owed to you"): Paystack live; merge and release, with the
>   release-qa "M27 checks". The setup allowance is answered: one walkthrough and one round of corrections.
>
> **Update 2026-12-20 (release; supersedes the notes below where they differ):** **Released 2026-12-20 at about 09:22
> UTC** (the owner's "merge", then "release"): pull request #57 (M26) merged, `release` moved by fast-forward from the
> 2026-12-19 release to master and is tagged `release-2026-12-20`. It carries M25 (pull request #56) and M26, with three
> migrations: `20261221100000_m25_drop_docno_search_indexes`, `20261222100000_m26_signup_source` and
> `20261222110000_m26_sync_outcomes`. Before the push: a dump of production, the rehearsal on a copy of it
> (`docs/runbooks/release-rehearsal.md`, Log: each migration about 10 ms, no lock wait), the release notes and the
> SBOMs (`out/releases/release-2026-12-20/`). After it: `api` and `web` deployed, `/api/health/ready` 200, the three
> columns present and the two indexes gone on production, `/help` served with `X-Robots-Tag: noindex` and absent from
> the sitemap. **Not done, owed to the owner:** the manual checks under "M25 checks" and "M26 checks" in
> `docs/runbooks/release-qa.md` (sign-in, search, a signup with a source, the welcome email, a maintenance window, a
> phone offline across the deploy, the first Paystack payment) and items 25 to 27 on real devices. The upgrade fixture
> is updated for this release.
>
> **Update 2026-12-20 (M26 built):** M26 (help and growth) is built on branch `m26-help-and-growth`, pull request #57.
> M26 is built and reviewed (ten task reviews, one whole-branch review, one fix wave, one scoped re-review), on pull
> request #57, not merged, not released; merge and release wait for the owner's word. CI runs 1 and 2 and the review
> results are in `docs/M26-CLOSEOUT.md` "Verification"; the run on the final head is recorded in the pull request. Record: `docs/M26-CLOSEOUT.md`; decision D-197;
> plan `docs/superpowers/plans/2026-12-20-m26-help-and-growth.md`. M25 (pull request #56) is merged, still unreleased.
> - **What it built:** a public, not indexed help centre (`/help`, ten articles in both languages, search); `HelpTip`
>   on average cost, price pending and in transit; a hand-written What's new article; a welcome email to the signup
>   owner after verification; an optional signup source and the sync applied/rejected counts with an issue rate on the
>   platform Metrics page; a planned-maintenance notice (two API variables, `maintenance` on `GET /me`, a banner for
>   every signed-in user); the `maintenance-window` and `setup-service` runbooks. No invite or payment-failed email
>   (ruled out, D-197).
> - **The migrations (both expand-only):** `20261222100000_m26_signup_source` and `20261222110000_m26_sync_outcomes`.
>   `docs/API-CHANGELOG.md` "M26": additive, `CLIENT_LEVEL` stays 2, `GET /legal/status` untouched.
> - **Release the API first, then the web** (`docs/DEPLOY-RAILWAY.md` section 5): the metrics week schema is strict but
>   binds only the API's output; the console never parses it and reads the M26 keys defensively.
> - **Baselines:** all 28 screenshot baselines are present again; the `signup-*` and `item-card-*` ones were restored from
>   CI's `visual-snapshots` artifacts and checked by eye (`docs/runbooks/visual-baselines.md`).
> - **Easy to break:** see §4, "Help and growth (M26, D-197)".
> - **Open for the owner** (`docs/M26-CLOSEOUT.md` "Owed to you"): the setup service's price and time allowance; the
>   quiet-window hours; a native read of the Arabic articles; merge and release, with the release-qa "M26 checks".

> **Update 2026-12-20 (M25 built):** M25 (CI and quality) is built on branch `m25-ci-and-quality`, pull request #56.
> The final whole-branch review is done (one Important, the device-made ids, fixed and re-reviewed) and CI run
> 50578520918 was green. Not merged, not released: pull request #56 waits for the owner's word on merge and release. Record: `docs/M25-CLOSEOUT.md`; decision
> D-196; plan `docs/superpowers/plans/2026-12-19-m25-ci-and-quality.md`. **Next: M26, help and growth** (D-190 part 4).
> - **What it built:** zod 4.6.7 (the audit ignore list is empty), jitless, with `{ abort: true }` before transforms;
>   the initial-JS budget 210 KB (D-196, amending D-098); knip in `pnpm lint`; `pnpm release:notes`; an SPDX SBOM per
>   production image; the `fresh-clone` job; the `mobile` Playwright project with a storekeeper flow and a
>   layout-shift check; screenshot comparison of seven key screens (`e2e/visual.spec.ts`, 28 images); a CI check that
>   every GET route has an EXPLAIN entry; `valuation:recompute` finding a stale stored movement cost; the upgrade
>   fixture on the 2026-12-19 release. It pays the 2026-12-19 release's two "owed now" code items (the fixture, the
>   M23-b `docNo` fix).
> - **The migration:** `20261221100000_m25_drop_docno_search_indexes` drops the two M23-b `docNo` indexes. It is
>   contract-only on indexes no code names (under RLS no query used them, D-195), so the previous release's API runs
>   on it. No API, screen or error-code change.
> - **CI:** the 28 screenshot baselines are committed (`e2e/visual.spec.ts-snapshots/`, from CI run 50561788055) and
>   matched in run 50578520918, every job green there. Layout shift on the phone project measured 0 in all four cases
>   (run 50561788055; limit 0.1; lab figures). Run 50561788055 also found a third zod 4 regression (provider
>   integers past 2^53, fixed with `wholeNumber()`) and an M24 test's time-of-day trap (fixed); the final review found
>   the fifth (device-made ids, fixed). `docs/M25-CLOSEOUT.md` "CI evidence" and "The final review".
> - **Easy to break:** see §4, "CI and quality (M25, D-196)".
> - **Open for the owner** (`docs/M25-CLOSEOUT.md` "Owed to you"): the 210 KB budget; the Lighthouse job D-190 part 4
>   lists (not built, not closed); the zod 4 move as a whole (five defects; keep or revert); merge and release, with
>   the release-qa "M25 checks"; SBOM artifacts public while the repository is; `express` unlisted in `apps/api`.

> **Update 2026-12-19 (release; supersedes the notes below where they differ):** **Released 2026-12-19 at about 14:05
> UTC** (the owner's "merge this then release", after "do the 3 steps first"): `release` moved by fast-forward from the
> 2026-12-18 release to master and is tagged `release-2026-12-19`. It carries M21, M22, M23, M23-b, D-194 and M24 (pull
> requests #53 and #54 merged the same day), with four migrations: `20261219100000_m23b_docno_search`,
> `20261220100000_m24_fk_indexes`, `20261220110000_m24_ledger_checkpoints` and `20261220120000_m24_explain_indexes`.
> Before the push: a pre-release dump, the rehearsal (`docs/runbooks/release-rehearsal.md`, Log) and
> `scripts/staging-smoke.sh` all passed. After it: `/api/health` answered ok throughout and the new API was serving
> about two minutes later. **Owed now that `release` moved:** rewrite the upgrade fixture against the new release schema
> (`docs/runbooks/release-qa.md` §A, "Gates", item 1); the owner's real-phone search pass; setting
> `DB_CONN_ALERT_PCT` on the `backup` service; and the items in `docs/M24-CLOSEOUT.md` "Owed to you" and "Deferred".
>
> **Update 2026-12-19 (M24 built):** M24 (database and ledger) is built on branch `m24-database-and-ledger`, draft
> pull request #53. Not merged, not released; CI has not yet covered Tasks 5 to 8. Record: `docs/M24-CLOSEOUT.md`;
> decision D-195; plan `docs/superpowers/plans/2026-12-19-m24-database-and-ledger.md`.
> - **What it built:** an index for every foreign key, with a catalog guard (`test/fk-indexes.e2e-spec.ts`); the payment
>   outcomes as one table (`packages/shared/src/payment-transitions.ts`); ledger checkpoints (`ledger_checkpoints`, one
>   every 256 contributing rows), so a save replays only from the affected row and the item card reads checkpoints
>   instead of replaying the ledger; reconcile checks checkpoints; a connections check on the `db-size` heartbeat
>   (`DB_CONN_ALERT_PCT`); EXPLAIN coverage of every GET route in the perf spec; the capacity estimate
>   (`docs/INFRASTRUCTURE.md` §5).
> - **Migrations (all expand-only):** `20261220100000_m24_fk_indexes`, `20261220110000_m24_ledger_checkpoints`,
>   `20261220120000_m24_explain_indexes`. No API response, screen or error code changed.
> - **Line 47 is not met:** the first save onto a 10k ledger loaded by SQL and never valued takes about 1.1 s; amended,
>   no queue (D-195).
> - **Easy to break:** see §4, "Ledger checkpoints".
> - **A correction to the M23-b block below:** under RLS its two `docNo` indexes are not used for the match (D-195,
>   and the update note under D-193). The fix is owed in `docs/M24-CLOSEOUT.md`.
> - **Open for the owner:** the capacity estimate's five blanks, `DB_CONN_ALERT_PCT=80` on `backup`, and the
>   release-qa "M24 checks".

> **Update 2026-12-19 (M23-b merged):** M23-b (global search) is merged into `master` (pull request #51). It is not
> released. Record: `docs/M23B-CLOSEOUT.md`; decision D-193; plan
> `docs/superpowers/plans/2026-12-19-m23b-global-search.md`.
> - **What it built:** a search button in the top bar for MANAGEMENT and STORES_MANAGER, opening a dialog that finds
>   items (code or name, through the Arabic fold), transfers and movements (the start of the document number). Five a
>   group; online only. A pick opens the item card, the transfer, or the item card on the movement's project and day.
> - **The API:** one new route, `GET /search?q=` (`apps/api/src/search/`; `docs/API-CHANGELOG.md` "M23-b"). Additive:
>   no new error code, no new dependency, `CLIENT_LEVEL` stays 2.
> - **The migration:** `20261219100000_m23b_docno_search` adds two partial indexes on `lower("docNo")`
>   (`transfers_companyId_docNo_search_idx`, `movements_companyId_docNo_search_idx`). It only adds indexes, so it is
>   expand-only and either deploy order is safe. It is plain `CREATE INDEX IF NOT EXISTS`, which blocks writes to
>   `movements` while it builds (`docs/runbooks/release-qa.md` "M23-b checks").
> - **Easy to break:**
>   - The two queries on `docNo` repeat `"docNo" IS NOT NULL AND lower("docNo") LIKE …` and a lower-cased pattern, so
>     the partial indexes can serve them. Change the predicate and the planner stops using them. **Correction (D-195):**
>     as `raseed_app` under RLS they cannot serve the match (`lower` and `textlike` are not leakproof); the fix is owed.
>     Raw SQL in the service states `"companyId"` itself, because the tenancy extension does not rewrite raw SQL.
>   - `like.ts` escapes `\`, `%` and `_` after any folding; a term with one of them must stay literal.
>   - The search box is `type="text"`, not `type="search"`: Chromium's search box eats an Escape to clear its text, and
>     the dialog's two-step Escape (list, then dialog) would become three presses.
>   - The dialog is a static import in `AppShell` (D-193 ruling 1), and the button's role gate must stay equal to the
>     route's `@Roles`.
> - **Open for the owner:** the release checks and the `EXPLAIN` of the two queries; the Arabic copy; and the Arabic read of
>   D-194's one phrase. The two notes queued for M23-b are answered and fixed in D-194.

> **Update 2026-12-19 (M23 built):** M23 (tables and lists) is built on branch `m23-tables-and-lists`, pull request #50.
> It merged to `master` on 2026-12-19; it is not released. Record: `docs/M23-CLOSEOUT.md`; decision D-192.
> - **What it built:** sorting with `aria-sort` on flat reports and the plan; sticky headers inside a bounded box; cards
>   below `sm` for assets, the audit log, the plan, the item card ledger and import history; filters remembered per
>   user per screen, shown as chips; date presets and a dashboard movers range; import-history paging; and a bottom
>   navigation bar below `lg`. It also pays M22's four debts.
> - **The API:** two additive, opt-in changes (`GET /dashboard?from=&to=`, `GET /imports?limit=&cursor=`;
>   `docs/API-CHANGELOG.md`). No migration, no new route, no new error code.
> - **Still to build:** global search moved to **M23-b** (D-192 ruling 3: a new route and a migration); built, see the
>   M23-b block above.
> - **Easy to break:**
>   - `usePersistedFilters` (`components/usePersistedFilters.ts`) takes module-constant keys. It never stores dates, a
>     link always beats a stored filter, and offline it is off.
>   - A stacked table needs explicit ARIA roles and the `STACK_*` classes. Its header row is not displayed below `sm`
>     (`STACK_THEAD`), so every card cell must name itself, and e2e at phone widths cannot find its column headers or
>     header row by role.
>   - Below `lg`, anything fixed at the foot of the screen must clear `var(--bottom-nav)` (`index.css`), and nothing
>     there may move with focus (D-192 ruling 2).
>   - `e2e/a11y.spec.ts` `outOfView()` excuses text under `.bottom-nav` by its rectangle only.
> - **Open for the owner:** the Safari post-submit blur shift (D-192 item 14), and the screen-reader pass on the cards
>   (checklist 02's card line is ticked on code since the final review's fix wave).

> **Update 2026-12-19 (M22 merged):** M22 merged to `master` on 2026-12-19 (PR #49), not released. M23 (tables and
> lists) is under way on branch `m23-tables-and-lists`; plan `docs/superpowers/plans/2026-12-19-m23-tables-and-lists.md`.
>
> **Update 2026-12-18 (M22 built):** M22 (forms and actions: required marks in text, an error summary, blur validation on
> the long forms, a leave guard on a data router, confirmations that say what happens, skeletons, parallel reads, the
> shell hold for CLS, an Arabic manifest, fonts by `unicode-range`, the currency label by direction) is built on
> branch `m22-forms-and-actions`, merged 2026-12-19 (PR #49); not released. Record: `docs/M22-CLOSEOUT.md`, decision D-191. Web only: no
> migration, no API change. Open for the owner: whether a memoised scan satisfies checklist 03 "Indexed lookups" (D-191
> item 11). Easy to break: the router is a data router (`createBrowserRouter`), so a form that navigates after saving
> calls `allowLeave()` first (`pwa/unsavedChanges.tsx`), and `NeedsConnection` stays a lazy chunk (the initial JS budget), loaded with `clearsFlag: false`
> because it is not a route (D-191 item 12). Three checklist lines were unticked at the final review and are owed to M23
> (D-191 item 13).

> **Update 2026-12-18 (M21 merged):** M21 (a UX pass inside the design kit: alert tiers, stock on the item list, one place
> for every movement, signed-out pages that apply a waiting update) is merged to `master` (PR #46); not released.
> The second checklist audit is `docs/raseed-checklists/00-AUDIT-2026-12-18.md`.
> Record: `docs/M21-CLOSEOUT.md`, decision D-189. Web only: no migration, no API change.

> **Update 2026-12-18 (release; supersedes everything below where they differ):** **Released 2026-12-18 at about 10:00 UTC** (the owner's "merge it and release"): `release` moved from `bccc4f98` (M13, tag `release-2026-12-13`) to `a0d8dad3` (M14 to M20, tag `release-2026-12-18`).
> Checked after the deploy: the 20 migrations and the seed, health 200, refresh without a cookie 401, http to https, `www` 301,
> noindex on app paths only, the status link in the web bundle, only the baseline plan-price rows, the Better Stack monitors up,
> and the API's logs in the `raseed-api` source. Still owed: `docs/runbooks/release-qa.md` items 21 to 24 and the upgrade fixture.

> **Update 2026-12-18 (M20 built; supersedes the "M20 candidate" bullet below):**
> - **M20 (API log shipping to Better Stack Logs, and the M19 carries) is built on `m20-log-shipping-and-carries`;
>   not pushed, not released.** Plan: `docs/superpowers/plans/2026-12-18-m20-log-shipping-and-carries.md`. Record:
>   `docs/M20-CLOSEOUT.md`, decision D-188 (and a dated update to D-180). No migration.
> - **Log shipping** is `apps/api/src/common/logging/log-shipper.ts`, on only when `BETTERSTACK_LOGS_URL` and
>   `BETTERSTACK_LOGS_TOKEN` are both set (optional; the API boots without them). It drops, never retries, and its
>   own warning goes to stderr, never back through the logger. The platform sign-in "password accepted" and "signed in"
>   log lines no longer carry `ip` (D-188). Sentry's fetch integration ignores the shipper URL.
> - **Owed to the owner** (close-out "Owed to you"): the DPA was accepted by the owner on 2026-12-18; after the M14 to M20 release,
>   checklist 16 line 16 is ticked with the date once the boot line is seen in the source. **2026-12-18:** Better Stack
>   refused `europe` (the account offers only the US); the owner chose the US region. Source `raseed-api` exists
>   (`us_west`, 3 days' retention), and its two variables are set on Railway `api` with `--skip-deploys`, so nothing
>   ships until the release (production runs M13, which has no shipper). The IP gap is accepted (D-188).
> - M19 is merged (PR #40), as the update below says.

> **Update 2026-12-18 (M19 merged; supersedes everything below where they differ):**
> - **M19 (checklists 23 and 24, the M18 carry list, the open `[v1]` sweep) is merged to master (PR #40); not
>   released.** Plan: `docs/superpowers/plans/2026-12-18-m19-checklists-23-24.md`. Record: `docs/M19-CLOSEOUT.md`,
>   decisions D-177 to D-187. The owner answered every pending question on 2026-12-18 (close-out "Owed to you" §1,
>   "Answered by the owner"), the two `CLAUDE.md` lines included.
>   - **The two Docker release gates passed on master on 2026-12-18:** `bash scripts/ops-job-test.sh` (exit 0, with the
>     `jobs-sweepfail`, `jobs-termsfail` and `jobs-metricsfail` cases) and `bash scripts/staging-smoke.sh` (exit 0,
>     its indexing section included). Results: close-out §6.
>   - **The installed-app check is done:** the owner's installed app is on `raseedstock.com` (the apex), so the `www`
>     redirect is safe.
>   - **Still to do before the release:** the gates from `docs/M18-CLOSEOUT.md` §6 and `docs/runbooks/release-qa.md`:
>     the release rehearsal, the `release-2026-12-13` tag push, and the M14 to M17 Railway settings.
>   - **M20 candidate (a code task): the log drain (checklist 16, line 16-17).** Railway has no log-drain setting, so
>     the API sends its logs straight to Better Stack Logs over HTTPS, with a source token in an env var on the Railway
>     `api` service (a new row in `docs/INFRASTRUCTURE.md`, pinned by `env-doc.test.ts`). The owner creates the Better
>     Stack source and pastes the token. This replaces "the owner sets up the drain after the release".
> - **What changed for agents:**
>   - One origin for search (D-177): Caddy sends `X-Robots-Tag: noindex` on every non-landing path and every non-apex
>     host. The indexable list lives in `apps/web/src/seo/site.ts` and is mirrored in the Caddyfile, `sitemap.xml` and
>     `scripts/ci/web-image-smoke.sh`; change all four together. The owner confirmed it (Q-origin: yes, 2026-12-18);
>     the `www` 301 to the apex stays.
>   - `/ar` is the Arabic landing (D-178); `billing:override` is the operator's trial, plan and period tool (D-180,
>     `docs/runbooks/subscription-override.md`).
>   - New platform audit actions go through `recordPlatformAuditStrict` when an operator CLI must not succeed silently
>     (D-181); the exports write the row before stdout.
>   - The offline store is reached only through `src/offline` (lint guard, D-182).
>   - `db:migrate` is gone; `db:reset` runs `migrate deploy` behind a local-only guard (D-183). A new env key needs a
>     row in `docs/INFRASTRUCTURE.md` (pinned by `env-doc.test.ts`).
>   - Recurring operations: `docs/operations-calendar.md` (D-185). Editing it, or `docs/INFRASTRUCTURE.md`, is a code
>     change for CI (`TEST_READ_DOCS`).
> - **Release gates M19 adds:** `bash scripts/ops-job-test.sh` and `bash scripts/staging-smoke.sh` with Docker up (not
>   run during M19; both passed on master 2026-12-18); see release-qa "M19 checks". M19 adds no migration.
> - **CI:** 4 of the 8-run budget used with CP5; CP1 red (the `check-sw` denylist), CP2+3 and CP4 green.

> **Update 2026-12-18 (M18 merged; supersedes everything below where they differ):**
> - **M18 (checklists 19–22 and the M17 carry list) is merged** (PR #38, merge commit `ed38db27` on master, CI run
>   50201108966 green) and **not released**. Plan: `docs/superpowers/plans/2026-12-17-m18-checklists-19-22.md`. Record:
>   `docs/M18-CLOSEOUT.md`, decisions D-163 to D-176. Its "Owed to you" list is the owner's queue.
> - **M17 (PR #35) and M17b plus M17c (PR #36) are merged**, after M14 to M16. Nothing after M13 is released.
> - **History was rewritten on 2026-12-17** to remove the pilot originals (D-163; Task 0, PR #37). Every SHA quoted in
>   older docs is stale.
>   - master is `24d1f37` after the rewrite.
>   - `release` is `bccc4f9`: M13, force-pushed and redeployed on the owner's word, the same tree minus `docs/source/`.
>   - No release tag exists yet. `release-2026-12-13` is pushed once, before the next release.
> - **The repository is public by the owner's choice,** because Actions would not run on the private repository with
>   the account's failed payment. The owner makes it private again when the work is done.
> - **CI** (`ci.yml`) runs on every pull request (D-165).
>   - Only a pull request whose whole diff is docs runs `changes` and `gate` alone, in about 2 minutes. `changes`
>     diffs the PR's base against its merge commit, so a docs-only push to a PR that already holds code (PR #38's
>     close-out, CP8) is a full run.
>   - A code change runs everything: about 15 minutes elapsed, about 30 billable minutes across the jobs. A
>     migration change adds `upgrade`.
>   - Read the `gate` check (`docs/OPERATIONS.md` §8).
> - **Next:** the owner's items in `docs/M18-CLOSEOUT.md`, then the M14 to M18 release, on the owner's word and only
>   after the release rehearsal, the `ops-job-test` re-run and the `release-2026-12-13` tag push. Checklists 23 and 24 are not started.

> **Update 2026-12-16 (M17 started):** M17 is in progress on branch `m17-carryover`; plan
> `docs/superpowers/plans/2026-12-16-m17-carryover.md`. The owner's answers O1–O4: cancellation at the end of the paid
> period; a terms-change flow built dormant; the VAT line on pricing, Billing, the invoice PDF and the receipt; and
> de-identification that clears only text the person wrote. The `plans` DROP COLUMN is not on this branch (M17-b).
> M17 lands as an open PR; it is not merged or released without the owner's word.

> **Update 2026-12-16 (supersedes everything below where they differ):** M16 is merged to master (PR #33, `fe85c27`)
> and, like M14 and M15, **not released** (`release` = `cd8a4fe`, M13). Its record is `docs/M16-CLOSEOUT.md`
> (D-133 to D-147). The stacked release prerequisites for M14 to M16 are one ordered list in
> `docs/runbooks/release-qa.md`. **M17** is next: the D-146 and D-147 builds, the `plans` price-column DROP (in a
> release after an M16 container is live, never with it) and the carried list in the close-out's "M17" section.

> **Update 2026-12-15 (supersedes everything below where they differ):** M15 is merged to master (PR #32, `2013021`)
> and, like M14, **not released** (`release` = `cd8a4fe`, M13). The release prerequisites for both are in
> `docs/M14-CLOSEOUT.md` and `docs/M15-CLOSEOUT.md` ("Owed to you"). **M16 (checklists 15–18: privacy and legal,
> observability, backups and DR, testing; plus the M15 close-out's "M16" carry-over) is in progress on branch
> `m16-checklists-15-18`.** The plan is `docs/superpowers/plans/2026-12-15-m16-checklists-15-18.md`, with the owner's
> answers O1–O4 (retention windows, acceptance plumbing off until counsel, pilot names pseudonymised, user erasure by
> de-identification) and the controller rulings M16-a to M16-r in its header. **Release order matters:** M16 makes the
> `plans` price columns nullable and stops reading them, and the columns are dropped only in a release after an M16+
> container is live (ruling M16-a). The synthetic tenant's trial lapses about **2026-12-18**; its heartbeat should stay
> up after that. M16 lands as an open PR; it is not merged or released without the owner's word.

> **Update 2026-12-14 (supersedes everything below where they differ):** M14 is merged to master (PR #29, `d95af8f`)
> and **not released** (`release` = `cd8a4fe`, M13). Before releasing M14 the owner must set `TENANT_MFA_KEY` on the
> Railway `api` service and raise `AUTH_DATABASE_URL`'s `connection_limit` from 5 to 10 (`docs/M14-CLOSEOUT.md`, "Owed to
> you"). **M15 (checklists 11–14: data integrity, API design, billing, imports/exports/reports) is in progress on branch
> `m15-checklists-11-14`**; plan `docs/superpowers/plans/2026-12-14-m15-checklists-11-14.md`, with the owner's rulings
> O1–O8 in its header. M15 is left as an open PR.

> **Update 2026-12-13 (night, supersedes everything below where they differ):** M13 is merged (PR #28, `cd8a4fe`) and
> **released** (`release` = `cd8a4fe`; migration `20261213100000_m13_indexes` applied; the production role timeouts and
> `log_min_duration_statement` are set). **M14 (checklists 08–10: authentication, authorization, application security)
> is in progress on branch `m14-checklists-08-10`**; plan `docs/superpowers/plans/2026-12-13-m14-checklists-08-10.md`, with
> the owner's rulings O1–O7 in its header. The owner asked for M15 (checklists 11–14) straight after; its rulings are in
> the agent memory and will go in the M15 plan header. M14 adds `TENANT_MFA_KEY`, which must be set on Railway before
> M14 is released.

> **Update 2026-12-13 (supersedes the text below where they differ):** M12 is merged (PR #27, `31ee2ab`) and **released**
> (`release` = `31ee2ab`; migration `20261212120000_m12_search_fold` applied; the R20 check passed on production). Only the
> owner's R25 copy review is still owed. **M13 (checklists 04–07: backend performance, devices and PWA, i18n, offline):
> tasks 1 to 10, the final whole-branch review and its fix wave are complete on branch `m13-checklists-04-07`; the final
> gate passed at `8d4147e`; the PR is open and awaits the owner. Nothing is merged or released.** Plan `docs/superpowers/plans/2026-12-13-m13-checklists-04-07.md`; record `docs/M13-CLOSEOUT.md`
> (complete); decisions D-101 to D-105. What M13 owes
> the owner is in that close-out: the production role SQL (`docs/DEPLOY-RAILWAY.md` §2), real-device checks, a native
> Arabic read, and two decisions (the install prompt for read-only users, `clearEngaged` at sign-out).

**In short:** M0 to M11 are merged and LIVE. master = release = `dd4c40b` ("Merge M11 ...", PR #22). **M12 (checklists 01 to
03: UX, accessibility, frontend performance) is built on branch `m12-ux-a11y-perf`, NOT merged and NOT released**; its record
is `docs/M12-CLOSEOUT.md` (see "M12" below). The final review approved it with fixes and the fix wave is done; the
controller's final gate comes next, then the PR.

- **Merged to master:** M0 to M8 (see `docs/M8-CLOSEOUT.md`), and **M9, the ship blockers** (audit gaps
  2–6; PR #16, merge `6c8511f`; record `docs/M9-CLOSEOUT.md`, D-078 to D-084). Then PR #17 (the Sentry
  token no longer printed in the web build log) and PR #18 (runbooks for the live setup, D-084 decided).
  master is `4877833`.
- **LIVE on Railway at https://raseedstock.com.** Project `raseed`, region Amsterdam, five services:

  | Service | What | Deploys |
  |---|---|---|
  | `Postgres` | Postgres 16 (volume `postgres-volume-trqm`) | image |
  | `api` | NestJS, `6c8511f` | on push to `release` |
  | `web` | Caddy + PWA, `2d6d15a` | on push to `release` |
  | `backup` | ops image, `/ops/backup.sh`, cron `30 */6 * * *` UTC | on push to `release` |
  | `synthetic` | ops image, `/ops/synthetic.sh`, cron `*/15 * * * *` | on push to `release` |

  - **A release is `git push origin origin/master:release`** (fast-forward only, `docs/OPERATIONS.md` §8).
    **Auto-deploy from `release` is CONFIRMED** (2026-12-11, `2d6d15a`: `web` built on the push, `api` was
    skipped by its watch patterns). It needed the Railway GitHub app to be given access to the repo; before
    that no push had ever deployed. Fallback: `railway api 'mutation { serviceInstanceDeployV2(serviceId,
    environmentId, commitSha) }'`.
  - **Watch patterns:** `api` includes `docker/**`, so a release that touches `docker/ops` rebuilds `api`
    too, not only the cron services. master `4877833` is NOT yet released (only comments in
    `docker/ops` and docs changed since `2d6d15a`; harmless to release, it rebuilds `api`, `backup` and
    `synthetic`).
  - **`TRUST_PROXY=3`** (D-077). **Spending limits:** alert at $15 a month, hard stop at $30.
  - **Railway volume backups are NOT available**: backup schedules need a Pro workspace. The offsite
    backup is the only backup layer, hence every 6 hours (D-084: **RPO 6 h, RTO 4 h**, decided by the owner).
  - An **unattached volume `postgres-volume`** (not the live DB) exists; the owner may delete it.
- **Observability (live, `docs/runbooks/monitoring.md` "Live since 2026-12-11"):**
  - **Sentry** org `raseed-5y` (EU), projects `raseed-api` and `raseed-web`, alert rules (new issue, spike),
    IP scrubbing on. Web events proven from production with source maps. **API events are proven from
    production too:** the first was RASEED-API-3 (2026-12-12), an aborted `POST /auth/refresh` body reported as a 500.
    M12 Task 1 (`d07e2b1`, not yet released) makes such body-parser client errors a 4xx that is not reported (it reports
    5xx only).
  - **Better Stack (free, email alerts only):** monitors Web, API ready, the payment webhook (expects 404/405);
    heartbeats `backup` (6 h, 1 h grace) and `synthetic` (15 min). The free plan checks every 3 minutes.
    The "Sample incident" (google.com) in its list is Better Stack's demo. **Alerts proven 2026-12-11**: a
    failing monitor, a heartbeat `/fail` and a Sentry new issue each emailed the owner (`monitoring.md`).
  - **Status page:** https://raseed.betteruptime.com over the three monitors; incident process in
    `docs/runbooks/incident.md`. The WhatsApp support number (+254 795 029 950) is in it.
  - **Synthetic tenant** "Raseed Synthetic" (owner on a plus-address of the owner's mailbox), left
    TRIALING. **Its 7-day trial lapses about 2026-12-18 06:50 UTC**; the company then turns read-only, which
    the check should survive. Re-check the heartbeat after that date.
- **Offsite backups (live):** Cloudflare R2 bucket `raseed-backups` (EU jurisdiction), lifecycle `daily/`
  35 d, `monthly/` 400 d, `.incoming/` 1 d (owner confirmed), a bucket-scoped key, `age` 1.4 post-quantum
  key (restoring needs age >= 1.4). First run 2026-12-11 07:00Z wrote `daily/2026-12-11.dump.age`; the
  **first real offsite restore drill passed** (`docs/runbooks/restore.md`, drill log). Only the manual run
  has been observed; confirm the scheduled runs with `railway cron list --service backup`.
- **Email (changed 2026-12-12, `docs/DEPLOY-RAILWAY.md` §3):**
  - **Outgoing:** Resend, with the root domain `raseedstock.com` verified (eu-west-1). The app sends as
    `Raseed <no-reply@raseedstock.com>`, using a `sending_access` key scoped to that domain. The old
    `mail.raseedstock.com` domain, its DNS records and its key are deleted.
  - **Incoming:** ImprovMX (free). The root MX points at `mx1`/`mx2.improvmx.com`, and the aliases `security@` and `info@`
    forward to the owner's Gmail. The owner replies as both addresses from Gmail ("Send mail as" through
    `smtp.resend.com:465`, with its own scoped key). This is set up and tested.
  - `security.txt` lists `mailto:security@raseedstock.com` first and the WhatsApp line second. The landing footer shows
    `info@raseedstock.com`.
  - **DNS is on Hostinger** (nameservers `dns-parking.com`). **Gotcha:** adding real MX records makes Hostinger delete its
    placeholder `v=spf1 -all` and `_dmarc p=reject` (both were re-added by hand). Use the add-one-record operation, never
    a whole-name overwrite, and re-list the zone after any mail change.
  - The owner revoked the full-access Resend key used for this setup. Domain or key work now needs a new key from the owner. **Payments:** Paystack in TEST mode; going live needs Paystack's business verification.
- **Tools on the owner's machine:** Railway CLI (logged in; `railway api` for GraphQL, `railway cron`,
  `railway tcp-proxy`), Sentry CLI (`~/.local/bin/sentry.exe`, logged in to `raseed-5y`), Resend CLI, `gh`
  (with the `workflow` scope), the Hostinger MCP plugin (destructive operations need the owner's go).
- **CI** runs on pull requests only, on every one: since M18 (D-165) a docs-only PR runs `changes` and `gate`
  (about 2 minutes), and a code PR the full suite (about 30 billable minutes, which count against the private-repo
  allowance once the repository is private again). **Batch work into milestone-sized PRs**, and push at checkpoints.

### Where the secrets live (the owner has NO password manager; files under git-ignored `out/`)

| Secret | File |
|---|---|
| Platform admin login | `out/railway/platform-admin.txt` |
| `PLATFORM_MFA_KEY` (M10; the owner creates it with `openssl rand -base64 32`, a recovery secret like the age key) | `out/railway/platform-mfa-key.txt` |
| `TENANT_MFA_KEY` (M14, D-110; `openssl rand -base64 32`, different from the platform key; set on `api` before the M14 release) | `out/railway/tenant-mfa-key.txt` |
| Sentry DSNs / org auth token | `out/sentry/dsns.txt` / `out/sentry/sentry token.txt` |
| Better Stack Logs source token (`raseed-api`) | `out/betterstack/raseed-api-source.txt` |
| `JOBS_TOKEN` (M15, D-122; `openssl rand -hex 32`; the same value on `api` and `backup`; set 2026-12-18) | `out/railway/jobs-token.txt` |
| Better Stack heartbeat URLs (`backup`, `synthetic`, and since 2026-12-18 `reconcile`, `db-size`) | `out/betterstack/heartbeats.txt` |
| Better Stack API token / heartbeat URLs | `out/betterstack/betterstackapi.txt` / `out/betterstack/heartbeats.txt` |
| R2 key id, secret, endpoint | `out/cloudflare/api.txt` (line 1 key id, 2 secret, 3 endpoint) |
| age public / PRIVATE key | `out/backup/age-public-key.txt` / `out/backup/age-key.txt` (owner has an offline copy) |
| `raseed_backup` password | `out/backup/backup-role-password.txt` |
| Synthetic user | `out/synthetic/credentials.txt` |
| Checklist 16 screenshots | `out/evidence/` |
| Resend sending key, production (also in the `api` variable `RESEND_API_KEY`) | `out/resend/app-sending-key.txt` |
| Resend sending key, Gmail "Send mail as" | `out/resend/gmail-smtp-key.txt` |

Never print these. Pass them with `--stdin` / environment variables, never on a command line.

### Next session: the plan (working assumption: audit order; the owner did not object when asked twice)

**First checks (10 minutes):** `railway cron list` for `backup` (scheduled runs at 00:30/06:30/12:30/18:30
UTC) and `synthetic`; both Better Stack heartbeats Up; no unresolved Sentry issues; `/api/health/ready`.

**Opener, docs and setup: DONE 2026-12-11** (PR `docs/opener-16-17`): incident runbook, status page, live alert
tests, request-ID sample, checklists 16 and 17 ticked with evidence. Still open there: a scheduled (not manual)
`backup` run to be seen (then tick 17 "PITR or more frequent dumps"), alerts to a phone (free plan: email only),
a log drain, metrics and SLOs. What was planned:
- Incident process in a runbook: declare, communicate (status page + WhatsApp to affected tenants), resolve,
  short postmortem.
- **Status page (gap 18):** Better Stack's free status page over the three monitors (can be made with its
  API, token in `out/betterstack/`). WhatsApp support number: +254 795 029 950.
- Request-ID sample: one request (not `/health*`, which is not request-logged) traced through the API log
  and a Sentry event.
- A live alert test: pause or break one monitor briefly and confirm the email arrives; send one `/fail` ping
  to a heartbeat and confirm it alerts, then resume.

**M10, account security: merged and released (master `f7f592d`)** (decisions D-085 to D-089; the
record, with every ruling, is `docs/M10-CLOSEOUT.md`). Gaps 8, 10, 12 and 13 are closed; gap 7 is **half closed: platform
admins have mandatory TOTP, tenant users do not** (Ruling M10-a). Gap 16's log-level labels shipped with it.
1. **Gap 13:** `test/tenancy-generated.e2e-spec.ts` probes every route with a path parameter, cross-tenant and
   cross-project, from the route inventory (`test/helpers/route-inventory.ts`). Ids sent in request bodies are
   not generated (cross-tenant-fk and RLS cover them).
2. **Gap 12:** `platform_audit_logs`, append-only, read at `GET /platform/audit` (D-087).
3. **Gap 8:** the rate-limit store is Postgres, plus a per-account limit of 10 per 15 minutes (D-085, D-086).
4. **Gap 7 (platform admins):** TOTP with recovery codes and `platform:reset-mfa` (D-088,
   `docs/runbooks/platform-mfa.md`).
5. **Gap 10:** breached-password check, HIBP, fail-open (D-089).

**M10 release steps (done; kept for the record):** set `PLATFORM_MFA_KEY` on the `api` service first (`openssl rand -base64 32`,
copy to `out/railway/platform-mfa-key.txt`), or the boot guard stops the deploy. After the release, sign in at
`/platform` and enrol **both** platform admins at once (Ruling M10-b), and store each one's recovery codes. Only then run
any `pilot:load` against production: the loader refuses an un-enrolled admin unless `PILOT_PLATFORM_ENROL=1`,
which only the staging scripts set.

**M11, signup and CI guardrails: merged and RELEASED 2026-12-12 (PR #22, master `dd4c40b`, live on Railway)** (decisions D-090 to D-095; the record, with every ruling, is `docs/M11-CLOSEOUT.md`). Gaps 9, 14, 15 and 24 are closed.
1. **Gap 9:** an unverified signup gets a 3-day trial; verifying the email (a 48-hour single-use link) restores creation + 7 days.
   No CAPTCHA (Ruling M11-b; revisit if the platform console shows farming). Signup requires an email (D-094, which
   superseded M11-c); only owners who signed up phone-only before that keep 3 days. One trial per mailbox: plus-tag and Gmail-dot variants are `EMAIL_TAKEN` via the UNIQUE
   `companies."signupEmailKey"` (no backfill), and throwaway domains are `DISPOSABLE_EMAIL` (D-095). `email_verification_tokens` is a tenant table. `/me` carries `emailVerified` and `trialVerification`.
   The signup owner is the earliest MANAGEMENT user (D-090).
2. **Gap 14:** `e2e/a11y.spec.ts`, axe over 11 screens in en and ar, plus a guard for text on the brand gradient.
3. **Gap 15:** `pnpm audit --prod --audit-level high` in `ci.yml` (zod GHSA-mrhx-c7xc-m3w5 ignored until zod 4; since M25, 2026-12-20, zod 4.6.7 and nothing ignored), gitleaks in
   `.github/workflows/secrets.yml` over full history on every PR, monthly grouped Dependabot (D-092).
4. **Gap 24:** `/.well-known/security.txt`, Expires 2027-12-11. CI goes red from about 2027-11-11 until it is renewed (D-091,
   checklist 24).
5. **Platform admins:** `platform:admin list | deactivate | reactivate`, the last active admin cannot be deactivated, and
   `--password-stdin` on `platform:create-admin` and `platform:reset-mfa` (D-093, `docs/runbooks/platform-mfa.md`).
   Whether `railway ssh` forwards stdin is unconfirmed; the runbook gives a check and a fallback.

**M11 release (done 2026-12-12; kept for the record).** Post-release checks passed: both migrations were applied, ready returned 200, security.txt was served, a throwaway-domain signup got 400 `DISPOSABLE_EMAIL`, and a signup with no email got 422. The steps were to merge the PR, then `git push origin origin/master:release`. **Two new environment variables,
both optional with defaults:** `AUTH_VERIFY_RATE_LIMIT` and `AUTH_VERIFY_RATE_TTL` (10 per 60 s; in `.env.example` and
`docs/DEPLOY-RAILWAY.md`), so nothing needs setting. The migration `20261212100000_m11_email_verification` backfills
`users."emailVerifiedAt"` for every existing user with an email, so existing customers and the synthetic check are unaffected, and existing trials keep their end dates. The migration `20261212110000_m11_signup_email_key` adds a nullable UNIQUE column and writes no rows (D-095). `pilot:load`
companies now start with 3 days and get a verification email. The active and hovered sidebar item now darkens instead of
lightening (a contrast fix). The first PR CI run is the first real run of `secrets.yml`, the audit gate and the a11y spec.

**M12, UX, accessibility and frontend performance: built on `m12-ux-a11y-perf`, NOT merged** (decisions D-096 to D-100; the
record, with every ruling, the gates and the owner items, is `docs/M12-CLOSEOUT.md`). Checklists 01, 02 and 03 are ticked item by
item with evidence; `00-AUDIT.md` has the summary.
1. **Bundle (D-098):** lazy routes with reload-once, per-language locales, font subsets; initial JS 170 KB gzip, budget 200/100 KB
   enforced in the web build. Lighthouse and INP scripts in `scripts/perf/` (run by hand against the local stack only).
2. **Accessibility:** WCAG 2.2 axe on every route in en and ar at 320 px and with text spacing, a keyboard-only e2e, a token
   contrast table, focus management, live regions, 44 px targets.
3. **UX:** movement entry (segmented type, sticky submit, confirmation with Record another, remembered tags), the picker as a
   combobox with recent items, one Arabic search fold online and offline (D-099), home per role (D-100), deep links, alert
   guidance, empty states, the trial countdown for MANAGEMENT only (D-096); over-issue still warns and the server decides (D-097).
4. **Before releasing M12 (owner), the R20 check on the production database:** `SHOW server_encoding;` must say `UTF8` (the
   migration `20261212120000_m12_search_fold` needs Postgres 13+ and UTF8); `SELECT datctype FROM pg_database WHERE datname =
   current_database();` must not be `C` or `POSIX` (Postgres 16 has no `lc_ctype` setting to `SHOW`); and, decisively,
   `SELECT lower('É') = 'é';` must return `true`, because `raseed_search_fold` uses `lower()` and under a `C` ctype an item
   named with É or Ş is found offline but not online. Review the new alert and empty-state copy (R25).
   Visible changes: darker field borders, ٪ in Arabic, a home per role, the trial banner for MANAGEMENT only, the save
   confirmation. Owner-owed: the Android timing run and the NVDA/TalkBack pass.

**Owner track (not agent work):** gap 11 (Terms, Privacy, DPA, subprocessor list; ODPC; VAT/eTIMS), gap 16
(Paystack live verification and the webhook signature scheme), gap 17 (plan prices in code or in the DB),
gap 32 (Egypt/Turkey payments), gap 36 (the partner's sales summary), gap 37 (Egypt PDPL, Turkey KVKK).

**After M11 (THE NEXT SESSION STARTS HERE):** finish M12 (the controller's final gate, PR, the R20 check, release). Then the
checklist files from 04 onward (`docs/raseed-checklists/`; 01 to 03 are done in M12, with their open items in
`docs/M12-CLOSEOUT.md`), working through each one's "Verify before done" section and batching the results into milestone-sized
PRs. Then audit Priority 3 (gaps 19–28, `docs/raseed-checklists/00-AUDIT.md`).
- **First checks (10 minutes):** `/api/health/ready`; both Better Stack heartbeats up; no unresolved Sentry issues;
  `railway cron list --service backup` shows scheduled runs.
- **Synthetic tenant trial:** it lapses about **2026-12-18 06:50 UTC** and the company then turns read-only. Confirm the
  `synthetic` heartbeat stays up after that date.
- **Recurring chores:** every cadence (daily to yearly), its runbook and its log are in `docs/operations-calendar.md`
  (M19, D-185; the owner imports its `.ics`, `pnpm ops:calendar`); what to do at each review is
  `docs/runbooks/ops-review.md`, and each review gets a line in `docs/operations-log.md`. Among them:
  - Quarterly: `pnpm --filter @raseed/api disposable:update` refreshes the throwaway-domain list (checklist 24).
  - Yearly: renew `security.txt` before 2027-12-11 (CI goes red from about 2027-11-11).
  - Monthly: one grouped Dependabot PR, minor and patch updates only.
- **Open M11 items worth knowing** (full list in `docs/M11-CLOSEOUT.md`):
  - The zod advisory stays until zod 4. *Closed in M25 (2026-12-20): zod 4.6.7, the ignore list is empty.*
  - `railway ssh` stdin forwarding is unconfirmed.
  - A verification in another tab leaves the banner up until refresh.
  - Turnstile is deferred until the platform console shows junk signups.
- **The skill-observation backlog** (task-observer, last reviewed 2026-12-04) is waiting. Offer the review once, and don't block
  on it.

## 2. Where to read

| What | Where |
|---|---|
| The spec (binding) | `HANDOVER.md`: §16 build order, §17 acceptance checklist, §18 open questions, §19 working agreements |
| Every design decision, newest first | `docs/DECISIONS.md`, each with its consequences. Commit SHAs in docs written before the history rewrite on 2026-12-17 are stale (D-163): cite symbols and paths |
| Per-milestone record: delivered, rulings, client questions, known gaps, deferred | `docs/M0-RULINGS.md`, `docs/M1-CLOSEOUT.md` … the newest `docs/M*-CLOSEOUT.md` |
| Operating a deployment: roles, backups, restore, logs, perf, local staging | `docs/OPERATIONS.md` (`docs/OPERATIONS-M6.md` is M6's older note) |
| Deploying to Railway | `docs/DEPLOY-RAILWAY.md`; every service, account and variable in `docs/INFRASTRUCTURE.md` |
| Releasing | `docs/runbooks/release-qa.md`, and `docs/runbooks/release-rehearsal.md` for migrations onto real data |
| Arabic and English terms (draft, pending native review) | `docs/glossary-ar-en.md` |
| Implementation plans (with binding amendments) | `docs/superpowers/plans/` |
| Client source workbooks | Not in the repository (D-163): kept locally, git-ignored, in `out/pilot-original/` (or `docs/source/`, also git-ignored); the tests use `apps/api/test/fixtures/pilot-synthetic/` |

Before you plan the next milestone, read `docs/M8-CLOSEOUT.md` (and `docs/M7-CLOSEOUT.md`): its "Owed to you", "Known gaps"
and "What is deferred" sections.

## 3. Stack and layout

- **Monorepo:** pnpm 9.12, Node ≥ 24.17.
- **`apps/api`:** NestJS and Prisma 6.1 on Postgres 16, with FORCE row-level security for
  tenancy.
- **`apps/web`:** React, Vite and Tailwind, run as a PWA with Dexie (IndexedDB) for offline use.
- **`packages/shared`:** zod schemas, enums, error codes and import templates. One schema serves
  both the API and the web app.
- **Postgres:** Docker, container `raseed-postgres`, on port **5433**. Start it with `pnpm db:up`.
- **API tenancy:** a global interceptor wraps each authenticated request in one tenant transaction
  and runs `TenantSessionCheck` first. Long or batched work opts out with
  `@ManualTenantTransaction()` and opens its own `runInTenant` per unit of work. Examples are the
  import upload and `/sync/commands`.

## 4. Rules that are easy to break

- **Never run `pnpm dev`, or any API watcher.** Build and test only.
- **Never point a command at a non-local database URL.** Agents work against `localhost` only (the dev and test
  databases, or a throwaway container). Production, Railway's TCP proxy and any copy you did not create are the
  owner's; a production query in a runbook is for the owner to run.
- **Migrations:**
  - Write them with `prisma migrate diff` plus hand-written SQL, and apply them with
    `pnpm --filter @raseed/api db:deploy:test` and `db:deploy`.
  - Never use `migrate dev`, and never reset a database you did not create.
  - After each migration, run the drift check: `migrate diff --from-migrations … --to-schema-datamodel …`
    with a scratch shadow DB. It must report "No difference detected". Drop the scratch DB
    afterwards.
    - **Exception since M16 (D-144):** the check reports eight `DROP COLUMN`s on `plans`, the price columns. The
      model no longer lists them; they are dropped in their own PR, opened only once the owner confirms an M16+
      container is live (ruling M17-b; not on the M17 branch). That is expected. Never "fix" it with `migrate dev`,
      and never drop them in the same release as M16.
  - **Every new migration's first line is `-- Rollback: <how to undo it or fix it forward>`** (ruling M16-m, D-141).
    `pnpm lint` runs `lint:migrations` (`scripts/check-migration-headers.mjs`) on every migration from
    `20261215180000` on. Bad migrations are fixed forward. Write each one so the previous release's API still runs
    (expand now, contract a release later).
- **A new tenant table needs:**
  - RLS enabled and forced, with the `tenant_isolation` policy;
  - grants to `raseed_app` (REVOKE first, then GRANT);
  - the `raseed_auth` DO-block;
  - an entry in `apps/api/src/tenancy/tenant-models.ts` `TENANT_MODELS`;
  - an entry in the TRUNCATE list in `apps/api/test/helpers/app.ts`.
- **Ledger checkpoints (M24, D-195).**
  - A write path calls `recompute(projectId, itemId, { movementIds })` with the rows it touched; `'FULL'` only in the
    four ruling-5 cases (no usable checkpoint, which the service detects itself; `valuation:recompute`;
    `ledger-reconcile`'s own replay; the refusal path inside `assertNoNewNegatives`). The report samples and the perf
    seed pass `'FULL'` too. The parameter is required on purpose: an omission must show at the call site.
  - `ledger_checkpoints` is written only by `ValuationService` (`replaceCheckpoints`, under the item lock). Any other
    writer of `movements` or `item_balances` that bypasses `recompute` leaves checkpoints the card and the next save
    still trust.
  - `item_balances` is written only through `writeBalance`, which sets `updatedAt` and `checkpointStamp` to the same
    instant. Checkpoints are trusted only while the two are equal; never write `item_balances` through Prisma's
    `@updatedAt` path in the new code.
  - The item card never reads a figure from `item_balances` (its test corrupts that row and expects the card's own
    figure).
  - A type-filtered index is not usable from a Prisma enum filter (`CAST($1 AS "MovementType")`); use tagged raw SQL
    with enum literals for such a query.
- **CI and quality (M25, D-196).**
  - A zod check before a `.transform` takes `{ abort: true }`, or an object refine beside it adds an issue zod 3 never
    reported (`codeField` in `packages/shared/src/schemas/catalog.ts`; pinned in `zod4-contract.test.ts`).
  - A whole number from a payment provider or any third party is read with `wholeNumber()`, never `.int()`: zod 4's
    `.int()` refuses integers past 2^53 (`apps/api/src/billing/providers/payment-provider.ts`; D-052).
  - Never remove the `./zod-config` import that sits first in `packages/shared/src/index.ts`: without it zod probes for
    eval and the CSP reports it on every page (`packages/shared/src/zod-config.ts`; `apps/web/src/zodConfig.test.ts`).
  - A new GET route needs an EXPLAIN source or a reasoned exemption in `apps/api/test/fixtures/explain-routes.ts`
    (`validation-coverage.e2e-spec.ts` fails otherwise).
  - A new unused export or file fails the root lint (knip, `pnpm lint:unused`). A deliberate exception goes in
    `knip.jsonc` (`ignoreIssues` or `ignoreDependencies`) with a comment giving its reason.
  - Screenshot baselines come only from CI's `visual-snapshots` artifact, never from a developer machine; a screen
    changed on purpose is delete, push, download, commit (`docs/runbooks/visual-baselines.md`).
  - CI's `fresh-clone` job executes the README block between `<!-- setup:start -->` and `<!-- setup:end -->`
    (`scripts/ci/readme-setup.mjs`): no never-ending command (`pnpm dev`, a watcher) goes inside it.
  - A phone-only spec is named `e2e/mobile-*.spec.ts` (the `mobile` project's `testMatch` in `playwright.config.ts`;
    `chromium` ignores those files).
  - The initial-JS budget is 210 KB gzip with about 4.35 KB left; split before raising it, and a raise needs a
    decision entry (`apps/web/scripts/check-bundle-size.mjs`).
- **Help and growth (M26, D-197).**
  - Help content never goes in a locale namespace: the locale chunk loads at start and the initial JS has about 4 KB
    of headroom. Articles are Markdown files in `apps/web/src/help/content/{en,ar}/`, listed by `HELP_SLUGS` in
    `apps/web/src/help/articles.ts`, loaded as one lazy chunk per language. Every article exists in both languages.
  - A release users will notice gets a `whats-new.md` entry in both languages before it ships (`docs/runbooks/release-qa.md`
    section A). It is hand-written; `pnpm release:notes` is not its source.
  - Never add a key to `GET /legal/status`: installed clients parse it strictly. `GET /me` is read loosely, which is
    why `maintenance` could ride it. `CLIENT_LEVEL` stays 2 for an additive change.
  - The sync counter write (`SyncService.recordOutcomes`) stays outside every command's transaction, runs after the
    `sync batch` log line, and never fails the answer: it logs and swallows. A company on `JOBS_SKIP_COMPANY_IDS` gets
    no row, and `SUBSCRIPTION_READ_ONLY` rejections and duplicates are not counted (`countOutcomes`).
  - `MetricsRollupJob` never writes `syncApplied` or `syncRejected`; a `company_activity_weeks` row the sync route made
    may have a null `status` until the rollup gives it its snapshot, and `computeMetrics` must accept that.
  - The platform metrics week schema is strict, and binds only the API's output and its tests (the console never parses
    the answer): a new key goes in the shared schema, `computeMetrics` and `Metrics.tsx` together, `Metrics.tsx` reads it
    defensively (a web release can reach users before the API's), and the API is released before the web.
  - A new signup source is a code in `SIGNUP_SOURCES`, text in both languages and a key in `signupsBySource`; there is
    no CHECK constraint and no migration (plan ruling 6).
  - The maintenance banner (`apps/web/src/components/MaintenanceBanner.tsx`) is a `role="status"` region like the other
    shell banners, not the kit `Alert`. The two variables are set both or neither, or the API refuses to boot; a
    Railway dashboard change is staged until Deploy is pressed (`docs/DEPLOY-RAILWAY.md` section 11). An announced
    window still counts against availability.
  - Screenshot baselines for a changed screen come only from CI (`docs/runbooks/visual-baselines.md`).
- **Owner's answers (M27, D-198).**
  - Setting `MAINTENANCE_STARTS_AT` and `MAINTENANCE_ENDS_AT` emails every active user of every company with the next
    billing sweep. Never set a test window on production. The key of a window's notice is both UTC instants
    (`maintenanceKey`); changing either mails everyone again.
  - A `billing_notices` kind the sweep reserves must be in the CHECK (a migration), in `EXEMPT_KINDS` or `CappedKind`,
    and built in `BillingNoticesService.prepare`; a kind that goes to people other than the managers sets the notice's
    own `recipients` (`everyoneRecipients`).
  - The invite is a `password_reset_tokens` row: anything that voids reset links voids invites too, and that is meant.
    Store only the digest. The email goes after the commit (`AfterCommitEffect` in `UsersController.create`); never send
    it inside the transaction, or a deadlock retry mails twice.
  - `POST /users` must keep answering `temporaryPassword`: installed clients show it.
  - No payment-failed email for an `INITIATE` outcome, and none unless the attempt is its invoice's newest
    (`failuresToMail`). The sweep's `prepare` reads the provider list once per call; it must never throw.
  - The support WhatsApp number is `SUPPORT_WHATSAPP` in `apps/web/src/support/supportConfig.ts`; the build variable
    overrides it. Changing the constant changes the landing screenshots.
- **Error codes are append-only.** Never rename one, because offline phones may hold older
  commands. Each new code needs en and ar text in `apps/web/src/locales/{en,ar}/errors.json`, and a
  line in `ERROR_HTTP_STATUS` (`packages/shared/src/errors.ts`, D-127) with the status it is answered with, chosen
  by D-127's rule; then `pnpm docs:errors`. An error body is `apiErrorSchema` (strict); every e2e file checks it. A new
  audit action needs labels in `settings.json` `audit.actions` and in
  `apps/api/src/reports/report-labels.ts`.
- **Web copy and layout:**
  - Every string needs en and ar text, with Western digits.
  - Arabic plurals take six forms.
  - CSS uses logical properties only. `pnpm lint:rtl` enforces this, and `pnpm lint` includes it.
- **Lint guards are architecture (M18, D-164, D-169).** ESLint 9 flat config: one `eslint.config.mjs` per package and
  one at the root, sharing `eslint-shared.cjs`. Keep `files` globs package-relative. A cross-tenant exemption is per
  name (`crossTenantSelectors([name])`), never `'off'`. No controller imports `PrismaService` (health and jobs
  excepted): move the call into a service. `apps/api/test/lint-guards.test.ts` pins each guard from both sides; a new
  guard gets a case there.
- **A new dependency is reviewed before it is added** (M14, audit-10 item 34). Check, and say in
  the commit or the review brief:
  - is it maintained (recent releases, open issues answered) and widely used (weekly downloads);
  - does it run an install script (`preinstall`, `install`, `postinstall`, or a `binding.gyp`);
  - is its licence compatible;
  - would a few lines of our own do instead.
  Pin it exactly. Install scripts run only for the packages in the root `package.json`
  `pnpm.onlyBuiltDependencies`; a new one that needs its script goes on that list only after
  this review. The PDF Chromium moves with `playwright-core`: bump it, the root
  `@playwright/test` and the `npx -y playwright-core@…` line in `apps/api/Dockerfile` together
  (`apps/api/test/playwright-version.test.ts` fails otherwise). The node base image
  (`ARG NODE_IMAGE` in both app Dockerfiles) is a manual bump: Dependabot may not follow an `ARG`,
  so check its first monthly docker run (D-115).
- **Business rules live in API services.** The UI may warn early, but the server decides.
- **A background job runs tenant work per company through
  `prisma.runInTenant(systemTenantContext(companyId, requestId), …)`** (`apps/api/src/tenancy/tenant-context.ts`), as
  the payment webhook and the platform console do: the app role under RLS, with the company id set explicitly per
  run (checklist 09, D-052, D-055). Read-then-decide on company-wide state takes `EntitlementsService.lockCompany()`
  first (D-114). Since M15 the job route exists: `POST /jobs/:job` in `apps/api/src/jobs/` (`JobsController`,
  `JobsTokenGuard`, bearer `JOBS_TOKEN`). A new job implements `JobRunner` (`jobs/job-runner.ts`) and joins
  `JOB_RUNNERS` in `jobs.module.ts`; the controller pages companies and runs each `runCompany` in its own
  `runInTenant(systemTenantContext(…))`. The `backup` cron calls it after the backup (`docker/ops/backup.sh`
  `run_jobs`): `billing-sweep`, `terms-notice` (M17, D-151, reworked in M17c, D-161; sends nothing while no `terms_versions` row exists),
  `paddle-reconcile` (daily), `ledger-reconcile` and `metrics-rollup` (daily; M18, D-170), in that order (D-122, D-124,
  D-125, FR-M6).
- **A deadlock retry only where nothing leaves the transaction before the commit** (M17-n, D-157). Pass
  `runInTenant(..., { retryOnDeadlock: 1 })` only when the body sends no mail, calls no provider and writes on no other
  connection before `runInTenant` returns; the whole body runs again. A route whose company lock is taken inside the
  `TenantTransactionInterceptor`'s transaction opts in with `@RetryOnDeadlock()` (M18, D-171): the retry re-runs the
  session check and the whole handler, so add it only after reading the handler for outside effects (an email goes
  through `AfterCommitEffect`), and add the route to `RETRY_REVIEWED` in `test/deadlock-retry.e2e-spec.ts`, whose
  meta-test fails otherwise. Never on the class, never global.
- **A scheduled cancel is `subscriptions."cancelsAt"`, read in `resolveSubscription`** (`packages/shared/src/subscription.ts`,
  M17-d, D-148): at or after it the company resolves CANCELLED with no grace. It is the only scheduled-state column:
  a future "pause" or other scheduled change gets its own column, never this one. Code that builds a
  `SubscriptionTimes` passes it, and a renewal clears it.
- **Terms are accepted by continued use, in `terms_acceptances`** (M17c, D-161). A version is a `terms_versions` row,
  published with `legal:publish` (`docs/runbooks/legal-publish.md`); no row means dormant (no checkbox, banner or
  emails). Signup writes a `SIGNUP` row; a user's first authenticated request on or after `effectiveAt` writes a
  `CONTINUED_USE` row (`legal/continued-use.service.ts`, called by `TenantTransactionInterceptor`; memo plus
  `ON CONFLICT DO NOTHING`; the IP is kept as proof and cleared on de-identification). There is no accept route, no
  `mustAccept` and no gating. The old `users.terms*` columns are no longer read. The `terms-notice` job emails
  managers and logs each send in `terms_email_sends`; `POST /webhooks/resend` sets delivery status.
- **A de-identified user is the one with a `USER_ANONYMISED` audit row** (`apps/api/src/users/de-identified.ts`
  `isDeIdentified`; M17-i, D-153). There is no column. A new path that restores a user's contact, name or access must
  refuse such a user (`USER_DE_IDENTIFIED`).
- **`project_item_settings.version` comes from a global sequence** (M17-m, D-156): `GREATEST(nextval(...), version + 1)`
  on update. A restore sets the sequence above `max(version)` (`docs/runbooks/restore.md` B step 6).
- **Trust boundaries are in `docs/THREAT-MODEL.md`.** A change that adds a realm, role, upload, outbound call,
  background job or secret updates its section in the same commit.
- **Days are company-zone calendar days** (D-024).
- **Single active device per user:** an API login for a user ends that user's browser session.
  Browser tests must use different users for side traffic.
- **Windows Smart App Control must stay off,** because it blocks Prisma's engine binaries.
- **The client's local staging stack is retired** (2026-12-10; no staging since, owner answer O6, D-175). Its
  stopped project `raseed-staging`, its volume and `out/staging/` are kept: never `docker compose ... down -v` it,
  delete `out/staging/` or run `staging-down.sh --destroy` without the owner. `scripts/staging-smoke.sh` runs as its
  own project (`raseed-staging-smoke`) on port 8080. Never write a `trycloudflare.com` URL into a committed file.
- **Scripts write only under `out/`** (git-ignored), never into the originals' folder. The pilot scripts
  are `pnpm --filter @raseed/api pilot:migrate` and `pilot:load`.
- **No customer workbook is ever committed** (D-163). The originals live, git-ignored, in `out/pilot-original/`
  (the `pilot:migrate` default `--source`); `docs/source/` is git-ignored too. A test that needs pilot-shaped data
  uses the synthetic fixture `apps/api/test/fixtures/pilot-synthetic/generate.ts`, written to a temporary folder.
- **A bug fix brings the test that fails without it** (checklist 18, D-142). Name the test and how you saw it fail:
  against the old code, or with the fixed line reverted. `.github/pull_request_template.md` asks for it.
- **Every restore re-applies the deletion register** (D-133). After any restore (`docs/runbooks/restore.md` A or B),
  run `node dist/scripts/tenant-delete.js <companyId> --execute --reapply-register <deletedAt>` in the api container,
  once for every line of the owner's register dated after the backup. Otherwise a deleted tenant comes back.
- **Production CLIs write nothing to the container's disk** (ruling M16-c). The disk is lost at the next deploy.
  `tenant:delete billing-export` and `privacy:user-export` stream JSON to stdout, and stdout holds nothing else.
  The operator redirects stdout to a file on their own machine.
- **Overlapping agents never revert or check out a file outside their own list.** In M16 one implementer's
  `git checkout` erased another's live edit. Stage only your own paths (`git add <files>`). If a file you did not
  touch shows as changed, leave it alone and report it.
- **`bash scripts/ops-job-test.sh` no longer needs a seeded `raseed_test`** (M17, T14d, `fd0d584`): when the restored
  copy holds fewer than two companies, the script seeds the minimal rows into that throwaway copy, never into the
  source.

## 5. Running the suites

**The owner's rule: a test that CI runs is never run locally.** Push and read CI's `gate` check
(`docs/OPERATIONS.md` §8). Locally, run only:

```bash
pnpm lint && pnpm typecheck                # the root gate before each commit
pnpm lint:unused                           # knip alone (pnpm lint runs it too)
pnpm --filter <package> exec jest <file>   # or vitest: one focused unit file you changed, needing no database
node --test <script>.test.mjs              # one script test you changed
```

What CI does not run stays a local or owner job:

```bash
bash scripts/ops-job-test.sh              # when docker/ops/ or scripts/*.sh change
pnpm --filter @raseed/api test:perf       # opt-in: the §13 performance targets
bash scripts/staging-smoke.sh             # the production images on :8080, before an image change
bash scripts/backup-restore-drill.sh      # dump, restore twice, compare counts, RLS and ACLs
```

- **Never run locally:** the API e2e suite, the browser suite, docker image builds in place of CI's `images` job, or
  gitleaks. A local run costs the workstation's memory and proves nothing CI does not.
- **Read the full CI workflow, not a remembered gate list,** when you change what it runs:
  `.github/workflows/ci.yml` and `scripts/ci/`. CI is the authority.
- **Pushing workflow files needs the gh `workflow` scope.** The user runs
  `! gh auth refresh -h github.com -s workflow`.
- **CI's e2e jobs need `connection_limit=10`** on the app DB URLs. The `browser` and `e2e` jobs have a 30-minute
  timeout since M25 (D-196); the other jobs 20 minutes or less. Since M7, CI also builds the production images (job
  `images`, nothing pushed); since M25 it writes an SPDX SBOM of each. Since M25 the `fresh-clone` job runs the
  README's setup block on a clean checkout and waits for `/health/ready`.

## 6. How the user wants milestones run

- **"Just start".**
  1. Echo the scope briefly.
  2. Write the plan with superpowers:writing-plans.
  3. Get an advisor review of the plan.
  4. Run superpowers:subagent-driven-development: a fresh implementer and a reviewer for each
     task, fix rounds, then one final whole-branch review and a single fix wave.
- **Make design calls yourself** as rulings in the SDD ledger or as D-entries. Do not stop to ask.
- **End each milestone with:**
  - the full rulings list, each with its cost if wrong;
  - the client questions;
  - a `docs/Mx-CLOSEOUT.md` that quotes every ruling verbatim. The SDD workspace under
    `.superpowers/sdd/` is git-ignored scratch and gets deleted.
- **Keep going across usage-limit resets.** "continue" resumes from the ledger.
- **Landing a milestone:**
  - It lands as a PR from a milestone branch, merged with a merge commit ("Merge Mx: …").
  - **Merge only when the user says so.**
  - A milestone may start on a branch stacked on the previous one while that PR waits.
- **The user is the developer and owner (Saif).** HANDOVER §18 questions go to them. Client-facing
  questions are collected in each close-out under "Owed to you".

## 7. Open with the client (not blocking the code)

Collected from the close-outs. The details are in each file's "Owed to you" section.

- **HANDOVER §18:**
  - Q1: seats for company-wide roles.
  - Q2: the accountant's scope.
  - Q3: stores per project.
  - Q4: the payment provider. M6 chose Paystack (Ruling M6-f); confirm, and supply the merchant account.
  - Q5: expiry versus batch tracking.
  - Q6: the cost basis for returns from site.
  - Q7: the product name and domain.
  - Q8: VAT / KRA eTIMS.
- **M4a:** confirm D-035 to D-038.
- **M4b:** confirm D-039 to D-043, plus:
  - Doc No on issues, and tags/supervisor on receipts;
  - negative history as an acknowledged warning;
  - 249 possibly day/month-swapped Excel dates;
  - units for 194 items.
- **M5:** confirm D-044 to D-047, plus:
  - a back-date grace period for offline entries (M5-P1);
  - offline mode opening with no authentication versus an offline PIN (M5-P2).
- **M6:** confirm D-048 to D-055, plus immediate cancellation (M6-e), no trial grace (M6-h),
  annual seats at 12× (M6-a) and Paystack's newer webhook signature scheme. See
  `docs/M6-CLOSEOUT.md` "Owed to you". The web archive button (F-c) shipped in M7.
- **M7:** confirm D-056 to D-063, plus:
  - the confirmed mapping files: `element-mapping.xlsx`, `transfer-mapping.xlsx` and
    `date-corrections.xlsx`;
  - the 119 excluded rows;
  - the transfer codes before any transfer import;
  - a stable staging URL (a named tunnel on a domain);
  - Railway's first-deploy checks.

  See `docs/M7-CLOSEOUT.md` "Owed to you".
- **A native Arabic review** of the new strings from M4a, M4b, M5 and M6. It is welcome but not
  blocking (D-029).

## 8. Known gaps worth fixing early

- **The plan seed resets plan prices on every deploy** (`db:release`, D-059).
- **The backup drill does not compare the `public` schema's owner and ACL** (D-061).
- **Passwords on the command line in the runbooks** (`docs/DEPLOY-RAILWAY.md` §5.4 and §6).
- **The docs say "password manager" for every secret, but the owner has none**: the secrets are in `out/`
  (§1, "Where the secrets live"). A real password manager is still recommended.
- **Restore drill gaps:** the first real offsite drill compared row counts only; the RLS/policy diff and a
  sign-in on a scratch API are owed at the next quarterly drill.
- **Tenant users have no 2FA** (M10-a, audit gap 7): a tenant account takeover by password alone stays
  possible. It needs a design for offline login and the single active device rule first.
- **A known email can be kept locked out** by 10 wrong guesses per 15 minutes (D-086). A tenant user resets the
  password; a platform admin needs `platform:reset-mfa`, which also unlocks (D-088).
- **If both platform admins lose their authenticator and recovery codes,** recovery needs Railway access
  (M10-c).
- **Platform audit rows have no purge job** and carry the IP (D-087, M10-g); the retention decision belongs to
  checklist 15.
- **The other known gaps in `docs/M7-CLOSEOUT.md` and the earlier close-outs** are accepted, each
  with its cost.

## 9. Agent memory

Claude Code's per-project memory (`~/.claude/projects/D--Projects-Inventory-System/memory/`)
holds the work style, the GitHub details and the milestone status in short form. This file is the
fuller version for an agent without that memory.
