# Release QA: the checklist the owner follows for each release

Written in M16 (checklist 18 "Manual QA before each release", audit-18 lines 32 to 34). It gathers in one place the
release prerequisites that are owner actions, the checks after a deploy, and the manual pass on real devices. Each item
cites the document that owns it. When the two disagree, that document wins: fix this file.

Releasing is the owner's word only. The release branch `release` is what Railway deploys
(`git push origin origin/master:release`, after the milestone's PR is merged).

**Released 2026-12-18 (M14 to M20, tag `release-2026-12-18`); strike the M14 to M20 sections in the next close-out. Still after it (items 21 and 22 and the upgrade fixture done 2026-12-18): the refresh-cookie screenshot from item 23 (the owner's, from DevTools) and item 24 (iss/aud strict about 2027-01-17).** Before the release it read: **Pending today (2026-12-18):** M14 to M18 are merged and M19 is merged (PR #40); none is released (`release` =
M13). Their prerequisites stack, so a release that carries M19 must also do every M14 to M18 item below. Once a milestone is
live, strike its section in the next close-out.

## A. Before the release

**Status 2026-12-18 (the M14 to M20 release; done by the agent on the owner's word "do those one by one"):**
- **The tag:** `release-2026-12-13` created on `origin/release` (the M13 commit) and pushed. `release` has not moved.
- **The rehearsal (item 3): PASS.** `daily/2026-12-18.dump.age` restored by `offsite-drill.sh` (43 s), then master's
  `db:release` applied all 20 migrations in 9.4 s, the longest 84 ms, no lock wait (`release-rehearsal.md` log;
  `restore.md` drill log). Every migration is far under 5 s: release in the usual quiet window.
- **Read on production as `raseed_backup` (read-only):** `platform_audit_logs` has 5 rows, so the M16 index needs no
  hand build (item 13). The M18 stale-cancel count cannot run as written on M13, which has no `cancelsAt` column; its
  M13 form, `cancelledAt IS NOT NULL AND status <> 'CANCELLED'`, is **0**.
- **Railway variables, all set with `--skip-deploys`** (production, M13, was not restarted; the release deploy picks
  them up):
  - `api`: `TENANT_MFA_KEY` (item 4; 32 bytes, differs from the platform key; copy in `out/railway/tenant-mfa-key.txt`),
    `AUTH_DATABASE_URL` `connection_limit` 5 to 10 (item 5), `JOBS_TOKEN` (item 7; `out/railway/jobs-token.txt`),
    `JOBS_SKIP_COMPANY_IDS` = the "Raseed Synthetic" company id (item 9), `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30`
    (item 11). `EMAIL_PROVIDER=resend` and `RESEND_API_KEY` were already set (item 10). `MIN_CLIENT_LEVEL` is not
    pinned (item 6: nothing to do).
  - `backup`: the same `JOBS_TOKEN`, `JOBS_URL=http://api.railway.internal:3000` (item 7), `RECONCILE_HEARTBEAT_URL`
    (item 8) and `DB_SIZE_HEARTBEAT_URL` with `DB_SIZE_ALERT_MB=4000`, 80% of the 5000 MB volume (item 12). The two
    Better Stack heartbeats `reconcile` and `db-size` (period 6 h, grace 1 h, email) were created through the API; they
    stay "pending" until the release's first backup run pings them. `BACKUP_DATE` and `BACKUP_HOUR` stay unset.
  - `web`: `VITE_STATUS_URL=https://raseed.betteruptime.com` (M19).
- **Still before the push:** the repository is public (the M18 check prints `false`): releasing anyway is the owner's
  call. Not done here: `RESEND_WEBHOOK_SECRET` and `VITE_SUPPORT_WHATSAPP` / `VITE_SUPPORT_EMAIL` (not needed for this
  release; item 14 and M19).

### Gates
1. The milestone PR's GitHub checks (`ci.yml`, `secrets.yml`) are green at its head. Keep the run link for the
   close-out (checklist 18 "CI run with all suites green; link attached").
   - Since M18 (D-165) the `ci.yml` check to read is **`gate`**: it is green only if every job the change needed
     passed (`docs/OPERATIONS.md` §8, "How to read the checks").
   - If the release carries a migration, **`upgrade from release (migrations)`** must have run and passed in that
     run, against today's `release`. It is the rehearsal of this deploy's migrations on release-shaped data (O6: there
     is no staging). A run older than the last move of `release` tested a different starting point: re-run CI
     (`workflow_dispatch` on the PR branch) before releasing.
   - **After the release is pushed,** rewrite the upgrade fixture for the next one: in a pull request, update
     `apps/api/test/fixtures/upgrade/release-fixture.sql` against the new release schema
     (`git show origin/release:apps/api/prisma/schema.prisma`), keeping its content rule (a row in every table a later
     migration alters), and `release-fixture-check.sql` if what it reads changed. Until then `upgrade` either fails at
     step 4 (the old fixture no longer loads) or passes while leaving the tables the release added empty.
     - Done for the 2026-12-18 release (M14 to M20), on 2026-12-18: the fixture writes the release's backfilled values
       directly and fills every table the release added; `release-fixture-check.sql` is re-based to survival checks
       (its header says why).
     - Done for the 2026-12-19 release (M21 to M24; tag `release-2026-12-19`), on 2026-12-19: the fixture matches that
       schema (54 migrations) and holds a row in every one of its 42 tables, including `ledger_checkpoints` with the
       balance's `"checkpointStamp"` set; step 4 of `scripts/ci/upgrade-from-release.sh` asserts all 42.
     - Done for the 2026-12-20 release (M25 and M26; tag `release-2026-12-20`), on 2026-12-20: the release added three
       columns and no table, so the fixture sets them (`companies."signupSource"`, and `"syncApplied"` and
       `"syncRejected"` on the activity week) and its header names the 57 migrations.
     - Done for the 2026-12-22 releases (`release-2026-12-22`: M27, PR #59 and the third audit; `release-2026-12-22.2`:
       the legal texts), on 2026-12-22: the only migration, `20261223100000_m27_notice_kinds`, widens
       `billing_notices_kind_check` and adds no column or table, so the fixture adds a `PAYMENT_FAILED` and a
       `MAINTENANCE` notice (`release-fixture-check.sql` counts 4 notices) and its header names the 58 migrations.
     - Done for the 2026-12-23 releases (`release-2026-12-23` and `.2`: M31, Paddle), on 2026-12-23: the release added the
       three `provider_*` tables, so the fixture has rows in all 45 tables and its header names the 60 migrations.
     - Done for the 2026-12-25 releases (`release-2026-12-25` and `.2`: M32 to M34), on 2026-12-25: M34 added three columns and
       no table, so the fixture sets them (`edit_requests."decisionSeenAt"` on a decided request, `cardType` and `cardLast4` on
       the paid Paddle transaction) and its header names the 62 migrations.
     - Done for the 2026-12-26 release (`release-2026-12-26`: M35), on 2026-12-26: M35 added one column and no table, so
       company B has a cancelled Paddle subscription with `"nextInterval"` set, and its header names the 63 migrations.
     - Done for `release-2026-12-26.2` on the same day: one more column, `"nextChanges"`, set on that row; 64 migrations.
     - Done for the 2027-01-01 release (`release-2027-01-01`: M37), on 2027-01-01: one more column, `companies."autoItemCodes"`, on for
       company A and off for B, and `release-fixture-check.sql` checks both; 65 migrations. M36 had none.
2. A real `bash scripts/staging-smoke.sh` run on a workstation (`docs/DEPLOY-RAILWAY.md` §10; `docs/M14-CLOSEOUT.md`
   "Owed to you" 8).
3. Pick a quiet time: any time between 19:00 and 07:00 Nairobi time (16:00 to 04:00 UTC; owner answer 2026-12-22,
   D-198). The M15 migrations take ACCESS EXCLUSIVE locks for seconds (`docs/M15-CLOSEOUT.md` item 8).
   - **Rehearse first** when the release carries migrations onto real data, and always for the M14 to M18 release
     (its 20 migrations include the M15 backfills): `docs/runbooks/release-rehearsal.md` restores the newest offsite
     backup locally and times each migration and its lock waits. Pick the window from its numbers.
   - A lock over 30 seconds means a planned maintenance window with 48 hours' notice: `docs/runbooks/maintenance-window.md`.
- If users will see something new, add an entry to `apps/web/src/help/content/{en,ar}/whats-new.md` before the release.
  The articles it touches are read against the screens at the quarterly `help-review` (`ops-review.md` "Quarterly" 7).

### M18 checks (D-163, D-166)
- **Tag what is live now: once, before any release push.** The first rollback point needs a name, and `release` must
  not have moved yet:

  ```bash
  git fetch origin
  git tag -a release-2026-12-13 origin/release \
    -m "The M13 release (live since 2026-12-13), as redeployed from the rewritten history on 2026-12-17 (D-163)"
  git push origin release-2026-12-13
  ```

  History was rewritten on 2026-12-17 and `release` was force-pushed and redeployed then, with the same M13 tree minus
  `docs/source/`. Tag the current `origin/release`, never a SHA quoted in an older document. Later releases are tagged
  in item 16.
- **The repository is private.** `gh api repos/GrimmHush/raseed --jq '.private == true'` prints `true` (D-163; the
  incident note's action item 5). On 2026-12-17 the owner made it public again while CI needs it and will make it
  private when the work is done; releasing while it prints `false` is the owner's call, noted in the close-out. The
  same check is step 6 of the quarterly `access-review.md`.
- **Stale cancel dates (D-166, M18-h): a read-only count.** A renewal before M18 cleared `cancelsAt` but kept
  `cancelledAt`. M18 stops new ones and fixes no old ones. Before the deploy, through `railway connect postgres` as
  `raseed_backup` (BYPASSRLS, SELECT only), as for `docs/runbooks/business-metrics.md`; never as an app role or the
  owner (FORCE RLS shows them no rows here) and never as a superuser:

  ```sql
  SELECT count(*) FROM subscriptions
   WHERE "cancelledAt" IS NOT NULL AND "cancelsAt" IS NULL AND status <> 'CANCELLED';
  ```

  Expected `0` (no paying tenants have renewed after a cancel). Record the number in the close-out. A non-zero count
  changes nothing a customer sees: a new cancel overwrites the date, the platform console shows it only on a
  CANCELLED company, the retention clock takes the later of it and the period end, and `billing:refund` no longer
  reuses it (D-166). A fix is the owner's decision (one `UPDATE … SET "cancelledAt" = NULL` with the
  same `WHERE`, in a reviewed migration), not part of a release.

### M19 checks (`docs/M19-CLOSEOUT.md` "Owed to you" §6; D-177, D-181)
- **`bash scripts/ops-job-test.sh` with Docker up.** M19 changed `docker/ops/backup.sh` `run_jobs` (a failed company
  in `billing-sweep` or `terms-notice` fails the reconcile heartbeat) and the script's step 8 cases. **DONE
  2026-12-18, on master (the M19 merge): exit 0**, "PASS: ops image (backup, restore, offsite drill, extraction,
  synthetic, scheduled jobs, database-size alert)", with the `jobs-sweepfail`, `jobs-termsfail` and `jobs-metricsfail`
  cases passing. Re-run it, and log the result in the release's close-out, only if `docker/ops/` or `scripts/*.sh`
  change before the release.
- **Item 2's `staging-smoke.sh` also checks `/api/health` for `X-Robots-Tag: noindex`**, the one indexing line CI's
  image smoke cannot check. **DONE 2026-12-18, on master: exit 0**, "PASS: staging smoke test", its indexing section
  included (noindex on the app paths, 200 and no tag on the landing pages and crawler files, `www` 301 to the apex,
  `/api/health` noindex). Re-run it before the release only if an image changed since. M19 adds no migration.
- **On the Railway `web` service, before its build:** `VITE_STATUS_URL=https://raseed.betteruptime.com`, and
  `VITE_SUPPORT_WHATSAPP` / `VITE_SUPPORT_EMAIL` once chosen. Keep the `www` domain attached to `web` (the 301 lives
  in its Caddyfile).
- **The owner's installed-app check: DONE 2026-12-18 (the `www` redirect stays).** The owner read the installed app's
  address: `raseedstock.com` (the apex). The 301 is site-level, so it also redirects `/api/*` and `sw.js` on `www`: an
  app installed from `www.raseedstock.com` would keep its cached shell, fail to sync (an API POST gets a cross-origin
  301), never update its service worker, and keep queued offline movements in `www`'s storage, which the apex cannot
  read. If any other device turns out to have `www` in its address, sync first if anything is queued, uninstall, and
  reinstall from `https://raseedstock.com`. There are no pilot users otherwise.
- **After the deploy:** `curl -sI https://raseedstock.com/` (no Host override) shows no `x-robots-tag` (if it does,
  Railway presents a different host and the landing is noindexed), and `curl -sI -H 'Host: raseedstock.com' https://raseedstock.com/items` shows `x-robots-tag:
  noindex` and `/` shows none; `www` answers 301 to the apex; submit `/sitemap.xml` in Google Search Console.

### M20 checks (`docs/M20-CLOSEOUT.md` "Owed to you" §2; D-188)
- **Done 2026-12-18: the owner accepted Better Stack's DPA in the account.** The Logs source `raseed-api` (US region `us_west`;
  `europe` was refused) exists and `BETTERSTACK_LOGS_URL` and `BETTERSTACK_LOGS_TOKEN` are already set on the Railway
  `api` service (2026-12-18, `--skip-deploys`), so the release starts shipping. After the deploy, confirm the boot line
  `Raseed API listening on :3000 (production)` is in the `raseed-api` source, then tick checklist 16 line 16 with the
  date. The API boots without the variables if they are removed. M20 adds no migration and changes no ops image.

