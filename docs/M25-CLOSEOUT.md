# M25 close-out: CI and quality

**In plain words.** M25 changes nothing a user sees: no screen, route or error message is new. Underneath:
- zod, the validation library, moves from version 3 to version 4, which closes the one security advisory the audit was
  ignoring; it makes the app's first download about 14 KB (gzip) bigger, so the budget for that download is raised from
  200 to 210 KB, a decision for the owner to confirm;
- the two document-number search indexes that M24 found useless are dropped;
- CI now also checks: every read route has an EXPLAIN entry; no unused export or file (knip); the README's setup still
  brings the app up on a clean machine; a storekeeper's journey on a phone; layout shift on four key loads; and 28
  screenshots of seven key screens;
- each production image gets a software bill of materials (SBOM), and release notes come from commit subjects;
- the upgrade test now starts from the 2026-12-19 release, and `valuation:recompute` finds a stale stored movement cost.

What is still owed: the owner's word on the budget and on a Lighthouse job, and the CI runs that write and then check
the screenshot baselines ("CI evidence" below).

- **Plan:** `docs/superpowers/plans/2026-12-19-m25-ci-and-quality.md`.
- **Rulings and the run log:** the SDD ledger, `.superpowers/sdd/2026-12-19-m25-ci-and-quality/progress.md`, with the
  task briefs, reports and review packages beside it (git-ignored scratch, deleted at merge: everything a later reader
  needs is in this file and D-196).
- **Decision:** D-196 (new), with an update note under D-098.
- **Branch:** `m25-ci-and-quality`, cut from master after the 2026-12-19 release records merged (pull request #55).
  Pull request #56.
- **Process:** subagent-driven, one fresh implementer and one fresh reviewer per task. Task 2, Task 5, Task 9 and Task
  12 each had one fix round; Task 5 was reopened after CI run 50518517325 for the two zod 4 regressions it showed, and
  had a follow-up. Task 11 had a follow-up (a positive control for the layout-shift observer). The other tasks were
  approved without a fix round.

**Status:** built. Not merged, not released: both wait for the owner's word.

## Release position

- **No API change.** No route, response shape or error code changed; `CLIENT_LEVEL` is unchanged. Inside a
  `VALIDATION_FAILED` body some zod codes have new names and a few extreme inputs list fewer or more issues (D-196,
  "Accepted zod 4 differences"). `docs/API-CHANGELOG.md` is untouched.
- **One migration, contract-only:** `20261221100000_m25_drop_docno_search_indexes` drops
  `movements_companyId_docNo_search_idx` and `transfers_companyId_docNo_search_idx` (plain `DROP INDEX IF EXISTS`).
  No code names them and no query used them under RLS, so the previous release's API runs on it, and either deploy
  order is safe. A plain drop takes a brief lock on two small tables (production `movements` about 2,000 rows,
  `transfers` 0 on 2026-12-19). See `docs/runbooks/release-qa.md` "M25 checks".
- **One new dependency,** a root devDependency: knip 6.57.0. zod moves 3.25.76 to 4.6.7. No new variable.
- **Rollback.** The previous release's web and API run on this schema. Recreating the indexes, if ever wanted, is the
  M23-b migration's `CREATE INDEX` statements (the migration's rollback line).

## What M25 delivered, per task

