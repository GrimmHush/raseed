# M19 close-out: checklists 23 and 24, the M18 carry list and the open [v1] sweep

M19 covers the marketing site and launch (checklist 23) and ongoing operations (checklist 24), plus the M18
close-out's carry list and the `[v1]` lines still open across checklists 01 to 16. Its biggest pieces: the landing is
indexable on one origin and the app is not; an Arabic landing at `/ar`; the operator's `billing:override` (HANDOVER item
15); the reconcile heartbeat now counts every job's failed companies; four operator CLIs gained a platform audit row;
and an operations calendar with a generated `.ics`.

- **Plan:** `docs/superpowers/plans/2026-12-18-m19-checklists-23-24.md`. Its header holds the owner answers it applies,
  the controller rulings M19-a to M19-i, and the advisor amendments A1 to A7.
- **Owner answers, rulings and the run log:** the SDD ledger
  (`.superpowers/sdd/2026-12-18-m19-checklists-23-24/ledger.md`), with the three audits (`audit-23.md`, `audit-24.md`,
  `audit-carry.md`) and the final review (`final-review.md`) beside it.
- **Decisions:** D-177 to D-187 in `docs/DECISIONS.md`. The numbers follow the ledger, not the plan's proposal (plan
  line 85 proposed T6 D-182, T9 D-183, T8 D-184, T10 D-185): T1 D-177, T2 D-178, T3 D-179, T4 D-180, T5 D-181, T7 D-182
  (written at this close-out), T8 D-183, T9 D-184, T6 D-185, R11 D-186, T10 D-187.
- **Branch:** `m19-checklists-23-24`, cut from master `9806aaeb` (M18 merged and closed out). PR #40, opened as a draft
  at CP1.