### M21 checks (`docs/M21-CLOSEOUT.md` "Owed to you"; D-189)
- **Phone-width screenshots, en and ar, at 390 px:** dashboard, item list, item card, movement entry, alerts and the
  landing. The M21 review saw desktop only. Run `e2e/capture-screens.ts` in CI (`playwright.screens.config.ts`) or ask the
  owner for them; look for: the item list's stacked rows (code, name, quantity and unit, Low mark), the item card's
  actions row wrapping without covering figures, the Corrections group and the Transfer button on movement entry, the
  banner's two phrases, the landing hero CTA on one line. Record who looked, and when.
- **`curl -I https://raseedstock.com/favicon.ico` answers 200** with an icon content type (it was 404 before M21).
- **The stale-landing check (D-189 item 8), in two parts.** The automatic apply ships inside M21's bundle, so a browser
  running an older bundle cannot use it (D-189 item 8, limit (b)).
  - **On the M21 release itself:** in a browser that opened the landing before the deploy, a reload may still show the
    old landing; that is expected, not a failure. Close every tab of the site once, then open the landing: the new
    landing shows (four-column feature grid, the item-card preview). From then on that browser holds the M21 worker.
  - **From the next release (M22) on**, in a browser holding the M21 worker (open the landing once before the deploy):
    deploy, then reload the landing once: the new landing shows, with no tab closed. In a second tab of the same browser
    keep a signed-in session with a half-typed movement: it is **not** reloaded. A browser whose worker is older than
    M21 still needs every tab closed once; that is expected, not a failure.
