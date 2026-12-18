# M20 close-out: API log shipping to Better Stack, and the M19 carries

M20 is a small milestone. It does the one code task M19 handed over (checklist 16, line 16: logs retained and
searchable) and clears the M19 "Deferred" list that was cheap to clear. The API now sends its own log lines to Better
Stack Logs when two env vars are set (D-188). The landing's `/ar` check lives in one place and the language toggle keeps
the URL hash. An override period shows in MRR at list price, now stated in D-180 (no marker exists without a
migration). Two CI and lint guards from the M19 carry list are tightened.

- **Plan:** `docs/superpowers/plans/2026-12-18-m20-log-shipping-and-carries.md`.
- **Rulings and the run log:** the SDD ledger (`.superpowers/sdd/2026-12-18-m20-log-shipping-and-carries/progress.md`),
  with the task reports, the four task reviews, the final review (`final-review.md`) and the fix-wave re-review
  (`fix-wave-review.md`) beside it.
- **Decisions:** D-188 (new) and a dated update to D-180. Task 3 took no D-number: the ledger reserved D-189 for it, and
  it needed only the D-180 sentence.
- **Branch:** `m20-log-shipping-and-carries`, cut from master `2ebb7cf0` (M19 merged and closed out). No migration.
- **Process:** subagent-driven, one fresh implementer and one fresh reviewer per task, a whole-branch final review at
  `6b954254`, one fix wave (the T1 implementer resumed) and a scoped re-review of it.

**Status:** built and reviewed; **not pushed, not merged, not released.** Shipping stays off until you set the two env
vars (below).

## Release position

