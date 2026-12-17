# M7 close-out — pilot migration, hardening, performance, backup and deployment

Written at the end of the M7 session so the next one can start from this file rather than from
the ledger. Branch `m7-pilot-deploy`, off `master` at `dbf76fb` (M6 merged). Its commits run from
the plan (`74a9fd6`) through:
- the M6 leftovers: the archive control and `platformAdminId` on effect audits (Task 1);
- the pilot migration script and data quality report (Task 2);
- the pilot loader (Task 3);
- hardening (Task 4);
- the performance spec (Task 5);
- the production images, Railway config and the staging smoke test (Task 6);
- backup, restore, the drill and the operations runbook (Task 7);
- the final fix wave after the whole-branch review;
- local staging behind a Cloudflare tunnel (Task 9, added by the owner's decision);
- this close-out (Task 8).

`git log --oneline dbf76fb..m7-pilot-deploy` lists them. M7 is HANDOVER §16 row M7 ("Pilot
migration script + data quality report, hardening, performance pass, backup/restore doc, deployment
on Railway"; done when "client data live in a staging tenant"), §13, §14 and the last unticked line
of §17.

The binding spec is still `HANDOVER.md`. Where this file disagrees with it, HANDOVER wins.

**M7 and Railway.** The plan said the close-out "must not call M7 done" until the owner deployed
to Railway (Ruling M7-a). The owner changed that on 2026-12-04: no Railway deploy in M7. Client
testing runs on the local production stack behind a free Cloudflare quick tunnel, and Railway is
for shipping. With that amendment, the done-when is met. The pilot is live in a staging tenant on
that stack: 647 items, 1,983 movements, company ACTIVE until 2027-03-11 (D-062). What Railway still
needs is listed under "Owed to you".

## State of the suites

These counts were taken at this close-out, on `4039336` plus the close-out's own CI change. The
steps ran in `.github/workflows/ci.yml` order, each green before the next started:
1. the check job: `pnpm lint` (includes `lint:rtl`), `pnpm typecheck`, `pnpm lint:rtl:test`,
   `pnpm test:e2e:guard`, `pnpm -r test`
2. the e2e job: `pnpm --filter @raseed/api test:e2e`, run alone, with
   `NODE_OPTIONS=--max-old-space-size=4096`
3. the browser job: `pnpm test:e2e:browser`
4. the build job: `pnpm build` (includes `check-sw`)

The api e2e and browser suites share the test database, so run them one after the other. The new
`images` job (both Docker images, built and not pushed) runs in CI only. The images it builds are the
ones the smoke test and the live staging stack run.

| suite | count | command |
|---|---|---|
| lint, typecheck, build | clean | `pnpm lint`, `pnpm typecheck`, `pnpm build` |
| RTL lint self-test | 15 | `pnpm lint:rtl:test` |
| shared | 279 | `pnpm --filter @raseed/shared test` |
| api unit | 531 across 50 suites | `pnpm --filter @raseed/api test` |
| web | 922 across 68 files | `pnpm --filter @raseed/web test` |
| api e2e | 1,067 across 56 suites | `pnpm --filter @raseed/api test:e2e` |
| database guard | 5 | `pnpm test:e2e:guard` |
| browser | 12 (unchanged; M7 adds no browser spec) | `pnpm test:e2e:browser` |

That is 2,816 tests counted as M6 counted them (279 + 531 + 922 + 1,067 + 5 + 12), plus the RTL
lint's own 15:
- 2,766 at the end of M6;
- M7 added 50: 28 api unit, 6 web and 16 api e2e.

**Outside CI, and why:**
- **The staging smoke test** (`bash scripts/staging-smoke.sh`) needs port 8080, which the live review
  stack holds, so it was not rerun at this close-out. Its last runs passed with the review stack
  stopped:
  - the fix wave's run, after the web security headers;
  - Task 9's two runs, the last with the loopback-only port;
  - each with every check green: headers, SPA fallback, health, 404 JSON, immutable assets, the
    compiled scripts, the pilot load through `/api`, the audit IP, the forged prefix ignored, and an
    Arabic PDF with 343 Arabic letters.
- **The backup and restore drill** (`bash scripts/backup-restore-drill.sh`) passed in Task 7 both
  ways (roles present, roles missing), with `raseed_test` as the data-bearing source.
- **The performance spec** (`pnpm --filter @raseed/api test:perf`) stays out of CI. Its timings mean
  nothing on shared runners.

## What M7 delivered

- **The pilot migration (D-056).**
  - `pnpm --filter @raseed/api pilot:migrate` reads `docs/source/` and any client-confirmed mapping
    files and writes only under `out/pilot/`. *(M18, D-163: the originals are no longer in the repository; the
    default source is now the git-ignored `out/pilot-original/`, and the tests use a synthetic fixture.)*
    - the import templates `items.xlsx` and `movements-{OSTREA,SYMPHONY,PAVO}.xlsx`;
    - `data-quality-report.xlsx`, nine sheets;
    - `element-mapping.proposed.xlsx` and `transfer-mapping.proposed.xlsx`;
    - `summary.json`.
  - The output is byte-stable across runs.
  - The import pipelines' own row judges decide what is kept. Every change is listed row by row in
    `Changes`, and every refused row in `Excluded rows`.
  - The result: 647 items; OSTREA 1,042, SYMPHONY 860 and PAVO 81 movements; 119 rows excluded;
    2,298 changes listed.
- **The pilot loader (D-057).**
  - `pnpm --filter @raseed/api pilot:load`, or `node dist/scripts/load-pilot.js` in the image, is an
    HTTP client of the API.
  - It signs up, takes the plan that holds the projects, creates the projects and a stores manager,
    uploads and commits each template through `/imports`, and can pay N months through the platform
    admin.
  - A rerun for the same owner is refused, and changes nothing.
- **M6 leftovers (Task 1).**
  - An Archive control on the Projects screen: MANAGEMENT only, on active rows, with an inline
    confirm. It stays enabled in READ_ONLY (Ruling F-c).
  - `platformAdminId` on every effect audit of a payment an admin records (D-053's note), so those
    rows read "Platform admin", not "System".
- **Hardening (D-058).**
  - The production env guard.
  - The 500 log line carries the path only.
  - No web source maps.
  - The full export streams with 1,000-row pages, and `maxRowsPerSheet` is read-only.
  - The platform guard reads the admin without `passwordHash`: the ninth cross-tenant call site.
  - HSTS, `nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy` on the web origin. Helmet already
    covered `/api`, and `test/security-headers.e2e-spec.ts` pins it.
- **Performance (Task 5).** `test/perf/perf.e2e-spec.ts` measures both §13 targets on the test
  database. No index or code change was needed, and D-012 stands.
  - Movement save: p50 26 ms, p95 37 ms against 500 ms.
  - Item card over 10,000 movements: about 250 ms against 2 s.
- **Production images and the Railway config (D-059, D-060).**
  - The API image: Node 24, Chromium headless shell and Noto Arabic fonts, non-root, the compiled
    CLIs.
  - The Caddy web image: same-origin `/api` proxy, PWA cache headers, SPA fallback, never for
    `/api/*`.
  - `railway.json` for both, with `npm run db:release` as the API's pre-deploy command.
  - `docker/provision-roles.sql`.
  - `docker-compose.staging.yml` and `scripts/staging-smoke.sh`.
  - The `docs/DEPLOY-RAILWAY.md` runbook.
  - `TRUST_PROXY=2` behind Caddy.
- **Backup and restore (D-061).** `scripts/backup.sh`, `scripts/restore.sh` (it provisions missing
  roles first), and `scripts/backup-restore-drill.sh`. `docs/OPERATIONS.md` is the operations
  runbook: roles and env, backups, restore, large-table migrations, the platform admin, logs,
  performance, deploy checklist and local staging.
- **Local staging for client review (D-062, D-063).**
  - `scripts/staging-up.sh` and `scripts/staging-down.sh` run the production stack as project
    `raseed-staging` and publish it through a Cloudflare quick tunnel.
  - Secrets are generated once and kept in `out/staging/`.
  - The first run loads the pilot, ACTIVE for 3 months.
  - Every start checks TRUST_PROXY with the platform admin.
  - The web port is bound to loopback only.
  - It is live now, with the pilot loaded. The URL changes per run, so it is not written here: it is
    in `out/staging/url`.
- **CI.** A new `images` job builds both Docker images on every pull request and every push to master. Nothing is pushed.
- **HANDOVER §17.** "No copyable file (SaaS)" is ticked, with its residue. Every §17 line is now
  ticked.

## Decisions added this milestone

| D-entry | Title |
|---|---|
| D-056 | The pilot migration reports and excludes; it never fixes silently |
| D-057 | The pilot loader is an HTTP client of the running API |
| D-058 | The production API refuses to boot on a development-shaped environment |
| D-059 | Deployment shape: an API image, a Caddy web image, role provisioning and `db:release` |
| D-060 | `TRUST_PROXY=2` behind Caddy, on Railway and through the Cloudflare tunnel |
| D-061 | Backups: Railway's daily volume backups, plus a portable `pg_dump` before each migration deploy |
| D-062 | Client review runs on the local production stack behind a Cloudflare quick tunnel |
| D-063 | The platform admin's sign-in log line keeps its IP: a deliberate §13 exception |

Amended:
- **D-007, D-008 and D-029:** "Railway: 1 hop" now points to D-060.
- **D-053:**
  - the "System" gap on effect audits is closed;
  - the call-site count is now nine (it said eight).
- **D-055:** the call-site count is now nine.

## Rulings, quoted in full

These are the plan's rulings (M7-a to M7-i, then M7-j, added with Task 9). Next come the execution
rulings from the ledger, in the order they were made, and then the implementers' recorded choices.
Each says what it costs if it is wrong.

### Plan rulings

- **M7-a: Deploy readiness, not the deploy.** Everything is built and smoke-tested locally against production images; creating the Railway project, setting secrets and the first deploy is the owner's step from `docs/DEPLOY-RAILWAY.md`, or the agent's if the owner logs the Railway CLI in. Cost if wrong: the staging tenant exists locally, not on Railway, until the owner acts.
  - **Amended (owner decision, 2026-12-04):** "client testing on the local production stack via a free Cloudflare quick tunnel; Railway only when shipping. Added Task 9 to the plan (runs after the final-review fix wave, before Task 8). Ruling M7-a amended: no Railway deploy in M7; §16 "client data live in a staging tenant" is met by the tunnelled local staging."
- **M7-b: Import-ready means "validates", with every substitution reported.** The script keeps M4b's three mechanical fills (an empty item name becomes its code; a `-` in an optional number column becomes blank; an empty unit becomes `TBC`) and lists each in `Changes`. Rows the import centre would refuse with an ERROR are left out of the templates and listed in the report's `Excluded rows` sheet with the error the import would give. Cost if wrong: the client may want excluded rows fixed by hand rather than dropped — they are all listed, so nothing is lost.
- **M7-c: Dates are not swapped.** D-040 stands: a Date cell is imported as stored. The 249 `DATE_MAY_BE_SWAPPED` rows go in a `Dates to confirm` sheet with both readings. An optional client file `date-corrections.xlsx` (row id → confirmed date) is applied if present and every applied correction is listed in `Changes`. Cost if wrong: SYMPHONY's history stays in the probably-wrong order until the client answers.
- **M7-d: Element case is normalised only through a confirmed mapping.** The script emits `element-mapping.proposed.xlsx` (every distinct element value with its count and a proposed canonical form: trimmed, lower-cased, singular by dropping one trailing `s` when the singular also occurs). If `docs/source/mappings/element-mapping.xlsx` exists (column `confirmed` filled), it is applied; otherwise elements import unchanged. Cost if wrong: none beyond a mapping row the client corrects.
- **M7-e: Transfers are mapped, not imported, in M7.** The script parses the 14 inter-site blocks into a transfer register (from, to, date, free-text item, quantity, unit, page) and emits `transfer-mapping.proposed.xlsx` (each distinct free text, its count, the best directory match by normalised token overlap with a score, and a blank `confirmed code`). No transfer import kind is built: four of the seven sites (ELITE, WILMA, DIVINE, MOONVALLEY) have no stock history, so imported transfers would only produce negative ledgers, and the client has not confirmed a single mapping yet. Cost if wrong: one later task to add transfer import once the client confirms (the register and mapping format are ready for it).
- **M7-f: PAVO is loaded too.** The consolidated log's 81 PAVO rows go through the same converter as SYMPHONY. Cost if wrong: none (an extra project in staging).
- **M7-g: The web is served by Caddy, not by the API.** Keeps the API stateless and the PWA's caching headers in one file (`apps/web/Caddyfile`). Cost if wrong: one more Railway service (~$5/month).
- **M7-h: Railway's daily volume backups are the primary backup; a `pg_dump` of the whole database is the portable secondary,** run on demand before each migration deploy and documented. Cost if wrong: restoring needs Railway's console rather than a file, for the daily copy.
- **M7-i: The platform audit table (M6 T6-a) stays deferred.** The effect-audit `platformAdminId` (Task 1) closes the "System" gap; a separate platform audit log is post-pilot. Cost if wrong: platform-admin logins and CLI actions are not audited in-app until then.
- **M7-j:** Ruling M7-j: quick tunnel (random URL per run, no Cloudflare account) rather than a named tunnel — zero setup and cost — cost if wrong: the client gets a new URL after each restart; a named tunnel on the owner's domain fixes it later.

### Execution rulings (ledger)

- Ruling P1: T5 records index/CONCURRENTLY notes and numbers in its report; T7 folds them into docs/OPERATIONS.md — ordering — cost if wrong: a note re-typed.
- Ruling P2: the T7 drill runs against raseed_dev as it stands (seed it with `pnpm --filter @raseed/api db:seed` if near-empty); count equality proves the restore regardless of size — cost if wrong: drill proves less at pilot scale; T6's smoke stack already holds the pilot and can be dumped instead if wanted.
- Ruling T1-a: INVOICE_VOIDED left without platformAdminId — it is written on the tenant quote path, not while applying a payment — cost if wrong: one more audit reads "System".
- Ruling T2-a: accept a ninth report sheet `Refused mapping rows` and the confirmed transfer file name `mappings/transfer-mapping.xlsx` — gaps in the brief, filled consistently with the proposal file names — cost if wrong: a rename.
- Ruling T3-a: stores manager logs in with POST /users temporaryPassword (never printed), written to <outDir>/stores-manager-credentials.txt (0600) for handover; storesManagerPassword dropped — no API route sets a password — cost if wrong: operator must read the file (git-ignored out/) to hand access over.
- Ruling T3-b: optional ownerName/storesManagerName with defaults — signup and POST /users require a name — cost if wrong: none.
- Ruling T3-c: duplicate guard = 409 EMAIL_TAKEN/PHONE_TAKEN → PILOT_COMPANY_EXISTS; a same-name company with a different email is not caught (no API to look it up pre-auth) — cost if wrong: a duplicate staging company, visible and harmless.
- Ruling T6-a: DECISIONS D-007/D-008 "Railway = 1 hop" text is updated in Task 8 with a new D-entry for TRUST_PROXY=2 behind Caddy — docs-only, close-out owns DECISIONS — cost if wrong: none.
- Ruling T7-a: the data-bearing drill on raseed_test (1,983 movements, read-only source) stands in for raseed_dev, which is empty — the drill proves restore fidelity independent of source; cost if wrong: none (same cluster, same schema).
- Ruling O-1: run the final whole-branch review over Tasks 1–7 before Task 8 (close-out docs), so the close-out quotes the final state and the fix wave's rulings — cost if wrong: none.
- Owner decision (2026-12-04): client testing on the local production stack via a free Cloudflare quick tunnel; Railway only when shipping. Added Task 9 to the plan (runs after the final-review fix wave, before Task 8). Ruling M7-a amended: no Railway deploy in M7; §16 "client data live in a staging tenant" is met by the tunnelled local staging.
- Ruling M7-j: quick tunnel (random URL per run, no Cloudflare account) rather than a named tunnel — zero setup and cost — cost if wrong: the client gets a new URL after each restart; a named tunnel on the owner's domain fixes it later.
- Ruling T9-a: keep the pre-existing `ip` field on the platform-admin sign-in log line (platform.service.ts:86, D-053) as a deliberate §13 exception — the platform realm has no audit table (M7-i), so this log line is its only record of operator access, and the staging TRUST_PROXY probe reads it — cost if wrong: one log field to drop and the probe to rework (it then degrades to "skipped", never a false pass).

### Implementers' recorded choices (accepted at review)

Each was accepted in its task's review. Each is short, with its cost if wrong.
- **Task 2: `pilot:migrate` runs under `tsx --no-experimental-require-module`.** exceljs crashes
  under tsx 4.19 on Node 24 without it. *Cost if wrong:* none on the supported Node. A tsx upgrade
  may make it unnecessary.
- **Task 6: the smoke test runs in Railway's order.** Provision, then release, then start, rather
  than one `up --wait`. *Cost if wrong:* none. It is the order Railway runs.
- **Task 6: the pre-deploy command is `npm run db:release`.** It runs migrate deploy plus the plan
  seed. *Cost if wrong:* a plan price edited by hand in the database is overwritten at every deploy
  (a known gap below).
- **Task 6: Chromium is installed `--only-shell`.** `headless: true` uses the headless shell.
  *Cost if wrong:* a later headful need adds about 150 MB.
- **Task 6: `watchPatterns` were removed.** They would skip a deploy when only a root config file
  changes. *Cost if wrong:* every push rebuilds both services.
- **Fix wave (I4): a confirmed date row is dropped from `Dates to confirm`.** It is dropped rather
  than kept with the confirmation filled in, matching what a confirmed different date already did.
  *Cost if wrong:* the client cannot see their earlier answers in a later report. They still have
  their own file.
- **Task 9: TRUST_PROXY is 2 for the tunnel.** It was measured 1/2/3 as gateway, public and forged.
  *Cost if wrong:* the startup probe says so on every start.
- **Task 9: the smoke test got its own project, `raseed-staging-smoke`.** The two projects share
  image tags, and a smoke run rebuilds the images the next `staging-up.sh` uses. *Cost if wrong:*
  staging picks up whatever the smoke test last built.
- **Task 9: the pilot output for staging is separate.** It goes to `out/staging/pilot`, so a smoke
  run cannot overwrite the client's credentials. *Cost if wrong:* none.
- **Task 9: the TRUST_PROXY probe signs in as the platform admin on every start,** not as the
  owner. *Cost if wrong:* it relies on D-063's log line. If that line changes, the probe reports
  "skipped".
- **Task 9: fixed default identities.** They are `Raseed Pilot` and owner@, stores@ and
  ops@pilot.example.com, overridable before the first run. *Cost if wrong:* none. They live only on
  staging.

## Owed to you, not to the code

1. **Client questions, from the data quality report** (`out/staging/pilot/data-quality-report.xlsx`
   on the staging workstation; regenerate it with `pilot:migrate`).
   1. **The confirmed mapping files.** Each is a copy of its proposal with the confirmed column
      filled, saved under `docs/source/mappings/` (since M18, D-163: `out/pilot-original/mappings/`, git-ignored,
      never committed). The next `pilot:migrate` applies it and lists every applied row in `Changes`.
      - `element-mapping.xlsx`: column `confirmed`, over 148 distinct element values.
      - `transfer-mapping.xlsx`: column `confirmed code`, over 307 distinct inter-site free texts.
        None is confirmed yet.
      - `date-corrections.xlsx`: column `confirmed date` on the `Dates to confirm` rows. There are
        249 SYMPHONY and 25 PAVO template rows that may be day/month swapped.
   2. **The 194 items with no unit.** They import as `TBC`. The report also counts 194 items with an
      empty description and 22 with placeholder names (`Items needing details`).
   3. **The 119 excluded rows** (OSTREA 14, SYMPHONY 105, each with the import's error). Should they
      be fixed by hand, or stay dropped (M7-b)?
   4. **Receipts with no price:** 122 OSTREA, 79 SYMPHONY and 45 PAVO kept receipts are pending a
      price. They stay pending until an accountant prices them.
   5. **Transfer mappings before any transfer import (M7-e).** Transfers are not importable until
      the client confirms the codes. Four of the seven sites (ELITE, WILMA, DIVINE, MOONVALLEY) have
      no stock history, so imported transfers would make negative ledgers.
2. **Owner decisions and steps.**
   1. **Hand over staging, then delete the credential files.** The client's logins are in
      `out/staging/owner-credentials.txt` and `out/staging/pilot/stores-manager-credentials.txt` on
      this workstation. Delete the stores manager's file after you hand it over: no route lets a
      user change their own temporary password (T3-a). The client gets the URL from
      `out/staging/url` after each start.
   2. **A stable staging URL, if you want one.** Use a named Cloudflare tunnel on a domain you own
      (Q7) instead of the quick tunnel (M7-j). Until then each restart or reboot gives a new URL, and
      the workstation must stay on and awake.
   3. **The staging period.** The pilot company is ACTIVE until 2027-03-11: three monthly periods
      counted from the trial's end, which is how the loader stacks them. If testing runs longer, the
      owner starts a renewal on the billing page and you record it as a manual payment in the
      platform console (`/platform`), as the loader does.
   4. **Railway, when shipping.** Follow `docs/DEPLOY-RAILWAY.md`. The Railway CLI is installed and logged
      in; what is owed is your go-ahead on the project name and its cost, and the real secrets. At the first deploy, check what could not be checked locally:
      - **the client-IP hop count:** §5 step 4, the audit IP with a forged `X-Forwarded-For`
        (`TRUST_PROXY=2` is reasoned, not measured, on Railway);
      - **the Postgres major version:** `SHOW server_version`. Set `PG_IMAGE=postgres:<major>` for
        `backup.sh` if it is not 16;
      - **the console's volume backups:** enable daily backups, confirm the retention, and walk the
        restore steps in `docs/OPERATIONS.md` §2, which are unverified;
      - **the private network:** Caddy reaching `api.railway.internal` over IPv6, the config-as-code
        path, and `railway ssh` for `create-platform-admin`;
      - **a first `pg_dump`** before the first migration deploy.
   5. **Paystack (carried from M6).** Neither scheme is verified against a live sandbox. Decide
      between `x-paystack-signature` and the newer `Paystack-Signature` before go-live.
   6. **Before a second API instance or a public launch (D-029).** A shared rate-limit store (Redis)
      must be in place before more than one API instance runs. A per-account failed-login counter is
      also not built. One instance is the deployment until then.
   7. **The platform audit table (M7-i)** is post-pilot. Until then, platform sign-ins are only in
      the log (D-063).
3. **Still owed from earlier milestones** (`docs/AGENT-HANDOVER.md` §7).
   - **HANDOVER §18:** Q1 seats for company-wide roles, Q2 the accountant's scope, Q3 stores per
     project, Q4 the payment provider (Paystack chosen, M6-f; the merchant account is needed), Q5
     expiry versus batches, Q6 the return cost basis (answered by D-019; confirm), Q7 the domain, Q8
     VAT and KRA eTIMS.
   - **M4a:** D-035 to D-038.
   - **M4b:** D-039 to D-043, with Doc No and tags/supervisor, negative history as a warning, the
     swapped dates (above) and the 194 units (above).
   - **M5:** D-044 to D-047, the back-date grace (M5-P1, widened by M6-n), and offline without
     authentication versus a PIN (M5-P2).
   - **M6:** D-048 to D-055, immediate cancellation (M6-e), no trial grace (M6-h) and annual seats at
     12× (M6-a). The web archive button (F-c) is now built.
   - **M7:** confirm D-056 to D-063.
4. **A native Arabic speaker's review** of the six new archive strings in
   `apps/web/src/locales/ar/settings.json`. It is welcome but not blocking (D-029).

## Known gaps

Each was triaged and left, with what it costs.

- **The first save onto a bulk-unvalued 10,000-row ledger takes about 9.4 s.** It replays the whole
  ledger and writes the values back, once per ledger; steady-state saves take about 270 ms. The import
  commit values its ledgers, so the pilot does not hit it. *Cost:* anyone who bulk-inserts movements by
  SQL must make one real save off-hours (`docs/OPERATIONS.md` §7).
- **The plan seed resets prices on every deploy.** `db:release` upserts the plans. *Cost:* a price
  edited by hand in the database is overwritten at the next release. Prices live in code (HANDOVER §5).
- **The web origin has no CSP.** HSTS, `nosniff`, frame and referrer headers are sent. A CSP needs a
  design for the service-worker registration and Vite's hashes. *Cost:* no second line of defence
  against injected script.
- **The local staging stack has no backups.** `docs/OPERATIONS.md` §9 gives a one-line `pg_dump`.
  *Cost:* a lost Docker volume loses the client's test data. The pilot itself can be reloaded.
- **The quick-tunnel URL changes on every restart or reboot, and the workstation must stay on.**
  Quick tunnels have no uptime guarantee. *Cost:* the client needs the new URL each time.
- **`chmod 600` is a no-op on NTFS.** The `out/staging/` secrets rely on the user profile's ACL.
  *Cost:* anyone with read access to the profile can read them.
- **A half-loaded pilot company cannot be deleted.** No route deletes a company. *Cost:* a stray
  staging company after a failed load. The refusal and the runbook say to rerun with a new owner
  email, and staging's own recovery is `--destroy`.
- **A same-name company under a different owner email is not caught (T3-c).** *Cost:* a visible,
  harmless duplicate.
- **Caddy trusts every peer for `X-Forwarded-For`.** It is safe only behind the platform's edge or
  on loopback. *Cost:* exposing the web service another way would let clients choose their recorded
  address.
- **The staging TRUST_PROXY probe parses the API's log line.** *Cost:* a change to that line turns
  the check into "skipped", never into a false pass.
- **Not checked by the drill:** the `public` schema's owner and ACL are not compared; the
  roles-missing path proves only that `raseed_app` can log in, not that it can read a table; and
  policy counts are compared, not definitions (final review M6, Task 7 minors). *Cost:* a restore
  that lost the schema grant would pass the drill and fail the first migrate or query.
- **Migration report details.**
  - Numeric element cells are not collected into the element proposal.
  - A confirmed element must match the logged text exactly, trailing spaces included.
  - An `--as-of` later than the real clock turns `DATE_IN_FUTURE` into `INVALID_VALUE` (kept counts
    unchanged).
  - Exclusion assumes a fresh company.
  - The Jaccard transfer proposals are weak for short texts.
  - *Cost:* a confusing report row, or a client mapping row refused with a stated reason.
- **Deferred minors from the task reviews and the final review,** each left:
  - the archive control's client-side usage decrement; the new test does not re-assert
    `SETUP_FEE_RECORDED`; the "System" side is tested through a direct `applyPayment`, not a webhook
    (Task 1);
  - no guard against `--out` inside `--source`; the transfer tie-break is untested; the unit tests
    were written after a first draft (mutation evidence given); `.gitignore`'s `out/` is unanchored
    (Task 2);
  - the wrong error code for "no plan holds N projects", which is unreachable with the seeded plans;
    `summary.json` is not validated; the no-platform-admin path has no test (Task 3);
  - `env.ts`'s comment on an unparseable URL does not match its double report (Task 4);
  - no `ANALYZE` after the perf spec's bulk load (Task 5);
  - the runtime image carries `src` and `test`; `.dockerignore`'s `*.md` is root-only; a bare `/api`
    gets the SPA shell; no `watchPatterns`, so every push redeploys both services (Task 6, final
    review M9, M10);
  - `pg_url` breaks on a Prisma URL whose `schema=` is followed by other parameters; drill path B
    uses `host-gateway`; `pgrun`'s stdin is not redirected; `backup.sh` pins the `postgres:16`
    client (Task 7, final review M2, M5);
  - the runbooks put passwords on the command line in `DEPLOY-RAILWAY.md` §5.4 and §6 (use
    `read -rs`); OPERATIONS §3 step 5 should say "host and database name" (final review M7, M8);
  - a `tasklist | grep -q` SIGPIPE race; unescaped quotes in `secrets.env` overrides; the platform
    admin password on the docker argv and on the probe's curl argv; IPv4-mapped/IPv6 addresses not
    normalised in the probe's comparison; a forged probe result exits with the stack still up, as
    documented; the smoke test and staging share image tags (Task 9);
  - `exception.stack` in the 500 log line: a Prisma validation message can embed argument values;
  - Caddy's own error logs carry `client_ip` for upstream failures;
  - the API image is 1.47 GB, mostly Chromium's libraries;
  - Prettier `--check` flags `docker-compose.staging.yml`, `OPERATIONS.md` and `DEPLOY-RAILWAY.md`
    (there is no format gate);
  - the dev `docker-compose.yml` has no pinned project name (a pin would need `name: inventorysystem`
    to keep the existing volume).
- **Still open from M6** (`docs/M6-CLOSEOUT.md` "Known gaps"): an idempotent renewal keeps its
  original description; archive voids an open renewal invoice; a voided card return waits the full
  2 minutes; two 5-minute timers; each browser run leaves a platform admin in the test database; and
  M6's deferred minors.

## What is deferred, and to where

- **Shipping: the Railway deploy** and its first-deploy checks (above), with `docs/DEPLOY-RAILWAY.md`.
- **Post-pilot: transfer import (M7-e).** The register and the mapping format are ready. It waits for
  the client's confirmed codes and for stock history at the four empty sites.
- **Post-pilot: the platform audit table (M7-i).** Platform-admin management (deactivate, password
  reset) also stays CLI-only.
- **Before scale or launch (D-029):** the shared rate-limit store and the per-account failed-login
  counter.
- **Follow-ups:**
  - a web CSP;
  - production 500 logs reduced to the error name and the Prisma code;
  - a password-change route, which would retire the temporary-password residue (T3-a);
  - a named tunnel for a stable staging URL.
- **The earlier close-outs' items deferred to M7,** accounted for:
  - the migration script (M4b): done;
  - the element-case mapping (M4b): done, through a confirmed file;
  - the transfer mapping (M4b): proposed and confirmable, with import deferred as above;
  - the performance pass: done;
  - backup and restore: done;
  - Railway with Chromium: the image is done; the deploy is deferred to shipping;
  - the full export's memory, mutable `maxRowsPerSheet` and `passwordHash` read (M6): done;
  - the archive button and the effect audits (M6): done;
  - `CREATE INDEX CONCURRENTLY` (M5): no index was needed, and `docs/OPERATIONS.md` §4 records the
    rule for one;
  - the M6 CLI spawn test's need for a fresh shared `dist`: not revisited in M7;
  - the M6 deployment steps: covered by `provision-roles.sql`, the env guard and the runbooks.
- **HANDOVER §17** is fully ticked.

## To resume

```bash
cd "D:/Projects/Inventory System"
git checkout m7-pilot-deploy   # if not yet merged
pnpm install
pnpm --filter @raseed/api exec playwright-core install chromium
pnpm db:up
pnpm --filter @raseed/api db:deploy && pnpm --filter @raseed/api db:deploy:test
pnpm lint && pnpm typecheck && pnpm lint:rtl:test && pnpm test:e2e:guard && pnpm -r test
NODE_OPTIONS=--max-old-space-size=4096 pnpm --filter @raseed/api test:e2e   # alone
pnpm test:e2e:browser && pnpm build                                         # one after the other

# Client staging (docs/OPERATIONS.md §9): live on this workstation, project raseed-staging.
bash scripts/staging-up.sh        # start or reuse; prints the URL (also in out/staging/url)
bash scripts/staging-down.sh      # stop, data kept
# The smoke test needs port 8080: run staging-down.sh first, then bash scripts/staging-smoke.sh.
```

The working notes, with every task brief, report and review round, are git-ignored scratch, so
they are not part of the record. The rulings above are quoted in full here, and D-056 to D-063
carry the decisions.