- **Process:** subagent-driven, one fresh implementer and one fresh reviewer per task. Scoped re-reviews ran for the
  T2, T4 and T5 fix rounds; the ledger records the T1 and T3 fix rounds as "review clean" without naming a re-review.
  Two fix rounds were accepted without a reviewer seat on direct evidence (T1 fix 2, the
  `check-sw` regex, mutation-proven; T8 fix 1, README's encoding, checked with `iconv`). The T7 report was transcribed
  by the controller (the implementer wrote no file). A whole-branch review ran at `c6ff4945`; its fix wave and this
  close-out were one agent.

**Status:** built and reviewed; **PR #40 is open and approved for merge by the owner (2026-12-18, "yes to all and
merge"); not released.** Every pending question was answered the same day ("Owed to you" §1).

**Update (2026-12-18, after the merge):** PR #40 is merged to master (the M19 merge). The two Docker release gates ran
locally on master and passed: `bash scripts/ops-job-test.sh` (exit 0) and `bash scripts/staging-smoke.sh` (exit 0);
results in §6. The owner checked the installed app's address: it is `raseedstock.com` (the apex), so the `www`
redirect is safe and that check is done. The log drain (16:16) moves to M20 as a code task (§1). Still not released.

## Release position

- **Production still runs M13.** `release` is the M13 tree (force-pushed after the history rewrite, D-163). No tag
  exists yet; `release-2026-12-13` is pushed once before the next release push (release-qa §A, "M18 checks").
- **Unreleased:** M14 to M18 on master, and M19 on this branch.
- **M19 adds no migration.** Nothing under `apps/api/prisma/**` changed; the newest migration stays
  `20261218100000_m18_metrics_rollup`. The `upgrade from release` job passed at CP4.
- **Rollback safety:** the new audit `action` values are plain strings (no CHECK, the platform list schema is
  `z.string()`, the web labels fall back to the raw code), so a rolled-back API or an older web shows the code and
  nothing fails. No route, error code, request or response schema or dependency was added (`docs/API-CHANGELOG.md`, M19).
- **Release order** is unchanged from M18: deploy the API before the ops image (`backup`), and rehearse the M14 to M18
  migrations first (`docs/runbooks/release-rehearsal.md`). M19's ops-image change (`docker/ops/backup.sh` `run_jobs`
  counts two more jobs' findings) needs no new API route.

## What M19 delivered

| Task | What | Decision |
|---|---|---|
| T1 | Indexing on one origin: `apps/web/src/seo/site.ts` (`CANONICAL_ORIGIN`, `INDEXABLE_PATHS`, `SITEMAP_PATHS`, the `robotsTag` spec model); Caddyfile site-level `X-Robots-Tag: noindex` on every non-landing path and every non-apex host, `www` 301 to the apex; `robots.txt`, `sitemap.xml`; favicon link, `og:image`, `twitter:card`; the service worker leaves the crawler files alone (`check-sw.mjs` pinned); web root test files linted (M19-i) | D-177 |
| T2 | `/ar`: Arabic RTL from the first paint (`detectLocale`, `locale-boot.js`), `LandingGate`; runtime canonical, hreflang and `SoftwareApplication` JSON-LD from the live plans (`seo/head.ts`, `seo/jsonLd.ts`); the landing toggle moves between `/` and `/ar`; "2 months free" also checks USD | D-178 |
| T3 | Landing content: problems, valuation and plan-vs-actual features, setup "on request", WhatsApp/demo CTA, status link (`VITE_STATUS_URL`); the invoice PDF issuer line; price evidence (API e2e = seed, browser e2e = API); `lighthouse.mjs` measures the landing and `seo` | D-179 |
| T4 | `billing:override`: trial, plan and period override, dry run by default, reason required, under the company lock, both audit logs (tenant row atomic, platform row strict after the commit); `billing:refund` never refunds granted time; runbook `subscription-override.md`; THREAT-MODEL §13 | D-180 (amends D-162) |
| T5 | `run_jobs` counts `billing-sweep` and `terms-notice` findings in the reconcile heartbeat; `PLATFORM_ADMIN_CREATED`, `BILLING_EXPORT_SERVED`, `PERSONAL_DATA_EXPORTED`, `VALUATION_RECOMPUTED` written through `recordPlatformAuditStrict`, the exports before any stdout | D-181 |
| T6 | `docs/operations-calendar.md` and `pnpm ops:calendar` (`.ics`, tested), `docs/operations-log.md`, `docs/runbooks/ops-review.md`, `security-scans.md`, rotation schedule and log, `pnpm locale:diff`, the cost column; CI runs `pnpm ops:test` and the web-image indexing smoke (`scripts/ci/web-image-smoke.sh`) | D-185, D-186 |
| T7 | Drawer close button; status link in Help & support; offline store reached only through `src/offline` (lint guard) | D-182 |
| T8 | `db:migrate` and `db:migrate:test` removed, `db:reset` on `migrate deploy` behind `db-reset-guard.ts`; `env-doc.test.ts` pins `docs/INFRASTRUCTURE.md` to `ENV_KEYS`; the doc-read guard sees `path.join`; `GET /legal/terms` cacheable for 60 s | D-183 |
| T9 | Six-form Arabic plurals for `projectsCount`, the four trial-days strings and the movers caption; label/value colons ruled a pair; 06:12, 06:14, 06:16, 11:86 and 14:91 ticked | D-184 |
| T10 | The final-review fix wave, checklists 23 and 24, this close-out, D-187, handover §1 | D-187 |

**Checklists** (counts in `docs/raseed-checklists/00-AUDIT.md`, "Checklists 23 and 24"):

| Checklist | Ticked | Left open |
|---|---|---|
| 23 Marketing site and launch | 15 | 15 |
| 24 Ongoing operations and maintenance | 4 | 29 |

Re-counted: 01 (40 and 23; 01:14 Amended, D-187), 08 (42 and 3; 08:64 Amended on the owner's yes, D-187), 06 (35 and 9), 11 (38 and 2), 14 (36 and 2), 19 (27 and 10; the
offline module, D-182). Most of 24's open lines are cadence lines, open until a cycle has run and been logged (D-185).

## Rulings

Every owner answer and ruling, quoted **verbatim** from the ledger or the plan (the quoted text is the source's, typos
included); the cost if wrong follows each quote, outside it, where the source does not state one. **[owner]** marks the
owner's own answers.

### Owner answers

1. **[owner]**
   > OWNER (2026-12-18): Q-override = billing:override CLI in M19 (dry run default, reason required, company lock, both audit logs; extend trial + plan/end date). Q-ar = /ar landing URL with hreflang in M19. Q-gate = Amended / not-built-by-decision lines with a D-entry count as met for the pilot gate. Q-origin: owner asked whether noindexing the app is the best move vs indexing everything; answered with recommendation (single origin, index /, /ar, /terms, /signin, /signup; noindex the signed-in app routes) — proceeding on it unless the owner objects.

   Cost if wrong: Q-override, an operator tool the console later duplicates; Q-ar, a second URL to keep in step (the
   lists are pinned in four places); Q-gate, a reader who takes "verified" literally sees three unticked lines under a
   met gate (D-187); Q-origin, see the indexing ruling below.
2. **[owner]**
   > OWNER (2026-12-18): synthetic heartbeat is up after the trial lapse (confirmed by the owner in Better Stack).

   Cost if wrong: none to code; the synthetic tenant's monitor is the one at risk.
3. **[owner]**
   > OWNER (2026-12-18): Q-origin YES (one origin, landing indexed, app noindexed). www: typing www on the phone already lands on raseedstock.com; the owner installed the app on their personal phone (address to confirm: apex expected).

   The first reply to "which setup?" had been a question ("do you think that this is the best move? or just index all of
   them?"), which the controller answered with the recommendation (final review M2); the yes came on 2026-12-18.
4. **[owner]**
   > OWNER (2026-12-18): "yes to all and merge" — to the recommendations: www redirect kept (owner checks the installed app's address; reinstall from the apex if it shows www); refund change (D-180) confirmed; both CLAUDE.md lines confirmed; override reason/by platform-only (A3) confirmed; R8 rotation schedule confirmed; R18 phone-only reset confirmed; Better Stack Logs yes, set up by the owner after the release; metrics-rollup outside the heartbeat confirmed. Merge PR #40 after the answers commit is green.

   Cost if wrong: see "Answered by the owner" in §1; each is reversible.
5. **[owner]**
   > OWNER (2026-12-18): installed app address is raseedstock.com; log drain moved to M20 as a code task.

   This closes the installed-app check (answer 3) and replaces the "set up by the owner after the release" part of
   answer 4: Railway has no log-drain setting, so the API sends its logs to Better Stack Logs itself (§1).

### Controller rulings R1 to R18 and the indexing ruling (surfaced to the owner here; reversible)

The ledger records these without a cost; the cost under each is this close-out's.

- > R1 Screenshots: keep the CSS preview on the landing for launch; real screenshots later (D-entry).

  Cost if wrong: plainer marketing until the art exists; the checklist-23 screenshot line stays open (not built by
  decision, D-179).
- > R2 Brand: "Raseed" is the product everywhere; "Raseed Stock" is the trader on invoices, the VAT line and legal pages; the invoice PDF gets "Issued by Raseed Stock, info@raseedstock.com" (owner adds any address counsel requires).

  Cost if wrong: the Arabic issuer line names «رصيد», not "Raseed Stock" (native-read item); counsel may require an
  address on invoices.
- > R3 Setup/migration offer: "on request", via the WhatsApp/demo CTA, until the pilot sets a price.

  Cost if wrong: a prospect who wants a price for setup has to ask.
- > R4 Canonical host: 301 www -> apex; the *.up.railway.app host stays reachable but noindex.

  Cost if wrong: if `www` is ever detached from the `web` service, it answers an error instead of the redirect
  (`docs/DEPLOY-RAILWAY.md`).
- > R5 Subprocessor page: not served until counsel agrees (owner); privacy/DPA wait on counsel.

  Cost if wrong: the footer links only `/terms` until counsel agrees.
- > R6 Reminders: committed docs/operations-calendar.md + an .ics generated from it (test-pinned); owner imports once. No scheduled Actions workflow now.

  Cost if wrong: a calendar app that ignores RRULEs shows one event; the owner re-imports after each doc change.
- > R7 operations-log.md is an index pointing to the existing logs, not a fourth log.

  Cost if wrong: one more click from the index to the detail.
- > R8 Rotation schedule: yearly for provider keys (Paystack, Resend + webhook secret, R2, Sentry token, JOBS_TOKEN) and DB role passwords; MFA keys, JWT secrets and the age pair on suspicion or holder change only; each rotation logged. Pending owner confirmation.

  Cost if wrong: a key leaked between rotations stays valid up to a year. **Confirmed by the owner 2026-12-18.**
  Checklist 24's rotation line stays open as a cadence line until a first rotation is logged.
- > R9 Cost review: one column (cost per active company) in the monthly SLO review.

  Cost if wrong: none; one column.
- > R10 Support request log lives outside git (same place as the privacy request log); GitHub issues only for reproducible bugs with no customer details.

  Cost if wrong: the support log is not searchable alongside the code.
- > R11 Per-tenant feature flags stay deferred; D-entry; checklist 24 line Amended.

  Cost if wrong: the first staged feature waits for a small platform tool (D-186).
- > R12 Pen test: quarterly local ZAP baseline (runbook) until GA; an external test before GA (owner budget).

  Cost if wrong: a local scan misses what only the live stack shows.
- > R13 CLAUDE.md gets one pointer line to docs/operations-calendar.md.

  Cost if wrong: one line in the file every agent reads; it was edited before your answer; you confirmed it on 2026-12-18.
- > R14 01:14 search ordering: amend to "recent items for this project first" (done); stock-ordered search deferred to GA.

  Cost if wrong: on a large catalog, a held item is found by typing rather than by order (D-187).
- > R15 Status URL in the app: VITE_STATUS_URL build variable, the link hidden until set (owner sets https://raseed.betteruptime.com).

  Cost if wrong: the link is invisible until you set the variable.
- > R16 Dedupe: babel-only as its own PR, optional, outside the M19 branch; full dedupe after the release.

  Cost if wrong: two `@babel/types` versions stay in the lockfile until that PR. Not done on this branch.
- > R17 Signup source and demo data: after the release; demo as a hosted read-only company.

  Cost if wrong: no signup-source numbers for the launch.
- > R18 Phone-only reset (08:64): the MANAGEMENT reset is the phone-only recovery path; no SMS provider before GA (owner to confirm).

  Cost if wrong: a phone-only user who forgets a password waits for a manager. **Confirmed by the owner 2026-12-18**;
  08:64 is ticked Amended (D-187).
- > Owner acts (no code): Q1/Q2/Q6 client confirmation; live Arabic reset email; log drain choice (recommend Better Stack Logs); timed storekeeper run; domain expiry/auto-renew; trademark, testimonials, live Paystack, phone alerts, launch plan.

  Cost if wrong: these block the pilot gate until done; no code depends on them.
- > Indexing: single origin; indexable = /, /ar, /terms*, /signin, /signup; X-Robots-Tag noindex on everything else (and every response on a non-apex host).

  Cost if wrong: see Q-origin. As built, `/signin` became `/login` (the app has no `/signin` route) and `/terms*`
  became `/terms` and `/terms/*` (Caddy's prefix glob).

### Rulings during the build (ledger order)

Most carry their own cost; where the ledger states none, the cost follows the quote. A note follows where events
overtook a ruling.

1. > Ruling: I-1 fix by option (a) — the model follows Caddy (`/x/*` = starts with `/x/`; `/terms/` and `/terms/x/y` indexable; smoke row dropped) — simplest, no regex matcher to keep in step — cost if wrong: unknown deep /terms paths indexable as soft 404s (harmless).
2. > Ruling: M-1 (plan-mandated static og:url '/' on every route) — drop og:url from index.html; scrapers run no JS so a static og:url mislabels /ar and /terms shares — cost if wrong: previews lack og:url (scrapers fall back to the fetched URL, which is correct).
3. > Ruling: T4 fix round 1 takes I1 plus minors M1 (refuse --allow-shorten end <= periodStartsAt), M2 (print ops/reason/by on the platform-failure path), M3 (D-180 "Amends D-162" note + refunds.md granted-time line), M4 (runbook: check the tenant audit before re-running --trial-days) — same files, cheap, avoids close-out churn — cost if wrong: a slightly bigger fix diff. M5 API-CHANGELOG -> T10.
4. > Ruling: hold the T2 fix round until the T3 implementer reports — T3 edits the same landing files (Landing.tsx, landing.spec.ts) — cost: T2 closes later, no rework.
5. > Ruling: the T2 fix round takes I-1 plus minors 2 (JSON-LD lang/url from the path, matching the canonical) and 4 (one shared lazy Landing for HomeGate and LandingGate) — same files, cheap. Task T2: minor (deferred): 3 /ar/ trailing slash paints LTR then flips (noindexed); 5 toggle drops the URL hash.

   Cost if wrong (not stated in the ledger): a slightly bigger fix diff on the shared landing files; the two deferred
   minors are in "Deferred".
6. > Ruling: T3 minors 1 ($75 substring of $750 in landing.spec price assertions — weakens the price evidence the checklist line rests on) and 3 (ar issuedBy needs the \u2066 isolate like the other ar invoice strings — user-visible PDF reorder) get a small fix round after the T2 fix round lands (shared landing.spec.ts) — cost: one more small commit. Task T3: minor (deferred): 2 footnote text hardcoded / plans[0] only; 4 indentation.
7. > Ruling: CP1 goes without the local staging smoke (Docker Desktop not running) — the Caddy proof (noindex on the original path, www 301) moves to the CI curl step that amendment A2 adds in T6 (CP4); until then CI's caddy validate + the Caddyfile line tests are the evidence — cost if wrong: a Caddy ordering surprise surfaces at CP4 instead of CP1 (nothing is released before then).

   What happened: the local smoke never ran (Docker Desktop stayed down). CI's `images` job ran the curls at CP4
   (`scripts/ci/web-image-smoke.sh --image`) and passed: noindex on the original path, the `www` 301, robots, sitemap
   and favicon all checked on real Caddy. The ordering risk is retired; the `/api/*` noindex check is not (I2 below).
8. > Ruling: T1 fix round 2 (resume the T1 implementer): update check-sw.mjs to require the /api and /.well-known entries and allow the new one, and run the real `pnpm --filter @raseed/web build` locally (a build-time guard: sdd-extras "re-run every path that invokes the build") — the fix rides with CP2 (A7) — cost: CP1 browser evidence waits for CP2.
9. > T1 fix round 2/5 (1 addressed; 360980e): check-sw DENYLIST now pins /api, /.well-known, crawler files in order; real web build exit 0 (initial JS 179.80/200 KB), two mutations of dist/sw.js fail the guard. Accepted on evidence without a reviewer seat (one-line regex, mutation-proven; ruling — cost if wrong: CP2 build red again). Rides with CP2.
10. > Ruling: metrics-rollup failed companies stay outside the reconcile heartbeat (D-170 keeps rollup findings uncounted; analytics, not money) — cost if wrong: a failing rollup is seen only in Sentry. Owner may flip it (one-line case change).
11. > T5 review: spec PASS / CHANGES (t5-review.md). Heartbeat proven without Docker by the reviewer (old vs new case line). Ruling: T5 fix round 1 takes I1 (tenant-deletion.md roles + failed-audit empty file) and all minors M1-M5 (docs, plain failure message, a movement-cost corruption in the recompute e2e) — cheap, same files, docs must be true at release — cost: small extra diff. Sent to the T5 implementer, overlapping T9 (disjoint files).
12. > T8 review: CHANGES (t8-review.md): I README.md:42 invalid UTF-8 (lone 0xA7 for §) — confirmed by iconv. Ruling: fix I + minor 1 (db:reset refusal wording not 'refusing to seed'); minors 2 (M18 close-out line -> T10), 3 (web env-doc one-way, as briefed), 4 (DOCKER_HOST) deferred. Sent to the T8 implementer.

    Cost if wrong (not stated in the ledger): the deferred minors 3 and 4 stay in "Deferred"; minor 2 is done here.
13. > T8 fix round 1/5 (2 addressed; 47816de): README valid UTF-8 (controller-verified iconv + file; 1-line diff, no EOL churn), reset wording pinned. Accepted on controller verification without a reviewer seat (ruling — trivial, verified directly). Task T8: complete (commits 1066db0..47816de, review clean; minors 2-4 deferred, 2 -> T10).

    Cost if wrong (not stated in the ledger): a README encoding fault that `iconv` did not catch would reach master
    unreviewed; CP2+3 and CP4 ran green on it.
14. > Ruling: CP2 and CP3 merge into one push after the T5 re-review and the T9 review are clean (T4,T5,T7,T8,T9 + T1 fix 2) — saves a CI run; nothing depends on separate evidence — cost: a red run covers more commits to bisect. T6 dispatched now (writes ci.yml incl. the A2 Caddy curl step).
15. > Ruling: I1 — keep both CLAUDE.md edits (each is one line, true, and keeps the prohibition) and put them to the owner in the close-out's questions; the merge waits on the owner's word anyway — cost if wrong: the owner reverts two lines.
16. > Ruling: I2 — recorded as a release gate in M19-CLOSEOUT "Owed" (run both with Docker up before the release push); checklist-24 heartbeat line stays unticked until then — cost: none before release.
17. > Ruling: the fix wave (one agent, with T10) takes the final review's "fix before merge" list + M1, M2, M5, M7 (native-read list), M8 numbering (D-182 for T7, D-187 for T10); M3, M4, M6 and the can-wait minors are recorded as deferred in the close-out — cost if wrong: small doc/UI inconsistencies carried to M20.

### Plan rulings M19-a to M19-i (the bracket is the plan's cost if wrong)

- **M19-a**

  > **The robots rule lives at Caddy's site level, not inside `handle`.** Caddy orders `redir` and `header` before `try_files`, so a site-level `header @matcher` sees the **original** path. Lines are one per directive (never a `header { }` block, which `caddyHeaders()` in `security-headers.test.ts` would read as the security block). `vite preview` does not send the tag: its host is `localhost`, which is non-apex, so every response would be noindex anyway. The proof is the Caddyfile test plus curl checks in `scripts/staging-smoke.sh` sent with `Host: raseedstock.com`. [A Caddy ordering surprise is caught by the controller's smoke run, not CI]

  What happened: the staging-smoke curls were moved into CI by A2 (`web-image-smoke.sh`, CI `images` job), which is
  now the proof; the controller's smoke run never happened. Only `/api/health`'s noindex still rests on
  `staging-smoke.sh` (a release gate).
- **M19-b**

  > **No static canonical in `index.html`.** One shell serves every route, so canonical, hreflang and JSON-LD are set at runtime by `useHead` on the landing only. `/terms`, `/login` and `/signup` carry none (the sitemap names `/terms`). [Google may pick its own canonical for /terms; harmless]
- **M19-c**

  > **`/ar` language.** `detectLocale` and `locale-boot.js` return Arabic when `location.pathname === '/ar'`, before the stored choice, so the first paint is RTL. The `/ar` screen then calls `setLocale('ar')`, which persists it. A stored `ar` at `/` still shows Arabic, and canonical follows the path, not the language. A signed-in user at `/ar` is sent to `/` with `replace`. On the landing, the language toggle navigates `/` ↔ `/ar` after switching; elsewhere it is unchanged. [A visitor from an Arabic search keeps Arabic at `/` afterwards: intended]
- **M19-d**

  > **Favicon and social image use existing assets.** `<link rel="icon">` points at `/icons/icon-192.png`. `/favicon.ico` answers a plain 404 (no longer the shell). `og:image` is `/icons/icon-512.png` with `twitter:card` `summary`. A designed 1200×630 image is an owner item. [Plainer link previews until the owner supplies art]
- **M19-e**

  > **The override rules.** `planOverride` (T4) decides them; a refusal writes nothing, in a dry run as well. The rules are listed under T4. The override creates no payment, no invoice and no `SUBSCRIPTION_RENEWED` row, so:<br>• `billing:refund` (which rebuilds paid periods from those rows) never offers granted time back;<br>• the trial-to-paid metric is unchanged;<br>• the next renewal starts at the granted `periodEndsAt` (`pricing.ts` basis).<br>[An operator who wants a paid extension records a payment instead: runbook says so]
- **M19-f**

  > **"Both logs".** The tenant `SUBSCRIPTION_OVERRIDDEN` row is written in the override's own transaction, so it is atomic with the change. The platform row is written after the commit through the new `recordPlatformAuditStrict`. If that fails, the CLI exits 1 and says the change committed without the platform row. The four T5 CLIs use the same strict write; for the two exports it runs **before** anything reaches stdout. [A committed override with no platform row is possible and announced; the tenant row always exists]
- **M19-g**

  > **`.ics` is generated, not committed.** iCalendar needs CRLF, and a committed CRLF file churns on Windows. `pnpm ops:calendar` writes `out/operations-calendar.ics` (git-ignored). The test builds it in memory and pins that every calendar row is one event with a stable UID. The owner generates and imports it once (R6). [The owner must re-run after doc changes; the runbook says so]
- **M19-h**

  > **New `node --test` files run in CI through one new step.** `ci.yml` `check` gains `- run: pnpm ops:test` (`node --test "scripts/ops/*.test.mjs"`), so later script tests join with no workflow edit. Pushing `ci.yml` needs the gh `workflow` scope (`! gh auth refresh -h github.com -s workflow` by the owner if CP4 is refused). [One owner action at CP4]

  What happened: CP4 pushed `ci.yml` with no scope prompt.
- **M19-i**

  > **Web root test files are linted from T1** (moved from the carry list's T8 cut, because T1 adds a root test).

### Amendments A1 to A7 (advisor's plan review, binding over the tasks)

> - **A1 Indexing (T1).** Indexable: `/`, `/ar`, `/terms`, `/terms/*`, `/login`, `/signup` (the owner was told "sign-in and sign-up stay indexable"; `/login` is the real route). The `robotsTag` table in `seo.test.ts` also pins static files deliberately: `/robots.txt` and `/sitemap.xml` carry no noindex; `/assets/*`, `/icons/*`, `/guide/*` and `/favicon.ico` carry noindex (they are not pages; Google still fetches them to render, which noindex does not block).

Cost if wrong: `/login` and `/signup` in search results (intended).

> - **A2 Caddy and ops proofs (T1, T5, T6).** The staging-smoke curl block for the robots header and the www redirect moves into CI: the `images` job (or a step after it) runs the built web image and the same curls, added in the T6 `ci.yml` edit so the workflow-scope push happens once (CP4). Until CP4, the controller's local smoke run is the evidence, logged in the workspace. `ops-job-test.sh` stays local (controller); if it cannot run, the close-out says so and the checklist line stays unticked.

Cost if wrong: none seen; CI took over the proof at CP4. `ops-job-test.sh` did not run at the close-out (I2); it ran
and passed on master on 2026-12-18, after the merge (§6), and checklist 24's job lines are ticked on that evidence.

> - **A3 Override (T4) — rule additions.**
>   - `--period-ends` earlier than the current `periodEndsAt` is refused (`PERIOD_SHORTENS`) unless `--allow-shorten` is passed; e2e case "refuses a shorter period".
>   - Open invoices are voided only for `plan` and `period` ops, never for a trial op; e2e case "trial extension voids nothing".
>   - The tenant `SUBSCRIPTION_OVERRIDDEN` row carries `{ via: 'cli', ops }` only. The reason and the operator's `--by` go only in the platform row, because the tenant audit screen (`AuditLog.tsx`) shows `before`/`after` to the customer's managers (owner question; this default is reversible). e2e asserts the tenant row has no `reason`/`by` keys.
>   - Email verification already keeps a later `trialEndsAt` (`auth.service.ts` `restoreTrial`): add an e2e case "verify after a 30-day grant keeps the grant".

Cost if wrong: a customer's managers cannot see why the operator changed their subscription; the reason is in the
platform row only (you confirmed this on 2026-12-18).

> - **A4 Seam T4 → T9.** Trial lengths up to 90 days reach the trial-days strings. T9's plural test covers 1, 2, 3, 11, 12, 30 and 90 days in ar.

Cost if wrong: none; the test guards strings no screen renders yet (final review M4).

> - **A5 CLAUDE.md (T6, T8).** The pointer line waits on the owner's one-line confirmation (asked at plan time); T8 keeps the "never `prisma migrate dev`" prohibition wording; the rebased `db:reset` keeps the localhost and database-name guard (`seed-guard.ts` or equivalent), with a test.

Cost if wrong: both `CLAUDE.md` lines were edited before your answer (final review I1; ruling 15 above); you
confirmed both on 2026-12-18.

> - **A6 Unconfirmed rulings (T10).** Lines resting on R8 (rotation schedule) or R18 (phone-only reset, 08:64) stay open with the question attached until the owner confirms.

Cost if wrong: two lines stay open that may already be settled. Both were confirmed on 2026-12-18: 08:64 is ticked
Amended; checklist 24's rotation line stays open only as a cadence line (D-185).

> - **A7 Push budget.** A red checkpoint's fixes ride with the next checkpoint push, never a push of their own, unless the red blocks the next task's evidence. At the 8th run, stop and ask.

Cost if wrong: none; one red run (CP1) rode with the next push.

## Final review and fix wave

The whole-branch review ran at `c6ff4945` (base `9806aaeb`, 21 commits) with the seam table. Verdict: APPROVE after the
T10 fix wave. No Critical.

| Finding | What | Where it went |
|---|---|---|
| I1 | `CLAUDE.md` edited on two lines without the owner answer A5 requires | Kept (ruling 15); put to you; confirmed 2026-12-18 ("Owed to you" §1); D-187 |
| I2 | `scripts/ops-job-test.sh` and `scripts/staging-smoke.sh` (the T5 `run_jobs` change, the `/api/health` noindex line) never ran | Release gate (ruling 16); both ran and passed on master 2026-12-18 (§6); checklist 24's job lines ticked |
| M1 | D-177 still said the staging-smoke curls were the Caddy proof | Fix wave: D-177 points at `web-image-smoke.sh` and the CI step |
| M2 | D-177 recorded Q-origin as an owner answer; D-175 still said "no subdomain" alone | Fix wave: both reworded; Q-origin asked, then answered yes 2026-12-18 |
| M3 | `/AR` and `/ar/` spellings (case-insensitive Caddy, exact JS checks) | Deferred |
| M4 | The trial banner says 7 days after an override grants more | Deferred; a manual note in §5 |
| M5 | The override runbook's fallback SQL breaks on a `'` in the reason | Fix wave: "double every `'`" |
| M6 | An override shows in MRR at list price | Deferred |
| M7 | Arabic `issuedBy` names «رصيد», not "Raseed Stock" | Native-read list (§2) |
| M8 | Plan's D-number proposal differs from what landed; D-182 missing | Fix wave: D-182 (T7) added, T10 is D-187 |
| Fix-before-merge | `docs/API-CHANGELOG.md` M19 (six audit actions, `INVOICE_VOIDED` reason `OVERRIDDEN`, `GET /legal/terms` cache, invoice issuer line); D-184's colon list adds `Billing.tsx`; `M18-CLOSEOUT.md` update notes (`db:migrate` closed by D-183, the `isDeadlock` wording); DEPLOY-RAILWAY "stops resolving" | Fix wave |

The fix wave is docs only. No reviewer seat re-read it; CP5's CI run is its check.

## Pushes and CI runs

Budget: 8 CI runs for the milestone, a stop to ask at the 8th. **Used: 4 with CP5.** PR #40 is the only PR.

| # | Head | What | CI run | Result |
|---|---|---|---|---|
| 1 | `e371d247` | CP1: T1 to T4 (T4 overlapped T1 and T2) | 50218583690 | **failed**: production build (`check-sw.mjs` pinned the old two-entry denylist; T1 added the crawler files), and browser e2e and images with it. API e2e passed (T4's 13 override cases, the seed-vs-plans and issuer tests). Fixed by T1 fix 2, which rode with push 2 (A7) |
| 2 | `b84b9538` | CP2+3: T5, T7, T8, T9, T1 fix 2 (ruling 14 merged two checkpoints; T4 had already ridden CP1) | 50223023162 | green 9/9 |
| 3 | `c6ff4945` | CP4: T6 (the `ci.yml` edit, no scope prompt) | 50225724100 | green: every job, API e2e included, and the first run of the web-image indexing smoke; `secrets` 50225724045 green |
| 4 | the push after this close-out | CP5: the fix wave and T10 (docs only, but a full run: `changes` diffs the whole PR) | the controller records it | — |

gitleaks (`secrets.yml`) passed on every push so far.

## Gates

- **CI on PR #40 is the gate** (the owner's rule: CI's suites are not run locally). Last full green run: 50225724100 at
  `c6ff4945`, the last code commit.
- **Run locally at this close-out:** root `pnpm lint` and `pnpm typecheck`, `pnpm ops:test`,
  `node --test scripts/ci/ci-scripts.test.mjs`, and `iconv -f UTF-8 -t UTF-8` over every file the close-out touched.
- **Run locally during the build:** each task's touched unit files, the `node --test` script tests, the real web build
  (T1 fix 2), the `--url` mode of `web-image-smoke.sh` against fake servers with negative controls (T6). Each RED step
  and mutation is in the task reports in the SDD folder.
- **Not run during the milestone: `bash scripts/ops-job-test.sh` and `bash scripts/staging-smoke.sh`** (Docker Desktop
  was down all milestone). Both ran locally on master after the merge, on 2026-12-18, and passed (§6).

## Deferred (not blocking)

From the final review and the task reviews (the "minor (deferred)" lines are quoted verbatim):

- > Task T1: minor (deferred): M-2 placement test only checks "before first handle", not site level; M-3 DEPLOY-RAILWAY "stops resolving" wording; M-4 smoke section numbered 4b.

  M-3 is fixed in the fix wave; M-2 and M-4 stand (CI's image smoke now proves the behaviour M-2 was about).
- T2 (from ruling 5 above): `/ar/` paints LTR then flips (noindexed); the toggle drops the URL hash. With final review
  M3: one `isArabicLandingPath()` for `/ar`, `/AR` and `/ar/`, or a redirect to `/ar`.
- T3 (from ruling 6): the footnote text is hardcoded and reads `plans[0]` only; indentation.
- > Task T7: complete (commits 9d7556c..1066db0, review clean). Task T7: minor (deferred): pattern **/offline/db misses db.ts/db/index spellings; allow cases non-discriminating; ar key order.
- T8 (from ruling 12): minor 3, the web env-doc check is one-way (as briefed); minor 4, `DOCKER_HOST`. Minor 2 is done
  (the M18 close-out note).
- > Task T9: complete (commits 47816de..e1ccd34, review clean; minors: e2e done_few/'7' hard-coded, D-184 colon list lacks Billing.tsx:329 -> T10, A4 premise partial (UI uses TRIAL_DAYS constant)).
- > Task T6: complete (commits b84b953..c6ff494, review clean). Task T6: minor (deferred -> final wave): calendar test reads runbook paths not in TEST_READ_DOCS (docs-only rename breaks ops:test unseen); CLAUDE.md pointer lacks recorded owner answer (surface at close-out); ZAP out/zap uid 1000 on Linux.

  The CLAUDE.md item is in §1; the calendar-test gap stands: a docs-only rename of a runbook the calendar names skips
  `check` and breaks master on the next code PR (loudly, in `ops:test`). Cheap fix later: treat `docs/runbooks/**`
  named in the calendar as code, or move the existence check beside the guard.
- Final review M4: after `billing:override --trial-days 30` on an unverified owner, the verification banner still says
  "7-day trial" (`TRIAL_DAYS`); derive the days from `trialEndsAt` later.
- Final review M6: an override shows in the platform metrics at list price (D-172) with no payment behind it; one
  sentence in D-180, or exclude overridden companies from the rollup.
- Ruling 10 (metrics-rollup outside the heartbeat): confirmed by the owner 2026-12-18 (§1).
- **Still deferred from M18** (`docs/M18-CLOSEOUT.md` "Deferred"), except what M19 closed: the offline-module leaks
  (D-182), the `path.join` doc-read guard, the env-vs-`INFRASTRUCTURE.md` test and the `db:migrate` scripts (D-183),
  `MobileDrawer`'s close button and the support status link (D-182), the web root tests linted (M19-i), `GET
  /legal/terms` caching (D-183). The `isDeadlock` line there is corrected by an update note.

## Owed to you

### 1. Decisions

#### Still open

- **Done 2026-12-18: the installed app's address.** The `www` redirect is kept. You checked the app installed on your
  personal phone: its address is `raseedstock.com` (the apex), so the 301 from `www` (which also covers `/api/*` and
  `sw.js`) cannot strand it. Nothing more to do (`docs/runbooks/release-qa.md`, "M19 checks").
- **Moved to M20 as a code task: the log drain (16:16).** Railway has no log-drain setting (its docs: "Railway does not
  have a log drain setting, but you can forward stdout using a log forwarder (Vector, Fluent Bit) or emit logs from
  your app via a vendor SDK or OpenTelemetry"), and Better Stack has no Railway guide. By your decision the API sends
  its logs straight to Better Stack Logs over HTTPS, with a source token held in an env var on the Railway `api`
  service. Your part: create the Better Stack source and paste the token when M20 asks. The line stays open until
  then. This replaces "you set up the Railway log drain after the release".
- **Still open from the audits:** the external pen test before GA (budget and vendor, R12); signup source and demo
  data after the release (R17); the optional babel-only dedupe PR (R16); two of the three D-175 calls the M18
  close-out put to you (release notes hand-written; the rollback drill's scope). The third, no `app.`/`api.`
  subdomains, is part of the Q-origin yes.
- **R1 to R17 are reversible.** Say if any should change; R1 to R5 shape what customers see.

#### Answered by the owner (2026-12-18)

The answer, "yes to all and merge", to the recommendations below:

- **Q-origin: one origin, app noindexed (D-177): yes.** Quoted: "Q-origin YES (one origin, landing indexed, app
  noindexed)". Checklist 23's two noindex lines are ticked Amended. Indexed: `/`, `/ar`, `/terms`, `/terms/*`, `/login`,
  `/signup`; noindex: the signed-in app, every other path and every non-apex host.
- **The `www` redirect: kept.** Quoted: "www redirect kept (owner checks the installed app's address; reinstall from the
  apex if it shows www)". The installed app's address is `raseedstock.com`, checked 2026-12-18: nothing remains.
- **The refund arithmetic change (D-180, amends D-162): confirmed.** Quoted: "refund change (D-180) confirmed".
  `billing:refund` counts unused months only to the paid end, so time granted by `billing:override` is never refunded.
- **The tenant audit row for an override (A3): confirmed.** Quoted: "override reason/by platform-only (A3) confirmed". The
  reason and the operator's name are in the platform audit row only, because the tenant audit screen shows
  `before`/`after` to the customer's managers (the row carries the changed columns and `{ via: 'cli', ops }`).
- **R8, the rotation schedule: confirmed.** Quoted: "R8 rotation schedule confirmed". Checklist 24's rotation line
  stays open only as a cadence line: the procedure exists (`docs/runbooks/credential-rotation.md`), the rotation log is
  empty.
- **R18, the phone-only reset: confirmed.** Quoted: "R18 phone-only reset confirmed". 08:64 is ticked Amended (D-187)
  and leaves the pilot gate's open lines (six remain).
- **The log drain (16:16): Better Stack Logs.** Quoted: "Better Stack Logs yes, set up by the owner after the
  release". Superseded the same day: moved to M20 as a code task, because Railway has no log-drain setting; see "Still
  open".
- **`metrics-rollup` outside the reconcile heartbeat (ruling 10): confirmed.** Quoted: "metrics-rollup outside the
  heartbeat confirmed". A failing rollup is seen only in Sentry.
- **The two `CLAUDE.md` lines (final review I1): confirmed.** Quoted: "both CLAUDE.md lines confirmed". As kept:
  - "Running and releasing", before:
    ```
    - **Running and releasing:** `README.md`, `docs/OPERATIONS.md`, `docs/DEPLOY-RAILWAY.md`, `docs/INFRASTRUCTURE.md`,
      `docs/runbooks/`.
    ```
    after:
    ```
    - **Running and releasing:** `README.md`, `docs/OPERATIONS.md`, `docs/DEPLOY-RAILWAY.md`, `docs/INFRASTRUCTURE.md`,
      `docs/runbooks/`; every recurring review: `docs/operations-calendar.md`.
    ```
  - The prohibition, before:
    ```
    - **Never** `prisma migrate dev` / `db:migrate`, never reset a database you did not create, never point a command at
      a non-local database URL (`docs/AGENT-HANDOVER.md` §4).
    ```
    after:
    ```
    - **Never** `prisma migrate dev` (the `db:migrate` scripts are gone, D-183), never reset a database you did not
      create, never point a command at a non-local database URL (`docs/AGENT-HANDOVER.md` §4).
    ```

### 2. Reads (native Arabic, D-029)

Every Arabic string M19 added or changed, by file and key (`pnpm locale:diff --since 9806aaeb` lists the web ones with
their English):
- `apps/web/src/locales/ar/landing.json`: `hero.body`; `problems.title`, `problems.items.spreadsheets`, `.lost`,
  `.transfers`, `.value`; `features.valuation.title`, `.body`; `features.planVsActual.title`, `.body`; `contact.title`,
  `contact.setupTitle`, `contact.setupBody`, `contact.whatsapp`, `contact.demo`, `contact.demoSubject`; `footer.status`.
  The whole landing is also read at `/ar` as Google will see it.
- `apps/web/src/locales/ar/auth.json`: `verifyEmail.done`, `verifyBanner.available`, `verifyBanner.availableNoDate`,
  `verifyBanner.readOnly`, each in six forms (`_zero`, `_one`, `_two`, `_few`, `_many`, `_other`): the day phrase
  «يوم واحد», «يومين», «N أيام», «N يومًا», «N يوم» (D-184).
- `apps/web/src/locales/ar/billing.json`: `downgrade.projectsCount`, six forms.
- `apps/web/src/locales/ar/common.json`: `dashboard.moversCaption`, six forms; `nav.close` («إغلاق القائمة»);
  `support.status` («حالة الخدمة»), `support.statusLink` («تحقق من الأعطال»).
- `apps/web/src/locales/ar/platform.json`: `audit.actions.SUBSCRIPTION_OVERRIDDEN`, `PLATFORM_ADMIN_CREATED`,
  `BILLING_EXPORT_SERVED`, `PERSONAL_DATA_EXPORTED`, `VALUATION_RECOMPUTED`.
- `apps/web/src/locales/ar/settings.json`: `audit.actions.SUBSCRIPTION_OVERRIDDEN`.
- `apps/api/src/reports/report-labels.ts` (Arabic block): `auditActions.SUBSCRIPTION_OVERRIDDEN`
  («تعديل الاشتراك من قِبل المشغّل»), and **`invoice.issuedBy`**, «صادرة عن رصيد، info@raseedstock.com». This is the
  invoice's legal identity line. English says "Issued by **Raseed Stock**"; the Arabic names «رصيد», the product. Decide
  whether the trader's name stays «رصيد» in Arabic or becomes the Arabic for "Raseed Stock" (the existing Arabic
  `vatNote` has the same pattern, final review M7).
- The M18 reads (`docs/M18-CLOSEOUT.md` §2) are still owed.

### 3. Config (Railway `web` service; build variables, so a new web build, and phones see it after the PWA update prompt)

- **`VITE_STATUS_URL=https://raseed.betteruptime.com`** (R15). Until it is set, the landing footer and Help & support
  hide the status link, and checklist 23's "status page" line stays open.
- **`VITE_SUPPORT_WHATSAPP`** (E.164 digits, a WhatsApp Business number) and **`VITE_SUPPORT_EMAIL`** (for example
  `support@raseedstock.com`). Until set, the landing's secondary CTA is a `mailto:` demo request and the dialog shows
  `info@raseedstock.com`.
- **Keep the `www` domain attached to the `web` service.** The 301 to the apex lives in the web Caddyfile; detached,
  `www` answers an error (`docs/DEPLOY-RAILWAY.md`).
- **After the release:** submit `https://raseedstock.com/sitemap.xml` in Google Search Console and request indexing
  of `/` and `/ar`.
- **Log drain (16:16): moved to M20 as a code task** (answered yes to Better Stack Logs on 2026-12-18). Railway has no
  log-drain setting, so the API ships its logs to Better Stack Logs over HTTPS with a source token in an env var on the
  Railway `api` service. You create the Better Stack source and paste the token. M20 records the choice and the
  retention in `docs/INFRASTRUCTURE.md` and ticks 16:16 with the date.
- **A designed 1200×630 social image** (en and ar if you like), to replace the 512 px icon in `og:image`.

### 4. Owner acts (no code)

- **Q1, Q2 and Q6 with the client:** the seat rule (D-015), the ACCOUNTANT scope (`homeProjectId`), the
  return-from-site cost (D-019). Pilot gate lines 09:65, 09:40, 11:54.
- **One live Arabic forgot-password email** that lands in the inbox, not spam, with the date recorded (08:76). M13
  production has the flow.
- **The timed storekeeper run** on a mid-range Android (01:10, 01:144).
- **The domain's registrar, expiry and auto-renew** in Hostinger, into `docs/INFRASTRUCTURE.md` §2; then the "expiry
  minus 60 days" reminder.
- **Import the operations calendar once:** `pnpm ops:calendar`, then import `out/operations-calendar.ics` into a calendar
  of its own (`docs/operations-calendar.md`); after a doc change, delete that calendar and import again.
- **Launch items:** trademark searches (Kenya, Egypt, Turkey), testimonials with written permission, Paystack live mode
  with one real small payment and refund, phone alerts (or accept email on the phone), the launch plan, the pilot's
  stable period before public signups, the partner's sales summary.

### 5. Manual checks

- **After the release:** `curl -sI -H 'Host: raseedstock.com' https://raseedstock.com/items` shows
  `x-robots-tag: noindex`, and the same for `/` shows none; `https://www.raseedstock.com/x?y=1` answers 301 to
  `https://raseedstock.com/x?y=1`.
- **One manual Lighthouse run** of the released landing (`scripts/perf/lighthouse.mjs`, `seo` included), numbers filed
  (checklist 23 Verify).
- **The first weekly review:** check the sync-rejection `jq` filter in `ops-review.md` by hand on a real export (jq was
  never run on one).
- **After an override on an unverified owner** (final review M4): tell them the banner's "7-day trial" is superseded by
  the date shown.
- **The landing's problems section:** the partner confirms it is in the customers' words.

### 6. Merge and release

- **Merge:** PR #40 is approved for merge by the owner (2026-12-18), once the answers commit is green.
- **Release gates M19 adds: both PASSED on 2026-12-18**, run locally on master (the M19 merge) with Docker up:
  - **`bash scripts/ops-job-test.sh`: exit 0**, "PASS: ops image (backup, restore, offsite drill, extraction,
    synthetic, scheduled jobs, database-size alert)". It includes the new cases "jobs-sweepfail: a failed company in
    billing-sweep (findings 1): reconcile /fail, backup OK, exit 0"; "jobs-termsfail: a failed company in terms-notice
    (findings 1): reconcile /fail, backup OK, exit 0"; and "jobs-metricsfail: a metrics-rollup finding is not counted
    (D-170): reconcile OK, exit 0". Checklist 24's job lines are ticked on this.
  - **`bash scripts/staging-smoke.sh`: exit 0**, "PASS: staging smoke test" (release-qa item 2). Its indexing section:
    noindex on `/items`, `/settings/billing`, `/platform/login`, `/forgot-password`, static files, `/termsx` and `/ar/`;
    200 and no `x-robots-tag` on `/`, `/ar`, `/terms`, `/terms/<date>`, `/login`, `/signup`, `/robots.txt`,
    `/sitemap.xml`; `robots.txt` is `text/plain` with the Sitemap line and the sitemap is XML;
    `www.raseedstock.com/x?y=1` answers 301 to `https://raseedstock.com/x?y=1`; `GET /` on a non-apex host is noindex;
    `/api/health` is noindex.
  - No migration, so nothing new to rehearse.
- **The M14 to M18 gates still apply and are the remaining ones** (`docs/M18-CLOSEOUT.md` §6 and release-qa §A): the
  release rehearsal with its numbers recorded, the one-time `release-2026-12-13` tag, the M14 to M17 Railway settings,
  the stale `cancelledAt` count, and the API before `backup`.
- Release only on your word, after release-qa.

## Release notes: the M14 to M19 release

### What users see

- **Signing in (M14):** an optional authenticator code (two-step sign-in) with recovery codes, set up from "Password
  and sign-in"; a manager can reset a user's two-step sign-in; after repeated failed sign-ins the account locks for a
  while and its owner gets an email.
- **Billing (M15 to M18):**
  - prices come from a dated price list; a rise reaches a company only 30 days after its email notice;
  - billing emails: trial ending, renewal, grace, read-only, and a payment receipt;
  - the invoice PDF downloads from the Billing page; M-Pesa is offered to Kenyan companies;
  - a cancel takes effect at the end of the paid period and can be undone until then, with an optional reason and a
    cancellation email to the managers;
  - the VAT position is stated on pricing, Billing, the invoice and the receipt;
  - a read-only company can take one full export.
- **Imports and reports (M15, M17):** an import can be undone within 7 days; templates have dropdowns and a version;
  report rows link to the item card; long reports scroll smoothly and print every row; the item card exports to Excel.
- **Saving at the same time (M15):** a save over someone else's newer change is refused with a message instead of
  overwriting it.
- **Terms (M17c):** public `/terms` pages; a terms change applies by continued use, with a banner and an email to the
  managers (dormant until a version is published).
- **Users (M17):** a manager can correct another user's email or phone; a new user starts in the manager's language.
- **Getting started and help (M18):** the dashboard's setup checklist; Help & support with email, WhatsApp (once set),
  "Report a problem" and "Suggest an improvement".
- **M19:**
  - the public landing page: the problems Raseed solves, valuation and plan-vs-actual features, setup on request, a
    WhatsApp or demo button, a service-status link (once set);
  - an Arabic landing at `raseedstock.com/ar`; search engines see the landing and the terms, not the app;
  - the invoice PDF names its issuer, Raseed Stock;
  - a close button in the mobile menu; a service-status link in Help & support (once set);
  - Arabic day and project counts read correctly for every number.
- **Platform console:** the Metrics page (M18); audit labels for the new operator actions (M19).

### Operator steps (from `docs/runbooks/release-qa.md`, which owns them)

1. **§A Gates:** the PR's `gate` and `secrets` green; `upgrade from release` green against today's `release`; a real
   `scripts/staging-smoke.sh` run (item 2; passed 2026-12-18 on master); the release rehearsal for the M14 to M18 migrations (item 3).
2. **§A M18 checks:** push the one-time `release-2026-12-13` tag; the repository-private check (your call while it is
   public); the stale `cancelledAt` count (expect `0`).
3. **§A M14 to M17c prerequisites:** `TENANT_MFA_KEY` and `AUTH_DATABASE_URL`'s `connection_limit` (items 4, 5);
   `JOBS_TOKEN`, `JOBS_URL`, `RECONCILE_HEARTBEAT_URL`, `JOBS_SKIP_COMPANY_IDS`, `EMAIL_PROVIDER=resend` (items 7 to
   10); `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30`, the optional database-size alert, the release order (items 11 to
   13); terms stay dormant (item 14); no production `tenant:delete --execute` yet (item 15).
4. **M19 additions:** `bash scripts/ops-job-test.sh` (passed 2026-12-18; re-run if `docker/ops` changes);
   `VITE_STATUS_URL`, `VITE_SUPPORT_WHATSAPP`, `VITE_SUPPORT_EMAIL` on `web` before its build; `www` attached to `web`.
   The installed-app address check is done (`raseedstock.com`, 2026-12-18).
5. **§B The release (items 16, 17):** merge, `git push origin origin/master:release`, tag it; deploy `api` and `web`
   together, and `api` before `backup`.
6. **§C After the deploy (items 18 to 24):** health and monitors; the price list shows only the baseline rows; time
   zone; the reconcile heartbeat green after the next cron; backups; the M14 post-release checks; the dated follow-up.
   M19 adds: the `curl -I` indexing checks (§5 above) and the Search Console sitemap submission.
7. **§D Manual QA (items 25 to 27):** the release checklist on an Android phone and a desktop; the partner's Arabic
   walkthrough, including `/ar` and the M19 reads (§2); an exploratory session on the newest feature (the landing and
   `billing:override`).
8. **§E Record it** in the close-out of the release.
