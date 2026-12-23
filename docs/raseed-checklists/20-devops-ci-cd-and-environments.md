# 20 DevOps, CI/CD, and Environments

*M18 (2026-12-17, branch `m18-checklists-19-22`, record in `docs/M18-CLOSEOUT.md`). Each done item carries an "M18
evidence" pointer: a file, a test, a CI run id or a D-number. Items marked "(audit-20)" were found already done when
the M18 audit read master `57086f7` (`.superpowers/sdd/2026-12-17-m18-checklists-19-22/audit-20.md`) and were checked
again for this tick. Railway settings that live only in its dashboard are cited from the docs ("per docs"); no
`railway` command was run. Lines a decision meets differently keep their wording and are ticked "Amended" with the
D-entry; "Not built by decision" lines stay open with theirs. D-175 holds the M18 calls on this checklist, three of
them were **pending owner confirmation**: the subdomain call was confirmed on 2026-12-18 (D-177); the other two stay
open until the owner confirms. What is left is **[owner]** or
"Deferred" with where.*

## Environments
- [ ] Local (Docker Compose Postgres + Redis if used), staging, production
  - Not built by decision (owner answer O6, D-175): local (`docker-compose.yml`, Postgres 16; no Redis, none needed) and production (Railway, `raseedstock.com`); no staging. In its place: CI's `upgrade` job (D-165), `docs/runbooks/release-rehearsal.md`, `scripts/staging-smoke.sh`, and release QA on production in a non-customer company (`docs/runbooks/release-qa.md` §D).
  - *2026-12-18 audit: PARTIAL. Local (`docker-compose.yml`) and production (Railway, `raseedstock.com`) exist; staging is ruled out for now (O6, D-175), see the lines below.*
- [ ] Staging mirrors production config and Railway services
  - Not built by decision (owner answer O6, D-175): there is no staging. The nearest check is `scripts/staging-smoke.sh`, both production images run locally as wired on Railway (release-qa §A item 2).
  - *2026-12-18 audit: N/A by decision (O6, D-175): no staging environment exists. Reopen if one is built.*
- [ ] Staging seeded with demo and pilot-like tenants; never real customer data unless anonymized
  - Not built by decision (owner answer O6, D-175): there is no staging. The rehearsal restores a production backup on the owner's workstation only (`docs/runbooks/release-rehearsal.md`); `seed-guard.ts` keeps the demo seed off any non-local database.
  - *2026-12-18 audit: N/A by decision (O6, D-175): no staging. Rehearsal restores a production backup on the owner's workstation only; `seed-guard.ts` keeps the demo seed off non-local databases.*
- [ ] PR preview environments on Railway if affordable; otherwise staging deploy on merge to `develop`/`main`
  - Not built by decision (O6, D-175): no previews and no staging; a merge to `master` deploys nothing (`docs/OPERATIONS.md` §8).
  - *2026-12-18 audit: N/A by decision (O6, D-175): no previews and no staging; releases are a fast-forward of `release` (`docs/OPERATIONS.md` §8).*
- [x] Production access limited; changes only through CI
  - M18 status (audit-20 row 5): deploys go through git only (a push to `release`), and the `gate` check (D-165) now always reports, so it can be required. **[owner]:** branch protection is not on (`master` requires nothing; `release` allows force pushes). It needs the owner's settings, and on a private repository GitHub Pro.
  - *2026-12-18 audit: PARTIAL. Deploys go only through a push to `release` (Railway deploys that branch). No branch protection, so a direct push is possible. See the required-checks line.*
  - *2026-12-18 close-out: better, not closed. `master` now takes changes only through a PR with `gate` and `gitleaks` green (branch protection, see the required-checks line); `release` cannot be force-pushed or deleted. Still open: nothing stops a push to `release` of a commit that never went through `master` (CI runs on pull requests only, so a required check on `release` would block every release). Closing it needs a check that `release` only fast-forwards to a `master` commit, or the release made by a PR from `master` to `release`.*
  - *2026-12-22 audit: To build (S), unchanged. The three releases since (2026-12-18, -19, -20) were fast-forwards to a `master` commit, but nothing enforces it. Scope: a workflow on push to `release` that fails and alerts when the pushed commit is not on `master`, or releases made by a PR from `master` to `release` (`00-AUDIT-2026-12-22.md`).*
  - *2026-12-23 M28 (D-206): closed. `release guard` fails when a commit pushed to `release` is not on `master`. It reports and does not block, since Railway deploys from the same push (`docs/OPERATIONS.md` §8).*