| Task | What changed | Symbols and tests |
|---|---|---|
| 1 (`test(upgrade): rewrite the fixture against release-2026-12-19`) | The upgrade fixture on the 2026-12-19 release schema: 54 migrations, a row in all 42 tables; the wrong `item_balances` value 50500.00 corrected to 45500.00 | `apps/api/test/fixtures/upgrade/release-fixture.sql`, `release-fixture-check.sql`; step 4 of `scripts/ci/upgrade-from-release.sh` asserts all 42 |
| 2 (`perf(search): pin the docNo search plan under RLS and drop its unused indexes`, fix `test(search): pin the docNo index drop itself, deallocate the prepared statement in a finally`) | The migration above; the two queries moved byte for byte into builders | `transfersQuery`, `movementsQuery` in `apps/api/src/search/search.service.ts`; `schema-indexes.e2e-spec.ts` "document-number search under RLS (M25 Task 2)" and "the M23-b docNo indexes are gone" |
| 3 (`fix(valuation): recompute lists and repairs a stale stored movement cost`) | `valuation:recompute` compares each stored movement cost with the replay | `compareMovements` (`apps/api/src/jobs/ledger-reconcile.ts`), `staleMovements` (`apps/api/scripts/valuation-recompute.ts`); `valuation-recompute.test.ts` |
| 4 (`test(perf): a CI check that every GET route has an EXPLAIN source or an exemption`) | 58 GET routes: 40 with a perf source, 18 exempt with a reason, checked in CI | `EXPLAIN_ROUTES`, `EXPLAIN_EXEMPT` in `apps/api/test/fixtures/explain-routes.ts`; a case in `validation-coverage.e2e-spec.ts` |
| 5 (`test(shared): pin validation behaviour before the zod 4 move`, `build(deps): zod 4 (clears GHSA-mrhx-c7xc-m3w5)`, fixes `fix(web): zod never attempts eval under the CSP`, `fix(shared): a failed check before a transform skips the object's refines, as on zod 3`, `fix(shared): the two-step code schemas skip the refine after a failed length check, as on zod 3`) | zod 4.6.7; the audit ignore list emptied; zod 3 behaviour restored where a caller depends on it; jitless; `{ abort: true }` before transforms; the budget 210 KB | `zod4-contract.test.ts` (127 pins), `env.test.ts` (98), `corrections.service.test.ts`, `apps/web/src/zodConfig.test.ts`; `offsetDateTime`, `packages/shared/src/zod-config.ts`; `INITIAL_LIMIT` |
| 8 (`feat(ops): release notes from commits`) | Release notes from commit subjects | `scripts/ops/release-notes.mjs` (`pnpm release:notes`), `release-notes.test.mjs`; release-qa item 16 |
| 9 (`ci(images): an SPDX SBOM for each production image`, fix `docs(ci): the SBOMs come from the pull request's run`) | Three SPDX SBOMs per run, kept 90 days | `anchore/sbom-action@v0` steps in the `images` job; release-qa item 16 |
| 10 (`ci: a fresh-clone job that runs the README's setup block`) | The README's setup block runs on a clean checkout and the API answers `/health/ready` | job `fresh-clone`; `scripts/ci/readme-setup.mjs` `extractSetup`; `ROOT_CODE_DOCS` in `scripts/ci/changes.mjs`; `CODE_JOBS` in `scripts/ci/gate.mjs` |
| 7 (`chore: remove what knip found unused`, `build(lint): knip in the root lint`) | knip in `pnpm lint`; one export and four types removed | `knip.jsonc`; `pnpm lint:unused` |
| 6 (`build(deps): pnpm dedupe`) | 43 package names deduplicated; a quarterly check | `pnpm-lock.yaml`; calendar `dedupe-check`; `docs/runbooks/ops-review.md` "Quarterly" 8 |
| 11 (`test(e2e): a phone project with a storekeeper flow and a layout-shift check`, `test(e2e): prove the layout-shift observer reports a shift`) | The `mobile` project (Pixel 7); a storekeeper journey in two languages; four layout-shift cases and a positive control | `playwright.config.ts` projects; `e2e/mobile-storekeeper.spec.ts`, `e2e/mobile-cls.spec.ts` (`measureCls`) |
| 12 (`test(e2e): screenshot comparison of key screens`, fix `ci: thirty minutes for the browser and API e2e jobs`) | 28 screenshots compared; the `visual-snapshots` artifact; two job timeouts 30 minutes | `e2e/visual.spec.ts`; `snapshotPathTemplate` and `expect.toHaveScreenshot` in `playwright.config.ts`; `docs/runbooks/visual-baselines.md` |
| 13 | D-196, this file, the handover, release-qa "M25 checks", the checklist notes | docs only (and one comment in `apps/web/scripts/check-bundle-size.mjs`) |