- **Released 2026-12-18 at about 10:00 UTC** (the owner's "merge it and release"): `release` moved from `bccc4f98` (M13, tag `release-2026-12-13`) to `a0d8dad3` (M14 to M20, tag `release-2026-12-18`). All 20 M14 to M18 migrations applied, the plan seed ran, `/api/health/ready` 200, logs arriving in Better Stack (checklist 16 line 16 ticked). The lines below were written before the release.
- **Production still runs M13.** M14 to M19 are merged to master and unreleased; M20 joins them on its own merge.
- **M20 adds no migration.** Nothing under `apps/api/prisma/**` changed; the newest migration stays
  `20261218100000_m18_metrics_rollup`. No new npm dependency (no `package.json` or lockfile change).
- **No route, error code or request or response schema changed**, so `docs/API-CHANGELOG.md` is untouched. It lists no
  env vars.
- **Rollback safety:** with `BETTERSTACK_LOGS_URL` and `BETTERSTACK_LOGS_TOKEN` unset the API runs exactly as before
  (the shipper is never built), so rolling back or never setting them is safe. The only behaviour change that is always
  on: the two platform sign-in log lines no longer carry `ip` (D-188, "Owed to you" §2).
- **Release:** M20 releases with M14 to M19, on your word. Setting the two variables is one optional operator step
  (`docs/runbooks/release-qa.md`, "M20 checks"); the release is not blocked on it.

## What M20 delivered

| Task | What | Decision |
|---|---|---|
| T1 | `apps/api/src/common/logging/log-shipper.ts` (`LogShipper`, `logShipperFromEnv`): batches the pino lines (500 lines or 1 MB, 1 s), one request in flight, a 5 s abort, a bounded queue that drops the oldest, a failed batch dropped and never retried, one throttled warning to stderr (counts only, never the token or a line). `buildPinoHttpOptions` writes to stdout and the shipper through `pino.multistream`; `flushOnShutdown` closes it beside Sentry's flush. `BETTERSTACK_LOGS_URL` (https, a path allowed) and `BETTERSTACK_LOGS_TOKEN` are validated as a pair in `config/env.ts`. The platform sign-in "password accepted" and "signed in" lines lost `ip`. Docs: INFRASTRUCTURE and DEPLOY-RAILWAY rows, `runbooks/monitoring.md` "Logs", THREAT-MODEL §14, the privacy set (subprocessors, data inventory, transfer impact assessment, DPIA screening, privacy and DPA drafts, counsel brief), checklist 16 evidence | D-188 |
| T2 | `isArabicLandingPath` in `apps/web/src/seo/site.ts` is the one `/ar` check (`/ar`, `/AR`, `/ar/`), pinned against `public/locale-boot.js` by executing the script; the landing's language toggle (`LandingTopBar`, `LandingFooter`) keeps the URL hash | none |
| T3 | An override period shows in MRR at list price: no durable "granted, not paid" marker exists without a migration, so D-180 carries a dated update note naming it (and that a `READ_ONLY` company revived by a plan override counts as `ACTIVE`) | D-180 update |
| T4 | `scripts/ci/changes.mjs` `calendarRunbooks`: a runbook the operations calendar names is code for CI; the web lint pattern bans `offline/db.ts`, `offline/db.js` and `offline/db/**` spellings (`apps/api/test/lint-guards.test.ts` fixtures); the six site-level noindex lines are checked as site-level in `apps/web/security-headers.test.ts`; the smoke section renumbered | D-182 note |
| Fix wave | Sentry's fetch integration ignores the shipper URL (no breadcrumb flood, no trace headers to Better Stack); consumed queue items released so the memory claim holds; a no-loop test that can fail; a test that no log line carries an `ip` key; the unref test covers all three timers; the hash-less toggle test | D-188 |

No Arabic strings were added (T2 added no keys), so there is no new native-read item.

## Rulings

Every ruling, quoted **verbatim** from the ledger (`progress.md`), in ledger order (typos included); the cost if wrong
follows each quote, outside it, where the line does not state one. The owner gave no answer during M20; its one
inherited answer ("Better Stack Logs, yes, set up by the owner", M19 close-out) is in "Owed to you".

> - M20-0 scope: log shipping (M19 close-out §1/§3) + M19 "Deferred" minors. M18 deferred bigger items (exactOptionalPropertyTypes, knip, product features) stay deferred.

> - M20-a: see plan T3 (MRR override: exclude only if a durable marker exists without a migration; else a sentence in D-180).

> - Advisor plan review (2026-12-18) applied: jest not vitest in api; AbortController not AbortSignal.timeout; add `message` from `msg`; https URL, path allowed; pino.destination(1); flushOnShutdown helper; tsconfig.scripts check; full privacy doc set; owner question: source region europe.

Cost if wrong (M20-0, M20-a, advisor list): a scope line, and the MRR sentence in D-180; the advisor list is what the plan applied, none of it a risk.

> Scan clean. Ruling: a new D-entry in T3 is D-189; T2/T4 take D-190+ only if needed — cost if wrong: renumbering docs.

Cost if wrong: stated in the line; in the event, T3 needed no D-number.

> Ruling: the platform sign-in log lines lose `ip` (implementer's fix stands); the forensic gap (password accepted then 2FA abandoned leaves no address) goes to the owner in the close-out with options (accept / audit row / ip back on one line) — why: matches "no personal data in logs" and the shipping claim; cost if wrong: one small forensic gap until the owner answers.

Cost if wrong: stated in the line. The question is "Owed to you" §2.

> Ruling: staging-up.sh stale probe comment deferred (retired stack, D-175) — cost: a stale comment.

Cost if wrong: stated in the line; listed in Deferred.

> Ruling: plan Review Focus 5 fixed to allow a URL path (d27004ce, controller docs commit).

Cost if wrong: none; a documentation fix.

> Ruling: implementer's extra docs (THREAT-MODEL §14, OPERATIONS, SLO, monitoring rename) accepted — handover rules require them.

Cost if wrong: none; the extra docs are the ones the handover rules require for a new outbound call and secret.

> - Task 1: complete (commits 57a1549..570ae3d, review clean: APPROVE, 0C/0I/5 minor). Ruling: minors 1 (memory ~2x cap: fix the compaction line + doc claim), 4 (never-write test non-discriminating), 5 (D-188 line count), 3 (unref coverage), and the missing "no ip key" assertion go to the final fix wave (T2 implementer is writing concurrently; one writer at a time) — cost if wrong: none shipped, branch not pushed. Minor 2 (warn after last failure) and staging-up.sh:229 comment: deferred, listed in close-out.

Cost if wrong: stated in the line; the fixes landed in the fix wave and the two deferred items are in Deferred.

> - T2 report DONE_WITH_CONCERNS (bed4db79). Ruling: (a) deferred — /me has trialEndsAt + daysLeft but no trial length; exposing it is an API change for a wording nit the M19 close-out already covers by a manual note — cost: banner says "7-day" after an override until changed. Ruling: (d) N/A — premise false (LandingPricing sameAcross/annualIsTenMonths). Implementer's concern (verification shortens an override) checked: false — AuthService.restoreTrial keeps a later trialEndsAt ("Never shortens a trial that already ends later").

Cost if wrong: (a) is stated in the line; (d) none, the premise was false; the concern check was by reading `AuthService.restoreTrial`.

> - Task 2: complete (commits d27004c..bed4db7, review clean: APPROVE 0C/0I/3 minor). Ruling: minor 1 (hash-less toggle test) and the duplicate isArabicLandingPath call go to the final fix wave; scroll-to-section deferred (not asked) — cost: none shipped.

Cost if wrong: stated in the line.

> - Final review: APPROVE WITH FIXES (0C/1I/10m), final-review.md. Ruling: one fix wave (resume T1 implementer) = I-1 + the 5 fix-before-merge minors + cheap can-waits (pino-options 'sync' comment, T2 hash-less toggle test, T2 duplicate call). Deferred to close-out: outage-tail warning, staging-up.sh comment, raw non-Prisma 5xx message in log line, scroll-to-section — cost: small, none user-visible. FIX_BASE: 6b954254

Cost if wrong: stated in the line.

## Final review and fix wave

The whole-branch review ran at `6b954254` (base `2ebb7cf0`). Verdict: APPROVE WITH FIXES, 0 Critical, 1 Important, 10
minor. The fix wave (the T1 implementer resumed) and a scoped re-review followed; the re-review found all seven items
FIXED and no new breakage.

| Finding | What | Where it went |
|---|---|---|
| I-1 | Sentry's default fetch integration recorded every shipper POST as a breadcrumb (filling the last-100 trail with `POST` lines that crowd out the Paystack, Resend and HIBP crumbs) and added `sentry-trace` and `baggage` headers to it | Fixed (`45d9e69f`): `buildSentryOptions` swaps in a configured `nativeNodeFetchIntegration` that ignores the shipper URL; probed live against `@sentry/node` 11.26.0 by the re-review |
| m1 | Memory bound looser than the "8 MB" the docs said (consumed items stayed referenced until compaction) | Fixed: items released as `head` advances; the docs now say 8 MB queued plus the batch in flight (up to 1 MB) |
| m2 | The test cited for "no loop" could not fail | Fixed: a real pino wired through `buildPinoHttpOptions` with a failing fetch |
| m3 | Nothing pinned "no IP in any log line" | Fixed (`e63e5184`): `platform-mfa.e2e-spec.ts` asserts no `ip` key in any captured line |
| m4, m5, m6 | Unref test covered one timer; D-188 line count; D-180 `READ_ONLY` to `ACTIVE` note | Fixed |
| can-wait | pino "sync" comment; hash-less toggle test; duplicate `isArabicLandingPath` call | Fixed (`cb39507f`) |
| rest | Outage-tail warning, `staging-up.sh` comment, raw non-Prisma 5xx message in a log line, scroll-to-section | Deferred (below) |

Commits on the branch, oldest first: `57a15496` plan; `1ebdafeb` and `570ae3d2` T1; `d27004ce` plan Review Focus 5;
`bed4db79` T2; `4698597f` T3; `6b954254` T4; `45d9e69f`, `e63e5184`, `cb39507f` the fix wave; then this close-out.

## Pushes and CI runs

Budget: 4 CI runs for the milestone, a stop to ask before a 5th. **Used: 2.** PR #42 is the only PR.

| # | Head | What | CI run | Result |
|---|---|---|---|---|
| 1 | `11c770d7` | the whole milestone (T1 to T4, the fix wave, this close-out) | 50253604921 | green 9/9 (API e2e with the new `ip` assertion and the Sentry e2e included; gitleaks green) |
| 2 | the owner's answers | docs only, but a full run (`changes` diffs the whole PR) | the controller records it | — |

## Gates

- **CI is the gate** (the owner's rule: CI's suites are not run locally). It has not run on this branch.
- **Run locally (pre-final gate at `6b954254`, logs in the SDD folder):** root `pnpm lint` exit 0, `pnpm typecheck`
  exit 0, `node --test scripts/ci/ci-scripts.test.mjs` exit 0, `pnpm ops:test` exit 0. At this close-out: root
  `pnpm lint` and `iconv -f UTF-8 -t UTF-8` over every file touched.
- **Run locally during the build:** the scoped jest runs (`src/common/logging`, `src/config`, `src/app-shutdown`: 5
  suites, 122 tests at T1; `log-shipper.test.ts` and `instrument.test.ts`: 18 tests after the fix wave;
  `test/lint-guards.test.ts`: 29), the scoped vitest runs (`seo.test.ts`, `i18n.test.ts`, `Landing.test.tsx`,
  `security-headers.test.ts`), and `tsc -p tsconfig.scripts.json --noEmit` for the API scripts (exit 0). Each RED step
  and mutation is in the task reports.
- **CI must confirm:** `platform-mfa.e2e-spec.ts` (the new "no `ip` key" assertion and the "password accepted" line it
  still finds) and `sentry.e2e-spec.ts` GREEN; the API unit and e2e suites (no shipper is configured in CI, so
  `logging.e2e-spec.ts` is unaffected); the `env-doc.test.ts` pin on `INFRASTRUCTURE.md`; the web gate; the `changes`
  job reading the calendar; the image build (`nest build` and `tsconfig.scripts.json`).
- **Not run:** `bash scripts/ops-job-test.sh` and `bash scripts/staging-smoke.sh`. No `docker/ops/` file and no
  non-comment line of a `scripts/*.sh` file changed in M20 (T4 renumbered comments; `bash -n` passes on both).

## Deferred (not blocking)

- **T2 (a), the verification banner's trial length** (the "7-day" wording after a `billing:override` grants more): needs
  `/me` to expose the trial length (it has `trialEndsAt` and `daysLeft` only), an API change for a wording nit. Verifying
  an email does not shorten an override (`AuthService.restoreTrial` keeps a later `trialEndsAt`).
- **T2 (d), the pricing footnote: N/A.** The premise was false: `LandingPricing` already requires every plan to agree
  (`sameAcross`) and gates "2 months free" on `annualIsTenMonths`.
- **Outage-tail warning:** the shipper warns on a failing window, not once more after the last failure (T1 minor 2).
- **`scripts/staging-up.sh:229` stale comment:** its TRUST_PROXY probe greps for an `ip` field that the sign-in lines no
  longer carry, so the probe reports "skipped". The stack is retired (D-175).
- **A raw non-Prisma 5xx message in a log line** (final review minor; the log line can carry a non-Prisma 5xx error message as written, and scrubbing it is a separate task).
- **URL prefix match** in `instrument.ts` `isLogShippingRequest` (a path `/ingest` would also ignore `/ingestX` on the
  same origin; Better Stack URLs are origin-only, so harmless).
- **Sentry trace headers to Paystack, Resend and HIBP** (`sentry-trace` and `baggage`, with the public key): pre-existing;
  `tracePropagationTargets: []` later if you want it.
- **Scroll to a section** after the landing toggle (not asked).
- **T4 low notes:** `changes.mjs` throws a bare ENOENT if the calendar is missing (fail-closed, fine); the site-level
  guard test's block header (`:{$PORT`) breaks loudly if the Caddyfile site address changes.
- **D-182's dynamic `import()` gap:** a dynamic `import('offline/db')` is still not banned.
- **Still deferred from M18 and M19:** everything in `docs/M19-CLOSEOUT.md` "Deferred" that M20 did not name above.

## Owed to you

### 1. Decisions

**Answered by the owner (2026-12-18):** "Decide all based on your recommendations". As decided:

1. **Region: europe, which Better Stack refused; the US region instead (2026-12-18).** Better Stack's account offers
   only "United States" (creating with `europe` returned 422, valid option `us_west`), and the owner chose the US
   region. The source `raseed-api` exists in `us_west` (D-188 update).
2. **The platform sign-in IP: (a), accept the gap.** The two platform sign-in log lines stay without `ip`; completed
   sign-ins and failures keep it in `platform_audit_logs`. Revisit if a second operator account or an incident makes the
   abandoned-second-step case matter.
3. **Retention: the free plan's 3 days for the pilot**, moving to a paid bundle's 30 days before public signups (a
   launch item). Railway's own log view stays the full record either way. The number is filled in the three docs when
   the source exists (§2 step 4).
4. **The DPA: accept Better Stack's DPA in the account before setting the two variables**, as with Sentry's (it is not
   shown to apply automatically to a free account). Setting the variables waits on that step (§2 step 1).

The questions as put:

1. **The Better Stack source's data region.** Recommended: **europe**, matching the EU-only Sentry rule. It cannot be
   changed after the source is created, so choose before you create it. Cost if wrong: a new source and a new token,
   and the history in the old one stays where it was.
2. **The platform sign-in IP trade-off (D-188).** The two log lines "platform admin password accepted" and "platform
   admin signed in" no longer carry the operator's IP, to keep personal data out of what is shipped. A completed sign-in
   and every failure keep the IP in `platform_audit_logs`; the one gap is a password accepted and then the second step
   abandoned, which leaves no address anywhere. Options: (a) accept the gap (the recommendation; one operator, a small
   forensic loss); (b) add an audit row for the password-accepted step; (c) put `ip` back on that one line (it would
   then ship to Better Stack).
3. **The log retention number**, once the source exists (the free plan's 3 days, or a paid plan's 30; the docs read
   "[owner]" until you fill it in `docs/INFRASTRUCTURE.md`, `runbooks/monitoring.md` and `privacy/subprocessors.md`).
4. **Whether Better Stack's DPA covers the free account.** The T1 docs mark it open
   (`privacy/transfer-impact-assessments.md` "what is owed", the DPA draft's counsel note, `legal/counsel-brief.md`
   question 4). Your answer, or counsel's, goes there.

### 2. Your actions

Status 2026-12-18: steps 1 to 3 are done (the owner accepted the DPA the same day); step 4 is after the release.

1. **Done:** the owner accepted Better Stack's DPA in the account (decision 4, 2026-12-18), and the source `raseed-api`
   was created (region `us_west`, not `europe`; see §1).
2. **Done:** `BETTERSTACK_LOGS_URL` and `BETTERSTACK_LOGS_TOKEN` are set on the Railway `api` service with
   `--skip-deploys`. Production runs M13, which has no shipper, so nothing ships until the release deploys. Both or
   neither: the API refuses to boot with one alone.
3. **Done:** one test line (no tenant data) was answered 202. The retention is 3 days (free plan), filled in the docs.
4. **After the release:** confirm the boot line `Raseed API listening on :3000 (production)` is in the `raseed-api`
   source, then **tick checklist 16 line 16 with the date**
   (`docs/raseed-checklists/16-observability-and-reliability.md`; it stays `[ ]` until you do).

## Release notes addition (to the M14 to M19 release notes in `docs/M19-CLOSEOUT.md`)

### What users see

Nothing. M20 changes no screen except that the landing's language toggle keeps the section you were reading
(`/#pricing` to `/ar#pricing`).

### Operator steps

- **Done 2026-12-18:** the owner accepted Better Stack's DPA in the account. The two Better Stack variables are already set on
  Railway `api` (2026-12-18, `--skip-deploys`; "Owed to you" §2), so logs ship as soon as the release deploys. The API
  boots without them if they are ever removed.
- Nothing else: no migration, no new service, no ops-image change.