## CI pipeline (GitHub Actions)
- [x] Install with frozen lockfile and cache
  - M18 evidence (audit-20): every `.github/workflows/ci.yml` job that installs (`check`, `e2e`, `browser`, `build`, `upgrade`) runs `pnpm install --frozen-lockfile` after `actions/setup-node` with `cache: pnpm`; pnpm and Node are pinned. `changes` and `gate` install nothing, and `images` builds the Dockerfiles.
- [x] Typecheck, lint, unit tests, API e2e against a Postgres service container, build
  - M18 evidence (audit-20): `ci.yml` jobs `check` (lint, typecheck, script tests, unit tests), `e2e` (postgres:16-alpine service, four roles from `scripts/ci/create-roles.sh`, `db:deploy`, `db:seed`, `test:e2e`) and `build`. All green on run 50110954041 (`f2393b2`).
- [x] Playwright E2E against the built app
  - M18 evidence (audit-20): job `browser` builds the API and runs `pnpm test:e2e:browser` (the config starts `dist/main.js` and the web); the report is uploaded `if: always()` (D-142). Green on run 50110954041.
- [x] Bundle size and Lighthouse budgets (web)
  - **Amended (D-175): the JS budget is gated, Lighthouse stays manual.** `apps/web/scripts/check-bundle-size.mjs` (D-098) runs in every web build, so in CI's `build` job (179.01 KB of 200 KB gzip initial after M18 Task 10, D-167). Lighthouse runs by hand (`scripts/perf/lighthouse.mjs`) when a release changes the landing or the app shell: timings on shared runners are noise.
- [x] `pnpm audit` and secret scanning
  - M11 evidence (`1c64f61`, `d3cce83`, `4234597`, D-092): the `check` job in `ci.yml` runs `pnpm audit --prod --audit-level high`, and `.github/workflows/secrets.yml` runs gitleaks on every PR. Both pass locally (gitleaks re-run over the full history after the last M11 fixture); their first real CI run is the M11 PR's, and this tick stands once it is green.
  - M18: both green on every M18 push (for example secrets run 50108170936 at `274b1e1`).