Tasks ran in the order 1, 2, 3, 4, 5, 8, 9, 10, 7, 6, 11, 12, 13 (ledger rulings 2 and 8).

## The measured numbers

| Measure | Before M25 | After |
|---|---|---|
| Initial JS (gzip level 9, `check-bundle-size.mjs`) | 191.86 KB on zod 3.25.76 | 205.93 KB on zod 4.6.7; 205.65 KB after the jitless fix (budget 210 KB, headroom 4.35 KB) |
| Largest lazy chunk | `ar` 37.18 KB | unchanged (budget 100 KB) |
| zod modules in the entry chunk (per-module gzip sum) | about 21 KB | 64,197 B over 20 modules; the JSON-schema code about 16 KB and the memoiser 3.6 KB of it |
| One-schema bundle (gzip) | 14,632 B | 29,111 B, the same with either import form |
| Lockfile names with more than one version | 189 | 147 (43 names changed; 1,215 names before and after) |
| `pnpm audit --prod --audit-level high` | exit 0 with one high ignored (zod) | exit 0, nothing ignored (6 moderate, 2 low) |
| jitless cost to the API | | about 0.7 microseconds per object parse (measured by Task 5's re-review) |
| GET routes with an EXPLAIN entry | not checked in CI | 58 of 58 (40 sourced, 18 exempt) |

The layout-shift figures and the browser job's time with the phone project come from CI: see "CI evidence".

## Lines touched

- **03 "CLS under 0.1":** open. The method is recorded under the line (`e2e/mobile-cls.spec.ts`); the four figures come
  from a green CI run.
- **03 "Initial JS under 200KB gzipped; each lazy route chunk under 100KB where possible":** unticked and recorded as an
  intentional deviation (D-196): 205.65 KB is over the line's 200 KB. Task 5 had left it ticked.
- **03 "Dependencies checked for duplicates in the lockfile":** ticked (Task 6), with the quarterly check.
- **06 "Screenshot every screen in Arabic and English at 360px and 1440px":** stays open. `visual.spec.ts` compares
  seven key screens at the Pixel 7's 412 px and the desktop default, not every screen at 360 and 1440 px.
- **10 "`pnpm audit` and Dependabot/Renovate; zero high/critical at release":** ticked (Task 5); its 2026-12-18 "PARTIAL"
  verdict is marked as superseded.
- **10 "SBOM generated for releases":** ticked (Task 9).
- **18 "Mobile viewport runs for storekeeper flows":** open until a green CI run.
- **18 "Screenshots of key screens in AR/EN, mobile/desktop compared on each PR":** open until a run compares all 28
  against committed baselines.
- **19 "knip output":** ticked (Task 7).
- **19 "Fresh clone to running app following README only":** ticked (Task 10); its first green run is recorded.
- **20 "Release notes generated from conventional commits":** ticked (Task 8); the 2026-12-18 "OWNER" verdict is marked
  as superseded.
- **24 Quarterly:** a new line, "Lockfile duplicates checked", which the calendar's mapping row already named.

`docs/raseed-checklists/00-AUDIT-2026-12-18.md` is unchanged, as in M23, M23-b and M24: it is a dated snapshot.

## The rulings

D-196 holds the plan's eight rulings verbatim, the ledger's twelve `Ruling:` lines verbatim, and the accepted zod 4
differences. In short:

Plan rulings: 1 Lighthouse stays manual, layout shift measured in Playwright (D-190's Lighthouse line not closed);
2 the phone project runs its own specs; 3 baselines come from CI; 4 SBOMs as pull-request artifacts; 5 the `docNo`
indexes dropped, not replaced; 6 `pnpm dedupe` once and quarterly, not a gate; 7 an unstable screenshot after two CI
attempts leaves the set; 8 stop if zod 4 takes initial JS over 200 KB.

Ledger rulings: 1 O1 (the Lighthouse job) not asked up front; 2 the first task order; 3 the `docNo` "no Seq Scan" cases
replaced by an absence case; 4 no budget raise, find the cause (superseded); 5 the accepted zod 4 differences; 6 the
four restorations approved in principle; 7 the budget 210 KB, amending D-098; 8 release notes ahead of knip; 9
`knip.jsonc` with `ignoreExportsUsedInFile`; 10 the whole web unit suite may run locally (withdrawn by 11); 11 the
withdrawal; 12 the API e2e job's timeout 30 minutes.

### A slip, corrected: the whole web unit suite

After CI run 50518517325 failed, the controller told Task 5's implementer that it could run the whole web unit suite
locally (ledger ruling 10), reasoning that it needs no database and a blind fix would spend a budgeted CI run. That
stretched the owner's rule that a test CI runs is never run locally; only focused unit files are allowed. The
controller withdrew the ruling before any whole-suite run (ledger ruling 11) and told the implementer to run focused
files only. The implementer's report confirms the correction arrived before it ran anything: no whole web, shared or
API suite was run. It ran five web files (202 tests), seven shared files (208) and `env.test.ts` (98).

## Deferred (not blocking; none is wrong data today)

The SDD ledger is deleted at merge, so every parked finding is here.

**Fixed in this milestone's records (Task 13):**
- `check-bundle-size.mjs` said "Do not raise the limits: split instead." above the raised limit: reworded (a raise needs
  a decision entry, D-196).
- Checklist 10's ticked audit line still read "PARTIAL ... one ignored high (zod, gap 26) remains": marked superseded.
- Checklist 03's "Initial JS under 200KB" was ticked at 205.93 KB: unticked as a recorded deviation, with the final
  205.65 KB.
- Checklist 20's 2026-12-18 note under the ticked release-notes line read as a contradiction: marked superseded.
- `docs/operations-calendar.md` mapped `dedupe-check` to a checklist 24 line that did not exist: the line is added.
- `docs/runbooks/release-qa.md` said the SBOM "covers earlier merged PRs only if the branch was up to date with master":
  corrected (a `pull_request` run builds the pull request merged into the base as it stood at that run).
- How to record a knip exception was only in `knip.jsonc` comments: `docs/AGENT-HANDOVER.md` §4 has the line now.
- `docs/AGENT-HANDOVER.md` §5 said "each job has a 20-minute timeout": corrected (30 for `browser` and `e2e`).

**Covered by CI since they were parked:** Task 2's drift check (not run locally; the `upgrade` job ran it, green in runs
50511241348 and 50518517325); Task 6's move of vite's own rollup 4.70.2 to 4.71.0 (the production build was green in run
50518517325); the plan review's O3, that the drop rests on Task 2's with-indexes case passing in CI (it passed in run
50511241348); Task 5's rewritten e2e schema walkers (first run in 50518517325, API e2e green).

**Parked minors:**
- Task 1: `company_activity_weeks.activeProjects` says 1 while company A now has 2 projects (nothing asserts it); the
  fixture header comment's indentation.
- Task 3: the `staleMovements` parameter type is written through `Parameters<>`; the `Drift` doc comment is narrower
  than its behaviour; no unit case for a stored voided row with no replayed entry.
- Task 4: `explain-routes.ts` is kept in step with the perf spec's `sources()` by hand; only the opt-in perf spec
  catches a drift between them.
- Task 5: `offsetDateTime` lives in `movement.ts` and is imported by `platform.ts` and `sync.ts` (cosmetic); two Vite
  `@__PURE__` warnings come from inside zod 4.6.7, not from our code; `zodConfig.test.ts`'s second case cannot see the
  probe itself, because the test setup loads shared first (its first case, the import order, is the real pin).
- Task 7: the `unsavedChanges.tsx` ignore reason overstates it (the docs cite the symbol `suppressUnloadWarning`, not
  the path); `includeEntryExports` is off, so shared's `index.ts` and entry-type files are not checked (9 such exports
  today: jest config and global-setup defaults, `readSheet`, `pdfText`, `userTotpSecret`, `ResetMode`); `jiti` is still
  in the lockfile twice (1.21.7 and 2.7.0); about 110 exports used only in their own file keep their `export` keyword.