- **M21 adds no migration and no API change**, so the timed rollback drill (section A) can run on this release: web and
  API are compatible both ways.

### M22 checks (`docs/M22-CLOSEOUT.md` "Owed to you"; D-191)
- **CLS on a cold load of the signed-in dashboard (Lighthouse, mobile).** The shell now holds the page and the banners
  until the first `/me` and alerts read settle (cap 800 ms). Expect CLS under 0.1 and LCP no worse than the M12 figure
  by more than the cap; record both, and tick checklist 03 "CLS under 0.1" only with the numbers. Look also for the
  phone header's project chip popping in.
- **The Arabic manifest and an installed app.** In Arabic, the page's manifest link is `/manifest-ar.webmanifest`.
  An app installed before the release keeps its install-time name; whether Chrome picks up the new manifest for it is
  unverified (D-191 item 6): note what you see. A fresh Arabic install shows «رصيد». On a first Arabic load the link
  swaps only after JS runs.
- **Fonts in Arabic and on Android.** In the network panel, the Arabic face is fetched only when Arabic text is on
  screen. On an Android phone (no Arial), look for a visible jump when the web font lands; that is the known limit of
  the metric-matched fallback line.
- **Leave guard in the real app.** Type into the movement form, then tap a nav link: the question appears and Leave goes.
  Save an item and a transfer: no question. Apply an update banner reload with a half-typed form: no browser prompt after
  Reload.
- **Required marks and the summary,** one form each in en and ar, with a screen reader if you have one: "required" is
  read after the label, and the summary takes focus after a failed submit.
- **Blur and the submit click.** On a desktop-width window, type an invalid value into a long form's field (item code,
  quantity, transfer date), then fix it and click Save directly: the first click saves. In Safari on macOS the click
  may still be lost (a known limit, D-191 item 14): note what you see.
- **Arabic copy** added by M22 (the required mark, summary, leave question, four confirmations and the edit-request
  dialog's «إبقاء الطلب», the list-remove sentence about free text, the plan-line sentence, the changed
  `SESSION_REPLACED` and `SUBSCRIPTION_READ_ONLY` texts, the Arabic manifest names) is a draft awaiting the native read
  (D-029).
- **M22 adds no migration and no API change**, so the timed rollback drill (section A) can run on this release.