- [x] Migration check: migrations apply cleanly to a copy of the latest schema
  - M18 evidence (D-165): the `upgrade` job runs on every change that can alter migrations (`changes.outputs.migrations`). It applies `release`'s migrations, loads `apps/api/test/fixtures/upgrade/release-fixture.sql` (a row in every table a later migration touches), applies HEAD's, checks the rows came through (`release-fixture-check.sql`), compares the result with a fresh deploy (`migrate diff --exit-code` and `schema_snapshot`) and checks drift against `scripts/ci/drift-allow.txt` (D-144's eight). First run CI 50044851746; with M18's own migration, CI 50071035607.
- [x] Required checks enforced on `main` via branch protection
  - M18 status (D-165): CI is ready for it: no `paths-ignore`, and the `gate` job always reports (`scripts/ci/gate.mjs`, tested in `scripts/ci/ci-scripts.test.mjs`). **[owner]:** require `gate` and `gitleaks` on `master` (`docs/OPERATIONS.md` §8); tied to the GitHub plan once the repository is private again.
  - *2026-12-18 audit: OWNER. `gate` always reports (`.github/workflows/ci.yml`, `scripts/ci/gate.mjs`) but nothing requires it. The repository is public by the owner's choice, where GitHub's free plan offers branch protection and rulesets. Needs the owner to require `gate` and `gitleaks` on `master` and protect `release`. Not verifiable offline; last record says it is off.*
  - *2026-12-18 close-out: done (owner's go, 2026-12-18). GitHub branch protection on `master`: required checks `gate` and `gitleaks`, a pull request before merging (0 approvals, solo owner), admins included, no force push, no deletion. On `release`: admins included, no force push, no deletion; the owner's fast-forward push still works. Check with `gh api repos/GrimmHush/raseed/branches/master/protection`.*

## Deployment
- [ ] Deploy on merge to `main` after CI passes
  - Not built by decision (D-175): Railway deploys `release`, which the owner fast-forwards to a tested `master` commit, one batch per release (`docs/OPERATIONS.md` §8). "After CI passes" is the `gate` check plus release-qa §A item 1.
  - *2026-12-18 audit: N/A by decision, Amended (D-175): Railway deploys `release`, which the owner fast-forwards to a `master` commit whose `gate` check is green (`docs/OPERATIONS.md` §8, release-qa §A item 1). Released that way on 2026-12-18 (tag `release-2026-12-18`).*
- [x] Database migrations run as a separate release step before the new app version takes traffic
  - M18 evidence (audit-20, per docs): `apps/api/railway.json` `preDeployCommand` `npm run db:release` (`migrate-release.js`, then the seed); a failed pre-deploy keeps the old version serving (`docs/DEPLOY-RAILWAY.md` §5).
- [x] Expand-and-contract migrations: additive first, backfill, switch code, remove old columns in a later release
  - M18 evidence (audit-20): D-141, `docs/runbooks/rollback.md`, the PR template and `docs/AGENT-HANDOVER.md` §4; practised by D-144 (the `plans` price columns, dropped only in a later release). M18's migration is expand-only (D-170).
- [x] No long-locking migrations on large tables (concurrent index creation, batched backfills)
  - M18 status (audit-20 row 16): the rule is written (`docs/OPERATIONS.md` §4, `CREATE INDEX CONCURRENTLY` by hand for `movements` and `audit_logs`; release-qa item 3), and M18 adds the way to measure it: `docs/runbooks/release-rehearsal.md` times each migration and its locks on a restored production backup. Nothing checks a new migration automatically, and the rehearsal has not run yet: **[owner]**, before the M14 to M18 release.
  - *2026-12-18 audit: PARTIAL. Rule written (`docs/OPERATIONS.md` §4); the 2026-12-18 rehearsal measured the 20 M14 to M18 migrations (longest 84 ms, no lock wait; `docs/runbooks/release-rehearsal.md` log). Nothing checks a new migration automatically, and the tables are small today.*
  - *2026-12-22 audit: To build (S). The 2026-12-19 and 2026-12-20 rehearsals also show no lock wait (`docs/runbooks/release-rehearsal.md` Log), but on about 2,000 movements, which proves nothing for large tables. Scope: extend `scripts/check-migration-headers.mjs` (`pnpm lint:migrations`, today the rollback header only) so that it flags, in new migrations, a plain `CREATE INDEX`, a table rewrite or an unbatched `UPDATE` on `movements`, `audit_logs` and the other large tables unless a comment names the reason (`00-AUDIT-2026-12-22.md`).*
  - *2026-12-23 M28 (D-206): closed. `pnpm lint:migrations` refuses a plain index, a whole-table UPDATE, a rewriting ALTER or an unvalidated constraint on a large table, unless a `-- Large table: <reason>` line says why (new migrations only).*
- [x] Health-checked deploys; failed health checks keep the old version
  - M18 evidence (audit-20, per docs): `apps/api/railway.json` `healthcheckPath /health` (120 s; `HealthController.check` queries the database), `apps/web/railway.json` `/` (60 s), restart on failure; both Dockerfiles have a `HEALTHCHECK`. The 30 s draining variable is still an owner item (release-qa item 11, D-138).
- [ ] Rollback procedure documented and tested (app rollback plus migration compatibility)
  - M18 status: documented (`docs/runbooks/rollback.md`, `docs/DEPLOY-RAILWAY.md` §9, `docs/OPERATIONS.md` §8); never tested. Release-qa §C now has "Once: a timed rollback drill", on production, on a release whose web and API are compatible both ways (D-175, its scope **pending owner confirmation**). **[owner].**
  - *2026-12-18 audit: OWNER. Documented (`docs/runbooks/rollback.md`); no drill has run (release-qa §C 'timed rollback drill'; scope still pending owner confirmation, D-175). The 2026-12-18 release changed web and API together, so it was not a candidate; run it on the next release that changes no API and has no migration.*
- [ ] Web assets with hashed filenames; service worker update flow tested on each release
  - M18 status: hashed names are Vite's default, served `immutable` for a year (`apps/web/Caddyfile` `/assets/*`), and `apps/web/scripts/check-sw.mjs` checks the precache in every build. The update flow is unit-tested (`apps/web/src/pwa/UpdateBanner.test.tsx`, `apps/web/src/api/client.test.ts`), and M18 adds the per-release step to release-qa item 25 ("the update flow"). It has not run on a release yet: **[owner]**, at the next release.
  - *2026-12-18 audit: PARTIAL. Hashed assets and `check-sw.mjs` in every build; update-flow unit tests. The per-release device check (release-qa item 25) has no recorded run; the 2026-12-18 record covers CSP, cookies, redirects and the installed address only. Needs the owner or partner to run it on the next release.*

## Releases
- [x] Semantic version or date-based release tags
  - M18 status: the convention is `release-YYYY-MM-DD`, tagged at each release push (release-qa §B item 16, `docs/OPERATIONS.md` §8). No tag exists yet (`git tag -l` and the remote are empty). **[owner]:** push the one-time `release-2026-12-13` tag on today's `origin/release` before the next release push (release-qa §A, "M18 checks").
  - *2026-12-18 audit: DONE. Date-based tags `release-YYYY-MM-DD` (release-qa item 16): `release-2026-12-13` and `release-2026-12-18` exist in the repo and on `origin`.*
- [x] Release notes generated from conventional commits
  - 2026-12-20 (M25): `scripts/ops/release-notes.mjs` (`pnpm release:notes <fromRef> [toRef=origin/master]`) groups the non-merge commit subjects between two refs into Breaking, Features, Fixes, Performance, Other changes and Unlabelled, with no hashes. D-190 part 4 listed it for M25, which supersedes D-175's "not built" on this point (D-196).
  - *2026-12-18 audit (superseded 2026-12-20 by the M25 note above, D-196): OWNER. Still hand-written (D-175, pending owner confirmation).*
- [ ] Feature flags for risky features, controllable per tenant (useful for pilot-only features)
  - M18 status (audit-20 row 22): none. Risky features ship dormant until data or a variable turns them on (D-161, the optional providers, `MIN_CLIENT_LEVEL`). **Deferred (M18 close-out):** out of the M18 cut; build it with checklist 24's platform tools when a first pilot-only feature is named.
  - *2026-12-18 audit: GAP. Deferred (D-186; M18 close-out): none built; risky features ship dormant behind data or variables.*
  - *2026-12-18 close-out: N/A today (D-186, D-190).*
- [x] Maintenance window policy and customer notice for any downtime **[owner]**
  - M27 evidence (D-198, owner answer 2026-12-22): the quiet window is any time between 19:00 and 07:00 Nairobi time (`docs/runbooks/maintenance-window.md` section 2, `release-qa.md` section A item 3). The notice is now also an email: the billing sweep mails every active user with an email once per window before it starts (`apps/api/src/jobs/billing-sweep.ts`, `maintenanceEmailDue` in `apps/api/src/me/maintenance.ts`; tests `billing-sweep.e2e-spec.ts` "the maintenance email (M27)", `maintenance.test.ts`).
  - M26 evidence, *Amended (D-197)*, box left open: the policy is written, `docs/runbooks/maintenance-window.md`: when a window is needed (a lock over 30 s on `movements`, `audit_logs`, `subscriptions` or `users`, or planned infrastructure work; a normal release needs none, D-138), at least 48 hours' notice, the in-app banner (`MAINTENANCE_STARTS_AT` and `MAINTENANCE_ENDS_AT`, checklist 21) plus the status page, and that an announced window still counts against the 99.5% target. **Still the owner's:** which hours are the quiet window (`00-OWNER-ACTIONS.md` section 6); the runbook invents none.
  - M18 status: none written. Release-qa item 3 says to pick the window from the rehearsal's numbers. **[owner].**
  - *2026-12-18 audit: OWNER/GAP. No policy written. The rehearsal runbook says a long migration needs a window and 48 h notice (`release-rehearsal.md`); the Terms draft's availability clause is a target only.*

## Infrastructure
- [x] Railway services: API, web (or static hosting/CDN for the PWA), Postgres, Redis/queue, worker for jobs and PDF rendering (Chromium needs memory; separate service)
  - **Amended (D-175): `api`, `web`, Postgres, `backup` and `synthetic`.** No Redis and no queue: the `backup` cron calls `POST /jobs/<job>` (D-122, D-145), and the rate-limit store is a table (D-111). No PDF worker: Chromium renders in `api`, one render per company at a time (D-033, D-111). Inventory: `docs/INFRASTRUCTURE.md` §1.
- [ ] Resource limits and autoscaling settings reviewed
  - M18 status (audit-20 row 25): one replica in `ams`; spend limits $15 soft and $30 hard (`docs/DEPLOY-RAILWAY.md` §11); no memory figure recorded for `api` during a PDF export. **[owner]:** read Railway's metrics and record the numbers.
  - *2026-12-18 audit: OWNER. One replica in `ams`; Railway metrics not yet read or recorded; spend limits $15 alert, $30 hard stop (`docs/DEPLOY-RAILWAY.md` §11).*
- [ ] Custom domains: `app.<domain>`, `api.<domain>`, marketing at root **[owner: Q7 domain]**
  - Not built by decision (D-175, **confirmed by the owner 2026-12-18** with Q-origin, D-177): no `app.` or `api.` subdomain. `raseedstock.com` and `www` serve the PWA, whose signed-out `/` is the marketing page, and the browser calls `/api` on the web origin (`docs/DEPLOY-RAILWAY.md`, "How the pieces fit").
  - *2026-12-18 audit: N/A by decision (D-175, confirmed by the owner 2026-12-18, D-177): no `app.` or `api.` subdomain; `raseedstock.com` serves the PWA and `/api`.*
- [x] DNS, TLS, and email authentication (SPF, DKIM, DMARC) for transactional email
  - M18 evidence (audit-20, per docs): `docs/DEPLOY-RAILWAY.md` §3 "Email through Resend": DKIM `resend._domainkey`, SPF on the sending subdomain, root `v=spf1 -all` and `_dmarc p=reject`; the root domain verified 2026-12-12; TLS issued by Railway (§4). A live `dig` was not re-run.
- [x] Hosting confirmed on Railway for shipping (owner, 2026-12-10; Cloudflare Workers/Neon/Oracle alternative considered and rejected); transactional email through Resend *(added 2026-12-10, partner feedback)*
  - M8 evidence: Railway confirmed by the owner (2026-12-10). The Resend provider is built (D-075). ~~Still open: email is unset on staging and Railway until a domain is verified.~~ Out of date (M18, D-175): `EMAIL_PROVIDER=resend` has been set on Railway since 2026-12-10, sending from the verified root domain `raseedstock.com` since 2026-12-12 (`docs/DEPLOY-RAILWAY.md` §3); there is no staging.
- [x] Infrastructure and env var inventory documented
  - M18 evidence (M18 Task 12): `docs/INFRASTRUCTURE.md`: the services (§1), the outside accounts with where each key lives (§2), every variable per service (§3) and how to keep it true (§4). A test that diffs it against `config/env.ts` is deferred (D-175).
  - M19 evidence (D-183): that test exists. `apps/api/src/config/env-doc.test.ts` pins the `api` table to `ENV_KEYS` (`config/env.ts`) and the `web` table to the `VITE_*` names the web source and Dockerfile use; `docs/INFRASTRUCTURE.md` is in `TEST_READ_DOCS`, so editing it runs CI.

## Cost
- [ ] Monthly infrastructure cost tracked against number of tenants
  - M18 status: not recorded anywhere. **[owner].**
  - *2026-12-18 audit: GAP (recurring). Mechanism: `docs/SLO.md` review step 6 and calendar row `monthly-review` (first due 2027-01-01); no figure recorded. Needs the owner to record the Railway bill against the tenant count.*
- [ ] Alerts on usage spikes
  - M18 status (audit-20 row 31): Railway's spend alerts (per docs) and the optional `db-size` heartbeat (D-140); no CPU, memory or request-rate alert. **[owner]:** confirm the limits and raise the hard stop before it bites (`docs/DEPLOY-RAILWAY.md` §11).
  - *2026-12-18 audit: PARTIAL. Railway spend alert ($15) and hard stop ($30) per docs; the `db-size` heartbeat is live (2026-12-18 run). No CPU, memory or request-rate alert.*

## Verify before done
- [x] CI run link with every job green
  - M18 evidence: https://github.com/GrimmHush/raseed/actions/runs/50110954041 at `f2393b2`, the last code commit of PR #38: `changes`, `check`, `e2e`, `browser`, `build`, `images`, `upgrade` and `gate` all green; secrets run 50110954081 green. Every M18 run is listed in `docs/M18-CLOSEOUT.md`.
- [ ] Rollback performed once on staging; time recorded
  - Not built by decision (D-175, **pending owner confirmation**): no staging. The replacement is the timed rollback drill on production (release-qa §C), not yet run. **[owner].**
  - *2026-12-18 audit: OWNER. No staging (O6, D-175); the replacement drill on production has not run. See the rollback line above.*
- [x] Migration dry run on a production-size copy; duration and locks recorded
  - M18 status: the procedure is written (`docs/runbooks/release-rehearsal.md`: restore the newest offsite backup, run `db:release` with lock and statement logging, record each migration's duration). It has not run. **[owner]:** before the M14 to M18 release (release-qa item 3).
  - *2026-12-18 audit: DONE. Rehearsal ran 2026-12-18 on `daily/2026-12-18.dump.age` restored locally: 20 migrations in 9.4 s, longest 84 ms (`20261216120000_m17c_terms_refunds`), no lock wait (`docs/runbooks/release-rehearsal.md` log; `docs/runbooks/release-qa.md` §A).*
- [x] Environment and service inventory committed
  - M18 evidence: `docs/INFRASTRUCTURE.md` (above).