- Task 8: no pinned case for `docs!:` (Breaking only) and `style:` (Unlabelled); `git log` is not given
  `--end-of-options`; the release-qa bullet sits after the push line it must precede; `docs/OPERATIONS.md` §8 item 4
  should say "after `git fetch origin`"; its report pasted 4 lines of the real run, not 20.
- Task 9: the nested layout of a several-artifact `gh run download` is from the documentation, not seen in a real
  download; the "repository's maximum" wording about retention.
- Task 10: the pnpm version is written into the job, and no test checks it against the README prerequisite and
  `packageManager`; no pnpm cache; `pnpm build` also builds the web (one to two minutes duplicated); `extractSetup`
  ignores a second bash block between the markers; the no-watcher test refuses only `pnpm dev` and `--watch`; the
  readiness `curl` has no `--max-time`; one long header comment line. **Flake watch:** the compose healthcheck could
  report healthy during the Postgres image's init-time server, before `10-init.sql` finishes; if `db:deploy` fails with
  "role does not exist" or "connection refused", look there first.
- Task 11: the dashboard's readiness is the first visible h1; two specs define "no sideways scroll" differently.
- Task 12: the upload step runs `if: always()`, so a green run uploads the 28 committed PNGs again (3 to 6 MB, kept 14
  days); phone images are CSS-scaled at 412 px wide; a company-midnight boundary during a run could change day-based
  alert figures (rare).