### M23 checks (`docs/M23-CLOSEOUT.md` "Owed to you"; D-192)
- **Movement entry with the bottom bar, on an Android phone (Chrome), about 360 px wide** (the owner's run, R24). Sign
  in as a storekeeper.
  - The bar at the foot shows Record movement, Transfers, Items and Alerts, with the open-alert count.
  - On movement entry, Save sits directly above the bar.
  - Tap the quantity field: the keyboard comes up and the focused field stays visible above it. Note whether the bar
    shows above the keyboard or stays behind it; behind it is expected (D-192 ruling 2).
  - Close the keyboard: nothing jumps, and the first tap on Save saves.
  - Open the menu: the bar cannot be reached while the drawer is open.
  - Note how a two-line label ("Record movement" in Arabic) fits the bar.
- **Cards on a phone held upright.**
  - Assets shows name, total, assigned and available as a card.
  - The item card's movements show date, type, quantity and running quantity.
  - Turn the phone sideways: the full table shows.
  - Repeat once in Arabic: each label reads before its value, right to left, with Western digits.
- **A report sorted, exported and printed (desktop).**
  - Sort a flat report (Stock on hand) by quantity, then again to reverse it. The header shows the direction, and the
    address carries `sort` and `dir`.
  - Download the PDF and the Excel file: both keep the server's order, not the sort on screen.
  - Print the report from the browser: no bottom bar on paper, and the table is not cut to a scroll box.
  - Check by eye that the inactive sort icon (the faint up-and-down arrow) is clearly visible against white.
- **Remembered filters.**
  - Choose a report and project, a transfer status and an audit-log entity.
  - Leave each screen and come back: the filters are back as chips, and the dates are back to the screen's default.
  - Remove a chip: the list reads again.
  - Open the dashboard's "in transit" link: it shows in-transit transfers whatever was remembered.
  - Sign out and sign in again: no filter is remembered.
- **The dashboard's movers range.** Choose Last 7 days: the caption names the days the server used, and the movers link
  opens the report on the same days.
- **Movement entry's summary.** Submit an empty movement: the summary takes focus and lists each problem in the page's
  order. On a desktop window, fix a field and click Save directly; in Safari on macOS the first click may be lost (a
  known limit, D-192 item 14), so note what you see.
- **Arabic copy** added by M23 is a draft awaiting the native read (D-029). It covers the sort labels and announcements,
  the chips and "Clear all", the date presets, the bar's name «روابط سريعة», the dashboard range caption, the
  item-form messages and "Load more" on import history.
- **M23 adds no migration**, and its two API changes are additive and opt-in, so the timed rollback drill (section A)
  can run on this release. After a rollback of the web, stored filters (`raseed.filters.*`) are not cleared at sign-out
  until the newer web returns (`docs/M23-CLOSEOUT.md`).

### M23-b checks (`docs/M23B-CLOSEOUT.md` "Owed to you"; D-193)
- **The migration.** `20261219100000_m23b_docno_search` only adds two indexes, so it is expand-only: it may apply
  before or after the new API, and the previous release's API runs on it unchanged.
  - **Confirm that `movements` is still small** before the release. The migration is a plain `CREATE INDEX IF NOT
    EXISTS`, which blocks writes to the table while the index builds (a brief pause at pilot size).
  - If the table has grown, build the two indexes by hand first with `CREATE INDEX CONCURRENTLY` under the names the
    migration uses (`transfers_companyId_docNo_search_idx`, `movements_companyId_docNo_search_idx`, definitions in the
    migration file). The migration's `IF NOT EXISTS` then does nothing (the rule in `docs/OPERATIONS.md` §4).
- **`EXPLAIN` of the two document-number queries** on production-sized data (the owner's or a rehearsal's job). The
  queries are in `apps/api/src/search/search.service.ts` (`transfers` and `movements`). Neither the load test nor any
  e2e checks this.
  - **Corrected (D-195; "The controller's results" below):** the instruction that stood here, that the plan must show
    the matching new index, is wrong for the app. Run as `raseed_app` with the tenant set, `lower("docNo") LIKE …`
    cannot be an index condition under RLS, so neither index is used for the match; expect the tenant's rows to be
    reached through a `companyId` index and filtered, and record the time. Run each with a literal pattern such as
    `'grn-%'`.
  - Then run the same query as a prepared statement, the way the API sends it: `PREPARE q (uuid, text) AS …`, then
    `EXECUTE q(…)` six times, then `EXPLAIN EXECUTE q(…)`. Postgres may switch to a generic plan after the fifth
    execution, and a generic plan cannot use a prefix index for a parameterised `LIKE`. If the sixth plan is a
    sequential scan, write that down: the route still works, and it is slower on a large table.
- **Search as a manager, on a phone (Android, Chrome, about 360 px wide), in English and then in Arabic.** Sign in as a
  stores manager and again as management.
  - Open the search button in the top bar. The box has the focus, and "Type at least 2 characters." reads under it.
  - By item: type the start of an item's code, and then a word of its name. The Items group lists it; opening it shows
    the item card.
  - By transfer number: type the start of a transfer's document number, in lower case. The Transfers group shows the
    number, the status, both project names and the day; opening it shows the transfer.
  - By receipt number: type the start of a receipt's document number. The Movements group shows the number, the type,
    the item, the project and the day; opening it shows that item's card on that project and that day.
  - Escape once closes the result list and keeps the text; Escape again closes the dialog and the focus returns to the
    button.
  - Turn the network off (aeroplane mode): the dialog says "Search needs a connection." and sends nothing.
  - In Arabic, the document numbers read left to right inside the right-to-left lines, and nothing scrolls sideways.
- **A storekeeper and an accountant see no search button.**
- **Arabic copy** added by M23-b is a draft awaiting the native read (D-029): the search button and title, the box
  label and its hint, the group names, «غير نشط», the route line, the nothing-found line, the count announcement (six
  plural forms), the offline line, the results label and «إغلاق».
- **M23-b adds no breaking change**, so the timed rollback drill (section A) can run on this release. The route is
  new and additive, and an older web never calls it. Rolling the API back leaves the two indexes in place; nothing
  else reads them.
- **The controller's results, 2026-12-19, with a correction (D-195; update note under D-193).**
  - Production `movements` held 1,983 rows (1.3 MiB), 168 of them with a `docNo`, and `transfers` held 0 rows. The
    plain index build is therefore safe: the write block lasts a fraction of a second.
  - **Correction:** the `EXPLAIN` check above was run by the controller in a throwaway `postgres:16` container as the
    owner role, without `raseed_app` and without FORCE row-level security. There both document-number queries used the
    new indexes with a literal pattern, and still did on the seventh prepared execution; under
    `plan_cache_mode = force_generic_plan` the movements query fell back to the company-and-date index and took about
    0.2 s at 100,000 rows for one company, and a prefix matching 50,000 rows took about 0.25 s. **Those results do not
    describe the app.** M24's `EXPLAIN` as `raseed_app` (Task 8) shows that under RLS `lower("docNo") LIKE …` cannot be
    an index condition (`lower(text)` and `textlike` are not leakproof): neither index is used for the match, and the
    tenant's rows are reached through a `companyId` index and filtered. The search answers correctly; at today's size
    the cost is negligible. The fix is owed (`docs/M24-CLOSEOUT.md`). The `EXPLAIN` step above, if repeated, must run
    as `raseed_app` with the tenant set (`SET ROLE raseed_app; SELECT set_config('app.current_company_id', …)`) to mean
    anything.
  - **Still owed by the owner:** the search pass on a real phone, after the release.
  - **The Arabic copy was approved by the owner on 2026-12-19** (M23-b, and D-194's phrase).

### M24 checks (`docs/M24-CLOSEOUT.md` "Owed to you"; D-195)
- **The migrations.** `20261220100000_m24_fk_indexes`, `20261220110000_m24_ledger_checkpoints` and
  `20261220120000_m24_explain_indexes` are expand-only: either deploy order with the API is safe, and the previous
  release's API runs on them. All indexes are plain `CREATE INDEX IF NOT EXISTS`; confirm `movements` is still about the
  size above (1,983 rows on 2026-12-19) before the release, or build the two partial `movements` indexes by hand first
  with `CONCURRENTLY` under the migration's names (`docs/OPERATIONS.md` §4).
- **After the deploy, `ledger-reconcile` reports no `checkpoint.*` field.** After the next 6-hourly run, the `reconcile`
  heartbeat is green and the API's log has no `reconcile mismatch … field=checkpoint.` line. A
  `checkpoint.*` finding means a stored checkpoint disagrees with a fresh replay; nothing is repaired automatically,
  and the next save does not heal it (it resumes from the stale checkpoint). Once the cause is found, run
  `node dist/scripts/valuation-recompute.js --company <companyId> --item <itemId>` (a dry run; it lists the ledger,
  with a `checkpoints N mismatch(es) with a whole replay` line when only the checkpoints differ), then the same with
  `--execute`, then the dry run again for `0 ledger(s) drifted` (`docs/runbooks/monitoring.md` "Scheduled jobs").
- **Set `DB_CONN_ALERT_PCT=80` on the `backup` service** (`DB_SIZE_HEARTBEAT_URL` must already be set), then read the
  next run's log: one line `backup: database connections U of N usable (alert at 80%)`, and the `db-size` heartbeat
  green. Note the two figures in `docs/operations-log.md`.
- **Fill the capacity estimate's last blank** in `docs/INFRASTRUCTURE.md` §5: `MONTHLY_BILL_USD`, after the first full
  billed month. The other four were recorded there on 2026-12-19 (`max_connections` is 500).
- **Nothing changes on screen,** so there is no Arabic copy to read. The first save on a large ledger after a rollback
  and roll-forward is a full replay (D-195 ruling 12): slower once, never wrong. The timed rollback drill (section A) can
  run on this release.

### M25 checks (`docs/M25-CLOSEOUT.md` "Owed to you"; D-196)
What CI does not prove, for the release that carries M25:
- **The migration.** `20261221100000_m25_drop_docno_search_indexes` is two plain `DROP INDEX IF EXISTS`
  (`movements_companyId_docNo_search_idx`, `transfers_companyId_docNo_search_idx`). It takes a brief lock on
  `movements` and `transfers`, both small (production `movements` about 2,000 rows on 2026-12-19). Contract-only on
  indexes no code names: either deploy order is safe. After the deploy, confirm it applied: `SELECT indexname FROM
  pg_indexes WHERE indexname LIKE '%docNo_search%';` returns no row.
- **The search still answers.** Signed in as a manager, search the start of a known document number: the movement or
  transfer is found, as before the release.
- **The budget figure on the released build.** The `web` build log on Railway prints `initial JS: N KB gzip of 210.00
  KB`. It passes when N is under 210; the expected figure is about 205.65 KB. Over 210 KB the build fails and the
  deploy does not happen.
- **The release notes:** `pnpm release:notes release-2026-12-19` (item 16), attached to the release record.
- **The SBOMs:** the three `sbom-*.spdx.json` artifacts downloaded from the M25 pull request's final green run into the
  release record (item 16).
- **Validation messages in both languages.** zod 4 renamed some codes. On a real form (a new item saved empty, then a
  sign-in with a two-letter identifier), in English and in Arabic, each field shows its own message and the summary
  counts the same problems as before (3 on the empty item form).
- **A phone offline across the deploy.** Queue a movement on a phone while it is offline before the deploy, bring it
  online after: the command syncs (the sync schemas accept what zod 3 accepted, including dates without seconds).
- **No eval under the Content-Security-Policy.** There is no CSP report endpoint (no `report-uri` in
  `apps/web/security-headers.ts`), so check in the browser: with the console open, load `/` signed out and the
  dashboard signed in, in a fresh tab; there is no "unsafe-eval" or `script-src` violation (as in the live CSP walk,
  item 23).
- **After the release:** rewrite the upgrade fixture against the new release schema (Gates, item 1; M25 Task 1 is the
  worked example).

### M26 checks (`docs/M26-CLOSEOUT.md` "Owed to you"; D-197)
What CI does not prove, for the release that carries M26. Release the API first, then the web
(`docs/DEPLOY-RAILWAY.md` section 5): the metrics week schema is strict but binds only the API's output, so an old console
works with the new API, and the new console shows zeros and dashes on the Metrics page against an API without the M26 keys.
- **The two migrations.** `20261222100000_m26_signup_source` adds `companies."signupSource"` and
  `20261222110000_m26_sync_outcomes` adds `company_activity_weeks."syncApplied"` and `."syncRejected"`. Both are plain
  `ADD COLUMN` (the second with `NOT NULL DEFAULT 0` on a small table) and expand-only: the previous release's API runs
  on them. After the deploy, confirm both applied: `SELECT column_name FROM information_schema.columns WHERE
  table_name IN ('companies', 'company_activity_weeks') AND column_name IN ('signupSource', 'syncApplied',
  'syncRejected');` returns three rows.
- **The help centre opens signed out, and is not indexed.** In a private window, open `https://raseedstock.com/help`:
  the index lists ten articles. Open one from the list and one by its address (`/help/getting-started`). In the
  browser's network panel the page's response carries `X-Robots-Tag: noindex` (as the Caddyfile sets for every path
  outside the indexable list, D-177), and `https://raseedstock.com/sitemap.xml` does not list `/help`.
- **Search.** On `/help`, type a word from an article ("valuation", or "transfer"): the list narrows and the match is
  announced; type a nonsense word: the empty state shows.
- **An article in Arabic.** Switch the language to Arabic: the index and an article read right to left, and the
  article's links open the app's screens. A native reader should read the Arabic articles once (the owner's item,
  `00-OWNER-ACTIONS.md` section 6).
- **The two tips.** Signed in as a manager, on an item card press "?" beside the average cost: a note opens with a
  "Learn more" link to `/help/valuation`; Escape closes it. On Transfers, press the in-transit "?" under the page
  header: its link opens `/help/transfers`. On a real phone, the "Learn more" link opens from a tap (the iPhone case
  is reasoned, not tested on a device).
- **Signup with and without a source.** Sign up two test companies in a private window, one choosing "Friend or
  colleague" and one leaving the question empty. In the platform console, reload the Metrics page: the "Signups by
  source" table counts one more under "Friend or colleague" and one more under "Not given", and the weekly table has a
  "Sync issue rate" column (a dash while no command has been counted). The source is counted from the companies
  themselves, so no rollup run is needed.
- **The sync counts.** On a phone, save a movement offline and bring the phone online. Reload the Metrics page: the
  current week's "Sync issue rate" is a percentage (0% for a healthy sync), not a dash. A rejected command raises it;
  it is never raised by a duplicate or by a read-only subscription (D-197).
- **A maintenance window set and cleared.** Follow `docs/runbooks/maintenance-window.md` once with a window a few hours
  ahead: set both variables, press Deploy, and see the bar in a private window (a fresh sign-in, which may ask for the
  second factor); dismiss it, reload, and see it stay hidden (the dismissal is per browser, not per user); remove both
  variables, press Deploy, and see it gone in a private window. A pair of variables left in
  Railway is an announcement of a window that is over.
- **The welcome email arrives once.** Sign up a real mailbox you can read, then verify the address: one email "Welcome
  to Raseed: your first steps" arrives after the verification, listing the guide's five steps in its order (the
  company settings first) with a link to `/help/getting-started`. Open the
  verification link again: no second welcome.
- **The release's What's new.** `/help/whats-new` (both languages) has an entry for this release (section A).

### M27 checks (`docs/M27-CLOSEOUT.md` "Owed to you"; D-198)
What CI does not prove, for the release that carries M27. The API and the web can go in either order: `invited` is a
new key the old web ignores, and the new web reads it from an API that sends it.
- **The migration.** `20261223100000_m27_notice_kinds` only widens `billing_notices_kind_check`. After the deploy:
  `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'billing_notices_kind_check';` lists
  `MAINTENANCE` and `PAYMENT_FAILED`.
- **An invite.** Signed in as management, add a test user with a mailbox you can read: one email "You have been invited
  to Raseed by {company}" arrives; its link opens "Set your password"; setting one signs you in with it; the link then
  says it has expired or was used. The dialog in the app said the link was sent and kept the temporary password behind
  a button. Add a user with only a phone: the old dialog, no email. Deactivate the test users afterwards.
- **A maintenance window now emails everyone.** Setting the two variables (the M26 check above, or a real window)
  mails every active user of every company within 6 hours. Do not set a test window on production; check the email on
  a staging copy, or with a real window you mean to announce.
- **A failed payment.** Superseded by M31: for a company Paddle charges, Raseed sends one email per failed renewal and
  Paddle sends its own (D-208). See "M31 checks". (The old step, cancelling an M-Pesa prompt, never worked: Paystack's test mode has no
  failing M-Pesa number.)
- **Support.** Help & support shows WhatsApp `+254 795 029 950`, "Monday to Friday, 08:00 to 17:00, Nairobi time" and the one-business-day reply line, in both
  languages; the landing page's second button is "Chat on WhatsApp". If `VITE_SUPPORT_WHATSAPP` is set on the `web`
  service, it wins; remove it or set it to `254795029950`.
- **The release's What's new.** `/help/whats-new` (both languages) has the M27 entries.

### M31 checks (Paddle; plan tasks 13 and 14, D-201 to D-204)
In Paddle's test mode, on a new trial company, in English and once more in Arabic. Any name, any future expiry date and
CVC `100`. Cards: `4242 4242 4242 4242` works; `4000 0000 0000 0002` is declined; `4000 0027 6000 3184` works first and is
declined at the renewal.
- **A declined first card.** Subscribe with the declined card: Paddle refuses it and the company stays on its trial.
  **Done 2026-12-23**, and a second card then subscribed.
- **Subscribe**, monthly and (another company) yearly, once with an extra user and an extra project. Billing shows the
  plan, the next payment with tax, and the payment with its invoice. Unused trial days are added to the first period.
  **Done 2026-12-23**, monthly and yearly, without add-ons.
- **Change (D-229).** A larger plan now, and one with the next payment; a smaller plan; fewer seats and projects; monthly to annual and back; undo. Each
  confirmation shows what is paid today and at the next payment. Then let one renewal happen and check the plan, the limits and Paddle's items.
- **The smallest charge (D-204).** Add one extra user in the last day and a half before a renewal: the confirmation says
  USD 0.70 before tax and why, and the user can be added at once. **Done 2026-12-23** on the live site in test mode: the subscription's next payment was
  moved to 24 hours ahead in Paddle (`next_billed_at`, `do_not_bill`), one extra user cost USD 0.70 plus 0.08 tax and was
  added at once, and the date was moved back.
- **Cancel, undo, and cancel in Paddle's own portal.** Billing follows each one. **Done 2026-12-23**: cancelled in the portal,
  undone in the app, in Arabic. An ended subscription still offered the undo; fixed in D-208.
- **A declined renewal**, to the end: grace, then read-only, then a new card brings the company back. **Started 2026-12-23:**
  declined, grace and the red notice seen. Read-only is due 2026-12-28 14:26 UTC; do not change that card before then.
- **The failed-renewal emails (D-208).** Ours arrives within about 6 hours of the failure. Paddle's comes after its first
  retry ("Your ... subscription payment failed"). Do not count on seeing Paddle's in test mode: its guide says it is sent
  there, but the owner found no Payment Recovery settings in our test account (2026-12-23), and none had come.
- **A full and a part refund** in Paddle: both appear in the console and on Billing, and access does not change.
  **Done 2026-12-23** on Billing: USD 20 of a monthly payment, and a whole yearly one.
- **The daily check.** After the next 00 UTC run, no `paddle mismatch` line in the API log.

### M14 prerequisites (`docs/M14-CLOSEOUT.md` "Owed to you")
4. **`TENANT_MFA_KEY` on `api`** (`openssl rand -base64 32`, different from `PLATFORM_MFA_KEY`; a copy in
   `out/railway/tenant-mfa-key.txt`). **Without it the API does not boot.**
5. **`AUTH_DATABASE_URL`'s `connection_limit` from 5 to 10** (D-111).
6. If `MIN_CLIENT_LEVEL` is pinned on Railway, raise it to 2 only after the web release is live (D-103).

### M15 prerequisites (`docs/M15-CLOSEOUT.md` "Owed to you", items 2 to 8)
7. **`JOBS_TOKEN`** on both `api` and `backup`, the same value. **`JOBS_URL`** on `backup` (the API's private address,
   no `/api`).
8. **`RECONCILE_HEARTBEAT_URL`** on `backup`: a new Better Stack heartbeat, period 6 h, grace 1 h
   (`docs/runbooks/monitoring.md`).
9. **`JOBS_SKIP_COMPANY_IDS`** on `api`: the "Raseed Synthetic" company id. Leave `JOBS_HOUR_UTC` unset.
10. **`EMAIL_PROVIDER=resend` stays set** on `api`, with `RESEND_API_KEY`. If it is unset, no price notice or receipt
    is ever sent (`docs/DEPLOY-RAILWAY.md`).

**The M15 backfill's month approximation (audit 11c, M17 Task 18).** `20261215100000_m15_plan_prices` backfills
`subscriptions."periodStartsAt"` as `periodEndsAt` minus one interval, and `20261215110000_m15_previous_period_start`
and `20261215120000_m15_earlier_period_starts` follow the same rule. The date only picks a price row, so it is wrong
only if `plan_prices` holds a non-baseline row dated between the real and the approximate period start. Before a
release that carries M15 there is nothing to run: production is on M13, `plan_prices` does not exist yet, the same
migration creates it with one baseline row per plan (in effect since the epoch), and `billing:set-price` ships in the
same image. So every backfilled date picks the baseline by construction. Item 19 confirms it after the deploy. Do not
run `billing:set-price` between a partial deploy and that check.

### M16 prerequisites (`docs/DEPLOY-RAILWAY.md`, D-138, D-140)
11. **`RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` on `api`** (`docs/DEPLOY-RAILWAY.md` §3, "Draining window"). Without
    it the graceful shutdown does nothing in production.
12. **The database-size alert** (optional, recommended):
    - create a Better Stack heartbeat `db-size` (period 6 h, grace 1 h);
    - on `backup`, set `DB_SIZE_HEARTBEAT_URL` to it and `DB_SIZE_ALERT_MB` to about 80% of the Postgres volume;
    - leave `BACKUP_DATE` and `BACKUP_HOUR` unset (`docs/runbooks/monitoring.md`, "Database size").
13. **Release order (M16-a, D-144).**
    - M16 makes the `plans` price columns nullable and stops reading them. The migration that drops them (M17) ships
      only in a later release, once an M16 container is live. Never in the same release. **It is not on the M17
      branch (ruling M17-b):** it is its own PR, opened only after the owner confirms an M16+ container is live.
    - Until then `prisma migrate diff` shows eight `DROP COLUMN`s on `plans`. That is expected.
    - **The `platform_audit_logs` index (M16 final review M4).** `20261215190000_m16_legal_acceptance` builds a
      partial index with a plain `CREATE INDEX`, which blocks platform audit inserts while it builds (they are
      best-effort, so rows are lost, not requests). Before the deploy, count the rows (`railway connect postgres`):
      `SELECT count(*) FROM platform_audit_logs;`. If it is large (over about 1 million), build the index by hand
      first, as the superuser or `raseed_owner`, on its own: `CONCURRENTLY` cannot run inside a transaction, so not
      in a `BEGIN` block.

      ```sql
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "platform_audit_logs_company_id_unapplied_resolved_idx" ON "platform_audit_logs" ("company_id")
        WHERE "action" = 'PAYMENT_UNAPPLIED_RESOLVED';
      SELECT indisvalid FROM pg_index
       WHERE indexrelid = '"platform_audit_logs_company_id_unapplied_resolved_idx"'::regclass;   -- must be t
      ```

      A failed or cancelled `CONCURRENTLY` build leaves an INVALID index, and the migration's `IF NOT EXISTS` would
      accept it silently. If `indisvalid` is `f`, drop it with
      `DROP INDEX CONCURRENTLY "platform_audit_logs_company_id_unapplied_resolved_idx";` and build it again. With a
      valid index in place, the migration's statement does nothing. The three M16 indexes of
      `20261215180000_m16_carryover` are on small tables and need no hand build.
14. **Terms stay dormant until the owner publishes a version.** There is no `LEGAL_VERSIONS` constant any more (M17c,
    D-161): with no `terms_versions` row the checkbox, the banner and the emails are off, and deploying switches
    nothing on. Publishing is the platform CLI `legal:publish`, run by the owner **after counsel's text** is approved
    (`docs/runbooks/legal-publish.md`: dry run, then `--execute`). Before publishing:
    - **`RESEND_WEBHOOK_SECRET`** is set on `api` and the Resend endpoint
      `https://raseedstock.com/api/webhooks/resend` exists with its events. Without it the terms emails keep only their
      send result, no delivery status. Then check one real event's `email_id` against the stored send id
      (`legal-publish.md`, "Delivery status").
    - **`EMAIL_PROVIDER=resend`** is set (item 10): with no provider, nothing is claimed or sent.
    - **Every version is emailed, minor ones too** (D-161, final review I2): the emails run from publishing until the
      effective date, or for 14 days if that is later, so `--effective-at now` still emails every manager. Publish the
      **first** version as material (30 days' notice): existing customers ticked nothing at signup.
    - **What still blocks publishing (all owner or counsel):**
      - counsel's approved Terms, Privacy Policy and DPA text (the drafts are in `docs/legal/drafts/`);
      - the owner's Arabic text of the Terms and the owner's native read of the new Arabic copy (see the "M17c
        (2026-12-17)" addendum in `docs/M17-CLOSEOUT.md`);
      - the owner's words for the banner after the effective date (the past-tense line), and for the email copy beyond
        the owner's one sentence (the refund rule and the continued-use sentence), for owner and counsel;
      - the owner's answer on a cancel date attested after the effective date (`docs/runbooks/refunds.md`).
    - **M17, M17b and M17c ship in one release,** and **the web and the API are deployed together** (the web parses
      `GET /legal/status` strictly; the reshaped answer and the removed `POST /company/terms-acceptance` break an older
      web or API).
    - **M17c migrations (all expand-only, in order):** `20261216120000_m17c_terms_refunds` (the five new tables and the
      `payments_companyId_id_key` index), `20261216120500_m17c_fixes`, `20261216120600_m17c_material_pending`,
      `20261216120700_m17c_send_attempts` and `20261217120000_m17c_refund_month_end` (widens the CHECK on
      `payment_refunds.endAccess` to accept `MONTH_END`: without it every `billing:refund --end-access month-end`
      fails, the usual mode for a TERMS_CHANGE refund of unused months). `db:release` applies all five.
    - **Unchanged:** a refund of a bank payment is paid by hand and recorded with `billing:refund` (`refunds.md`), whose
      `billing:refund-unused` predecessor no longer exists.
15. **Privacy CLIs.** No production `tenant:delete --execute` until counsel answers on billing records
    (`docs/runbooks/tenant-deletion.md`, D-133). The CLIs ship in the image but run only on request.

## B. The release

16. The owner merges the PR, then `git push origin origin/master:release`.
    - **Before the push, write the release notes**: `git fetch origin && pnpm release:notes <previous release tag>`
      (to `origin/master` by default). Read them: a line under "Unlabelled" is a commit with no conventional subject,
      and "Breaking" must match what the close-out says. Keep the output with the release record.
    - **Download the SBOMs**: `ci.yml` runs on pull requests and `workflow_dispatch` only, so the merge commit and the
      commit pushed to `release` have no run of their own. Take the final green `ci.yml` run of the last milestone PR
      merged into the release (find it with `gh run list --workflow ci.yml --branch <milestone branch> -L 5`); its
      `images` job attached three artifacts, kept 90 days, so fetch them into the release record before they expire:
      `gh run download <run id> -n sbom-api.spdx.json -n sbom-web.spdx.json -n sbom-ops.spdx.json -D out/releases/<tag>/`.
      With several `-n` names each file lands in a subdirectory named after its artifact
      (`out/releases/<tag>/sbom-api.spdx.json/sbom-api.spdx.json`).
      - That SBOM describes the build of that PR's checkout, not the exact released tree. A `pull_request` run builds
        the PR head merged into master as master stood when the run started: it includes every PR merged before that
        run and nothing merged after it. For the exact
        tree, start a run by hand: `gh workflow run ci.yml --ref <branch or tag>` (a manual run classifies every path as
        code, so `images` runs), then download from that run.
    - **Tag it** (checklist 20, "Release tags"), once the push is accepted:
      ```bash
      git fetch origin
      git tag -a release-YYYY-MM-DD origin/release -m "Release YYYY-MM-DD: <milestones>"
      git push origin release-YYYY-MM-DD
      ```
      Today's date, UTC; a second release the same day adds `-2`. Put the tag name in the close-out.
17. Watch the `api` deploy. The pre-deploy `npm run db:release` applies the migrations in a UTC session (D-119), then
    the plan seed. `/health` must pass before traffic moves.
    - **Deploy the API before the ops image** (`backup`, M17). The new cron calls `POST /jobs/terms-notice`, which an
      older API answers 404 (the jobs run then fails and pings the reconcile heartbeat `/fail`), so `backup` goes live
      only after this `api` deploy is healthy.
    - M15: nine migrations, `20261215100000` to `20261215170000`.
    - M16: `20261215180000_m16_carryover` and `20261215190000_m16_legal_acceptance`.
    - M17 (if released with these): `20261216100000_m17_carryover` (expand-only).
    - M17c: `20261216120000`, `20261216120500`, `20261216120600`, `20261216120700` and `20261217120000` (item 14).
      M17, M17b and M17c are one release; deploy `api` and `web` together, and `api` before `backup`.
    - M18: `20261218100000_m18_metrics_rollup` (expand-only: two new tables). The new cron calls
      `POST /jobs/metrics-rollup` on its 00 UTC run, which an older API refuses (422, an unknown job name), so again
      `api` before `backup`.

## C. After the deploy

18. **Health and monitors.** `https://raseedstock.com/api/health/ready` answers 200. Better Stack: "API ready", "Web"
    and the payment webhook monitor are up; the `synthetic` and `backup` heartbeats are up.
    - The synthetic tenant's trial lapses about 2026-12-18; check its heartbeat after that date (checklist 16).
19. **Prices.** `railway ssh --service api -- node dist/scripts/set-plan-price.js list` shows the baseline prices
    (`docs/runbooks/plan-prices.md`; `docs/M15-CLOSEOUT.md` item 9), and **only** the baseline rows: one per plan, in
    effect since the epoch. That is the check that the M15 backfill's month approximation was harmless (the note under
    "M15 prerequisites"; audit 11c). Any other row is a finding: stop and compare each company's `periodStartsAt`
    with its real period start before setting new prices.
20. **Time zone.** Production `SHOW TimeZone` through psql. It is not blocking since `db:release` pins UTC
    (`docs/M15-CLOSEOUT.md` item 10).
21. **Jobs.** After the next cron run (or a manual job call), the `RECONCILE_HEARTBEAT_URL` heartbeat is green and the
    `backup` log shows `jobs:` lines with no failure (`docs/runbooks/monitoring.md`, "Scheduled jobs").
    - **Done 2026-12-18, the 12:30 UTC run:** `jobs:` lines for billing-sweep, terms-notice and ledger-reconcile, each
      "0 findings", then `jobs: done, nothing found`; the `reconcile` heartbeat is up.
22. **Backups (M16).**
    - The `backup` log shows `backup: wrote daily/YYYY-MM-DDTHH.dump.age` (hour-stamped, D-140).
    - With item 12 done, it also shows `backup: database size N MB (limit L MB)` and the `db-size` heartbeat is up.
    - **Done 2026-12-18, the 12:30 UTC run:** `backup: wrote daily/2026-12-18T12.dump.age (459096 bytes)` and
      `backup: database size 13 MB (limit 4000 MB)`; the `backup` and `db-size` heartbeats are up.
23. **M14 post-release checks** (`docs/M14-CLOSEOUT.md` "Owed to you" 4 and 5):
    - `curl -X POST -H "Origin: https://raseedstock.com" https://raseedstock.com/api/auth/refresh` with no cookie
      answers 401;
    - the HTTP → HTTPS redirect;
    - a securityheaders.com grade;
    - a live CSP walk through the app;
    - a screenshot of the refresh cookie's attributes;
    - one live forgot-password email reaching an inbox.
    - **Done 2026-12-18 after the M14 to M20 release:**
      - **Before the walk:** refresh with no cookie 401; HTTP to HTTPS 301; `www` 301 with the path and query kept. securityheaders.com grade **A+** (the owner); the verification and forgot-password emails reached the owner's inbox (the owner); a second pair sent later the same day with the account in Arabic arrived in Arabic, in the inbox, not spam (the owner; closes checklist 08:76).
      - **Live CSP walk** (Claude in the owner's Chrome, as a STORES_MANAGER; the app reported build `a0d8dad3`): every sidebar page, the account, sync, import guide, new item, new transfer and item card pages, the Help & support and Report a problem dialogs, and the Arabic switch and back. A `securitypolicyviolation` listener recorded **no violations**; a full reload loaded all 42 requests with 200, including the fonts, the service worker script and Sentry's ingest. Not walked: the admin-only settings (billing, company, custom fields, audit: a stores manager is sent to the dashboard) and the PDF and Excel downloads. Walk those as an admin on the next release.
      - **Refresh cookie:** page scripts see no cookie (`document.cookie` and `cookieStore` are empty), so it is HttpOnly; the session survived a reload through `__Host-raseed_refresh`, which Chrome stores only when it is Secure, Path=/ and has no Domain. SameSite=Lax is pinned by `apps/api/src/auth/refresh-cookie.test.ts`. The DevTools screenshot is the owner's to take.
    - **Item 20 done 2026-12-18:** production Postgres `SHOW TimeZone` = `Etc/UTC`; the API's boot line also reports all three sessions in UTC.
24. **Dated follow-up** (M14): 30 days after the M14 release, make the refresh token's `iss`/`aud` strict and stop
    reading the legacy `raseed_rt` cookie (D-108).

**Once: a timed rollback drill** (checklist 20, "Rollback performed once; time recorded"). There is no staging, so it
runs on production, on the first release whose web and API are compatible both ways: no entry in
`docs/API-CHANGELOG.md` and no migration. Never on the M14 to M18 release: its web and API change together, so rolling
`web` back alone would break it. In Railway, `web` → Deployments → redeploy the previous deployment. Time it from the
click to the old build answering (a fresh load shows the old release in "Help & support" → "Report a problem", line
`app:`), then redeploy the current one the same way and time that too. Write both times and the date in the
close-out. Procedure and limits: `docs/DEPLOY-RAILWAY.md` §9 and `docs/runbooks/rollback.md`.

## D. Manual QA on real devices (checklist 18)

There is no staging environment (retired 2026-12-10), so this runs on `raseedstock.com`.

**[owner]** Pick the company it runs in:
- never the "Raseed Synthetic" tenant, which is the monitoring check;
- never a customer's company.

25. **Release checklist on a real Android phone (Chrome) and a desktop browser.** For each device:
    - sign in;
    - install the PWA (Android: the install banner after the first write; desktop: the browser's install button);
    - record a receipt, an issue and a transfer dispatch and receive, online;
    - switch to airplane mode (phone) or disconnect (desktop), record a receipt and an issue, reconnect, and watch them
      sync (`/sync` shows nothing waiting);
    - download a report as PDF and as Excel;
    - check the subscription banner matches the company's state;
    - **the update flow:** on a device that had the app open (or installed) from before the deploy, the "New version
      available" banner appears; press Reload, and "Help & support" → "Report a problem" shows the new release on
      its `app:` line (the deployed commit). A device that shows no banner after a full minute and a navigation is a
      finding (checklist 20, "service-worker update flow tested on each release");
    - repeat the main path once in Arabic (right to left, Western digits).

    Who: the partner on Android, the owner on desktop (audit-18 recommendation).
26. **Arabic walkthrough by the business partner.** The new screens and copy of the release, plus the billing emails
    and the invoice and report samples (`docs/M15-CLOSEOUT.md` item 19; D-029: welcome, not blocking).
27. **Exploratory session on the newest feature.** Half an hour by a person who did not build it, trying to break the
    release's main new feature.

## E. Record it

In the release's close-out (or a dated note in `docs/incidents/` if something broke), one line each:
- the CI run link;
- the date and who ran items 25 to 27, on which devices;
- what failed and what was done about it.

Checklist 18's three "Manual QA before each release" lines are ticked with the first such record.