- From the lockfile: `typescript` stays at two versions (5.7.2 for a `@nestjs/schematics` peer, and the pinned 5.9.3),
  and `lru-cache` at three majors; these are distinct majors, not duplicates.

## CI evidence

The CI push budget for M25 is 10 runs, with the owner asked before the 10th. Three are used.

- **Run 50511241348 (push 1, Tasks 1 to 4):** every job green. API e2e took 13.5 minutes and the browser job 8.5. This
  is the first run of the rewritten upgrade fixture, the `docNo` plan cases (the with-indexes premise held, so the drop
  stands) and the EXPLAIN-coverage case.
- **Run 50518517325 (push 2, Tasks 5 to 10):** failed on two zod 4 regressions that the pins and the review had missed:
  - **browser:** about 45 of 136 tests failed on the CSP fixture's "script-src blocked eval at
    http://localhost:5173/": zod 4 probes `new Function` when the first object schema is built. The a11y platform-table
    and `csp-fixture.spec.ts` failures in the same run were side effects (the first failure skipped its serial group,
    so later tests met an empty database). Fixed by jitless (D-196 item 5), pinned by `apps/web/src/zodConfig.test.ts`.
  - **check:** `apps/web/src/routes/ItemForm.test.tsx`, 3 of its 55 tests (3 of 2,488 in 158 files): the empty item
    form counted 4 problems, not 3, because zod 4 runs an object refine after a failed check before a transform. Fixed
    by `{ abort: true }` (D-196 item 5), pinned in `zod4-contract.test.ts` and `env.test.ts`.
  - Green in the same run: `changes`, the production build, API e2e (19 of its then 20 minutes, which led to ledger
    ruling 12), `upgrade`, `images` (the first run of the SBOM steps) and `fresh-clone` (its first run, about 70
    seconds).
- **Push 3 (Tasks 11 and 12, the zod fixes and the timeouts):** in progress when this was written. It is expected to
  fail only on the 28 screenshot tests, because it is the run that writes the baseline images and uploads them as
  `visual-snapshots`.

## Owed to you

### 1. Decisions

D-196 holds every ruling, each reversible. These need your word:

1. **The initial-JS budget is 210 KB gzip, not 200** (ledger ruling 7, amending D-098). zod 4 adds 14.07 KB to the
   entry chunk: its JSON-schema code and a memoiser are wired into every schema and cannot be tree-shaken. Measured
   now: 205.65 KB. The 100 KB lazy-chunk limit did not move. *Yes* keeps it. *No* means reverting the zod 4 commits
   (`build(deps): zod 4 (clears GHSA-mrhx-c7xc-m3w5)` and its three fixes), which puts zod 3 back with advisory
   `GHSA-mrhx-c7xc-m3w5` open and ignored again.
2. **No Lighthouse job** (plan ruling 1). D-190 part 4 lists "a Lighthouse job" for M25. Lighthouse stays manual
   (D-175): on shared runners LCP reads 3.6 to 3.8 s against a 3 s target, so a gate would be red from the first day.
   Layout shift is measured in Playwright instead. **That line of D-190 is not closed:** it waits for your word. If you
   want the job, it is one CI job plus `scripts/perf/lighthouse.mjs`, reporting and not gating.
3. **SBOM artifacts are public while the repository is** (plan ruling 4). Any signed-in GitHub user can download the
   three SBOMs. They list the images' packages and versions; the source and the Dockerfiles they describe are public
   too.
4. **`express` is used but not listed.** `apps/api/src/common/logging/pino-options.test.ts` imports `express`, which
   resolves through `@nestjs/platform-express` but is not in `apps/api/package.json`. knip is told to ignore it
   (`knip.jsonc`). The fix is to list `express` as a devDependency pinned at 4.22.3, matching the override; it was left
   for your word because it adds a dependency.
5. **The zod 4 differences we accepted** (ledger rulings 5 and 6, and the reviews). A client that reads these codes
   shows generic text; no current screen does:
   1. an enum given a non-string reports `invalid_value`, not `invalid_type`;
   2. an integer above 2^53 is refused, and with a `.max()` the `too_big` issue appears twice;
   3. an array over its maximum reports only its length issue, not its bad elements' issues or the parent's
      refinements (transfer lines, sync batches, custom-field options, serial numbers, hidden issue fields);
   4. a plain `.datetime()` needs seconds (response schemas and payment-provider payloads only; every recorded one has
      them);
   5. a custom-field key over 100 characters with a wrong-typed value reports only `invalid_union` (zod 3 also said
      `too_big` on the key);
   6. `.url()` trims its value and strips tab, carriage return and line feed (`PUBLIC_WEB_URL`, the pay-invoice
      redirect `url`);
   7. renamed codes: `invalid_string` is `invalid_format`; `invalid_enum_value` and `invalid_literal` are
      `invalid_value`; `invalid_union_discriminator` is `invalid_union`; stored import details carry the new names;
   8. every default message text changed (our own messages did not);
   9. a field with several checks and `{ abort: true }` would report only the first failure (no current field can).

### 2. Your actions

- Merge and release, when you choose; then `docs/runbooks/release-qa.md` "M25 checks": the index drop applied and the
  search still answering, the budget figure on the released build, the generated release notes, the SBOM download, a
  validation error in both languages, a phone that was offline across the deploy, and no eval report under the CSP.
- After the release: rewrite the upgrade fixture against the new release schema (release-qa §A, "Gates", item 1).

## Release notes (M25)

Generated by Task 8's own command, `node scripts/ops/release-notes.mjs release-2026-12-19 HEAD`, at the branch head
before this file (`docs` and `test` commits are left out by design):

```markdown
## release-2026-12-19 to HEAD

### Features
- ops: release notes from commits

### Fixes
- shared: the two-step code schemas skip the refine after a failed length check, as on zod 3
- shared: a failed check before a transform skips the object's refines, as on zod 3
- web: zod never attempts eval under the CSP
- valuation: recompute lists and repairs a stale stored movement cost

### Performance
- search: pin the docNo search plan under RLS and drop its unused indexes

### Other changes
- thirty minutes for the browser and API e2e jobs
- deps: pnpm dedupe
- lint: knip in the root lint
- remove what knip found unused
- a fresh-clone job that runs the README's setup block
- images: an SPDX SBOM for each production image
- deps: zod 4 (clears GHSA-mrhx-c7xc-m3w5)
```

### What users see

- Nothing new on screen. The first load downloads about 14 KB more; the service worker caches it.

### Operator steps

- One migration drops two indexes; apply it as usual, either order with the API is safe.
- Before the push, `pnpm release:notes <previous tag>`; download the three SBOMs (release-qa item 16).
