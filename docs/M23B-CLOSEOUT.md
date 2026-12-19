# M23-b close-out: global search

M23-b builds the one line M23 left open, checklist 01 "Global search (items, transfers, documents) for manager roles"
(D-192 ruling 3). It adds:
- a search button in the top bar, for MANAGEMENT and STORES_MANAGER only;
- a dialog that finds items (code or either name, through the Arabic fold), transfers and movements (the start of the
  document number), five a group;
- one new read route, `GET /search?q=`, under RLS;
- one expand-only migration: two partial indexes on `lower("docNo")`.

A pick opens the item card, the transfer, or the item card on the movement's project and day.

- **Plan:** `docs/superpowers/plans/2026-12-19-m23b-global-search.md`.
- **Rulings and the run log:**
  - the SDD ledger, `.superpowers/sdd/2026-12-19-m23b-global-search/progress.md`;
  - the task briefs, reports and review packages, beside it.
- **Decision:** D-193 (new).
- **Branch:** `m23b-global-search`, cut from master after M23 merged (PR #50). Draft pull request #51.
- **Process:** subagent-driven, with one fresh implementer and one fresh reviewer per task, and a final review of the
  whole branch. Task 2 and Task 3 each had a fix round (T2: the movement type became a plain string; T3: the two-step
  Escape, a test that could not fail, and the order of closing and navigating). The final review found no critical and
  no important issue and called the branch ready to merge after CI. It found five minors and raised two open questions
  (below). CI run 1 failed one unit test. One fix wave takes that failure, the final review's
  first minor and three small clean-ups (below). It has landed and been re-reviewed: all five findings are addressed
  and there is no new critical or important issue.

**Status:** built on the branch, not merged, not released.

## Release position

- **One additive API change** (`docs/API-CHANGELOG.md` "M23-b"): the new route `GET /search?q=`. `CLIENT_LEVEL` stays
  2. An older web never calls it.
- **One migration, expand-only** (`apps/api/prisma/migrations/20261219100000_m23b_docno_search`). It only adds two
  indexes, so it may run before or after the new API, and the previous release's API runs on it unchanged. It is a plain
  `CREATE INDEX IF NOT EXISTS`, which blocks writes to `movements` and `transfers` while each index builds. See "Owed to
  you".
- **What else changed.** `packages/shared` gains `globalSearchQuerySchema`, the three `GLOBAL_SEARCH_*` constants and
  `globalSearchResponseSchema`. There is no new error code and no new dependency. The role matrix gained a row and the
  tenancy probe an entry for the route.
- **The timed rollback drill** (`docs/runbooks/release-qa.md`) can run on this release. Rolling the API back leaves the
  two indexes in place, and nothing else reads them. Rolling the web back removes the button only.
- **Initial JS size:** not measured here. The dialog is inside `AppShell`, which is outside the first load (D-193
  ruling 1), so the initial budget is not expected to move. CI's `production build` job passed in run 1; this file does
  not quote a size.

## What M23-b delivered, per task

| Task | What changed | Symbols and tests |
|---|---|---|
| 1 (`feat(api): docNo search indexes for global search (M23-b T1)`) | The migration, and `///` comments on `Movement` and `Transfer` in `schema.prisma` | `transfers_companyId_docNo_search_idx`, `movements_companyId_docNo_search_idx`; CI's upgrade job (the drift check) |
| 2 (`feat(api): GET /search for manager roles (M23-b T2)`, `fix(shared): search response types a movement type as a plain string (M23-b T2)`) | The route and its module; the shared schemas; the role matrix row, the tenancy probe entry and the changelog | `SearchController`, `SearchService`, `likePrefix`, `likeContains`; `search.ts` and `globalSearchResponseSchema` in `packages/shared`; `like.test.ts`; `search.e2e-spec.ts` |
| 3 (`feat(web): global search dialog in the top bar (M23-b T3)`, `fix(web): search box is type=text so Escape is two steps; sharper unknown-type and close-order tests (M23-b T3)`) | The dialog, the top-bar button, `api.search`, the copy | `GlobalSearchDialog.tsx`, `AppShell.tsx` (`searchOpen`, `COMPANY_WIDE_ROLES`), `common:search.*` in `locales/en` and `locales/ar`; `GlobalSearchDialog.test.tsx`, `AppShell.test.tsx` |
| 4 (`test(e2e): global search flow and a11y scan (M23-b T4)`) | A browser flow, and axe scans of the dialog | `e2e/m23b-search.spec.ts`; `searchDialog()` and the "global search dialog, empty and with results (M23-b)" test in `e2e/a11y.spec.ts` |
| Final | The final review's fix wave (see "Deferred"). Its re-review: all five findings addressed, no new critical or important issue, two new minors parked (see "Deferred") | `GlobalSearchDialog.tsx` (`answeredTerm`), `index.css` (`.search-results`), `like.ts`, the `listQuery` comment in `tenancy-generated.e2e-spec.ts`, `e2e/m23b-search.spec.ts`; `GlobalSearchDialog.test.tsx` `while a new term is pending the old results cannot be picked` and `nothing-found names the term that was searched` |
| 5 | D-193, the checklist tick, the handover block, the release checks and this file | docs only |

**What the API tests pin** (`apps/api/test/search.e2e-spec.ts`, run by CI): a fragment, an English name and a folded
Arabic name find an item; a code-prefix match sorts first; an inactive item is included and marked; an underscore
matches only itself; a term that folds to nothing finds no items; a transfer is found by a prefix of its document
number in any case, and not by the middle of it; a receipt is found with its item, project and day; the day is the
company's day; a voided receipt, its VOID row and a transfer's own movements are left out; five a group, newest first;
nothing of another company's is found, while the searching company's own decoy is; a short, missing or over-long `q` is
422; ACCOUNTANT and STOREKEEPER get 403 and the two manager roles are admitted.

**What the web tests pin** (`GlobalSearchDialog.test.tsx`): nothing is asked below two characters, and the hint is the
box's description; the trimmed term is sent after the pause; empty groups are left out; the arrows walk every option and
wrap; Enter, a click, a transfer and a movement each open the right address; a slower earlier answer is dropped; a
stale option cannot be picked while a new term is pending; nothing found names the term; the count is announced; an API
error shows and a new term retries; offline sends nothing; a document number sits in `<bdi>`; an inactive item is
marked; the Arabic name shows in Arabic; an unknown movement type does not break the list; Escape closes the list, then
the dialog; the dialog starts empty each time it opens.

## Lines touched

Ticked (`[x]` with a dated M23-b note):
- **01:** "Global search (items, transfers, documents) for manager roles".

`docs/raseed-checklists/00-AUDIT-2026-12-18.md` is unchanged, as M23 ruled: its totals were last updated by D-190, and
adding one more change to a stale figure would mislead. A recount belongs to the next audit.

## E2E specs touched

- **`e2e/m23b-search.spec.ts` (new), one test.** As the stores manager, in English:
  - open the dialog from the top bar; the box has the focus;
  - type the start of a seeded item's code, ArrowDown, Enter: the card opens at `/items/<id>/card` and the dialog is
    gone;
  - find a receipt by the start of its document number, typed in the other case, and land on the card with the
    receipt's project and day in the address;
  - Escape twice: the first closes the list and keeps the dialog, the second closes the dialog and the focus returns to
    the button;
  - as a storekeeper from the same seed, the top bar has no search button.
  - The seed holds no document number, so the receipt is written through the API as the stores manager before the
    browser signs in (one device per user), as the plan allowed.
- **`e2e/a11y.spec.ts`:** the search dialog is scanned by axe empty and with results, in English and Arabic, at the
  desktop size and at 320 px, where the top bar must not scroll sideways.
- **API e2e:** `apps/api/test/search.e2e-spec.ts` (new); the role matrix row `GET /search`; the tenancy probe's
  `listQuery` entry (the term `cement`, which matches both fixture companies' items, so a leak would show).
- **Run by CI, not locally.** See "Gates".

## The controller's rulings

The ten plan rulings, and the eleven `Ruling:` lines of the ledger, in order, verbatim. D-193 holds each with its
alternative and its cost.

Plan rulings:

1. **The dialog is a static import in `AppShell`, not a lazy chunk.**
2. **Movement results leave out voided rows, VOID rows and transfer movements.**
3. **One result per movement, newest first.**
4. **Document numbers match by `lower()` prefix, not through the D-099 fold.**
5. **Item results put a code-prefix match first, then code order; inactive items are included and marked.**
6. **No keyboard shortcut.**
7. **No "see all" link and no paging.**
8. **The button shows offline too, and the dialog then says it needs a connection.**
9. **`transfers` is not added to the upgrade fixture's table list.**
10. **The plan gets no advisor review.**

The ledger's `Ruling:` lines:

1. the shared query schema and constants go in a new packages/shared/src/schemas/search.ts — search is not a report —
   one more barrel line — nothing if wrong.
2. plan rulings 1-10 stand as written in the plan header (static dialog import; voided/VOID/transfer movements left
   out; one row per movement; lower() prefix; code-prefix first; no shortcut; no see-all; button shown offline;
   transfers not in the upgrade fixture; no advisor review).
3. item and movement name fields are `string | null`, as the existing itemSchema — the brief delegated it — T3 must
   render a null name — nothing if wrong.
4. movements[].type and transfers[].status follow responses.ts's own convention (plain strings where the file uses
   them), not the brief's enums — a newer API must not break an older client that parses — none.
5. the prefix-order test uses A-9 "Cement board", not the plan's X-9 — X-9 sorts after CEM-1 by code, so the plan's test
   could not fail — none.
6. subagent commits keep a truthful `Claude Sonnet 5.5` trailer (M23 precedent), not the plan's Fable line — attribution
   only.
7. the search box is type="text" + inputMode="search", not type="search" — Chromium's type=search consumes an Escape to
   clear the text, making three presses; T4 asserts two — loses the native clear "x" — one attribute.
8. push and open a draft PR now (CI run 1 of 4), before Task 5 and alongside the final review — CI is the only test gate
   and the close-out must quote its result — one run of the budget.
9. the one fix wave takes final-review minor 1 (a stale option must not be pickable), the two comment fixes (listQuery
   probe scope; likePrefix doc), and explicit en-CA date options in m23b-search.spec.ts, plus whatever CI run 1 fails — a
   second push is needed for Task 5 anyway — a few lines; the other minors are left as triaged.
10. Fix wave: parked — the count announcement depends on `data`, not on what is shown, so an answer arriving after
    further typing is announced while hidden, and a re-fetch of the same term announces again — Ruling: real, minor,
    deferred to a later touch of the dialog — a screen-reader user hears a count for a list that is not shown yet.
    - *Alternative:* fix it in the fix wave; the re-review found it after that wave, and no second wave was opened.
11. Fix wave: parked — during the pause after typing more, neither the list nor the loading status shows — Ruling:
    real, cosmetic, deferred — a blank box for about a quarter of a second.
    - *Alternative:* keep the loading status up through the pause.

## Deferred (not blocking)

**The final review's fix wave** (a few lines; it has landed and was re-reviewed). It takes what CI run 1 failed with,
the final review's minor 1 and three clean-ups. The re-review found all five findings addressed and no new critical or
important issue:
- The dialog's list no longer uses the `max-h-[50dvh]` utility, which CI run 1's `pwaConfig.test.ts` rejects ("every
  dvh utility in src has a vh fallback"). The list carries the class `.search-results` in `index.css`
  (`max-block-size: 50dvh`), and the `@supports not (height: 1dvh)` block gives it `50vh`.
- An answer is showable and pickable only while the box's text equals the term it was fetched for. The dialog keeps
  `answeredTerm`, set with the answer, and `shown` is the answer only when `answeredTerm === trimmed` (final review's
  minor 1: the previous term's results stayed visible and pickable while a new term was pending, and "Nothing found
  for {term}" could name the new term against the old answer). The nothing-found line now names `answeredTerm`. Pinned
  by two new tests in `GlobalSearchDialog.test.tsx`: `while a new term is pending the old results cannot be picked`
  and `nothing-found names the term that was searched`.
- Two code comments are reworded: the tenancy probe's `listQuery` note (it says the probe reaches only the items query,
  and points to `search.e2e-spec.ts` "finds nothing of another company's" for the other two), and `likePrefix`'s doc in
  `like.ts` (it says it serves the document numbers and the items query's code-prefix ordering). These were T2's two
  deferred minors.
- `e2e/m23b-search.spec.ts` passes explicit date-format options (`numberingSystem`, `calendar`, `year`, `month`, `day`
  with `en-CA`, so the format does not rest on a default), and its first-option assertion keeps its `toContainText`
  with a comment saying the URL assertion is what proves the shorter code came first.

**Two new minors, found by the fix wave's re-review and left to a later touch of the dialog** (no second wave):
- **The count announcement.** In `GlobalSearchDialog.tsx` the announcement (the `useEffect` on `[announce, data, t]`)
  depends on `data`, not on what is shown. An answer that arrives after further typing is announced while its list is
  hidden, and a re-fetch after deleting back to the same term announces again. A screen-reader user can hear a count
  for a list that is not shown yet.
- **A blank moment.** During the pause after typing more, neither the list nor the loading status shows, so the dialog
  is briefly blank (about 0.3 s). The code is `loading && !shown` in the loading line, together with `shown` being null
  while `answeredTerm !== trimmed`.

**The final review's other four minors:**
- **(2) No retry of the same term after an error.** Left: the box must change to ask again. Listed below as not built.
- **(3) The schema does not bound the length of a group.** Left: the route's three queries each carry `LIMIT 5`.
- **(4) No `EXPLAIN` source for `/search` in `apps/api/test/perf/load.e2e-spec.ts`.** A follow-up, not built.
- **(5) `lower()` against `toLowerCase()` for exotic letters.** Recorded in D-193 ruling 4. No test covers it.

**The final review's two open questions,** both for the release checks (`docs/runbooks/release-qa.md` "M23-b checks"):
- the generic plan: whether a prepared statement can use the prefix index (`PREPARE`, `EXECUTE` six times, `EXPLAIN
  EXECUTE` on rehearsal data); *note (M24): under RLS as `raseed_app` neither index is used for the match at all, see
  D-195 "Correction to M23-b";*
- the plain `CREATE INDEX` blocks writes to `movements` while it builds: the owner confirms the table is small, or builds
  the two indexes `CONCURRENTLY` by hand first (the migration's `IF NOT EXISTS` allows it).

**Task reviews' deferred minors,** one line each. The final review's ledger entry records that the other minors "are
left as triaged"; where the ledger gives no separate reason, none is given here:
- **T1:** the two `CREATE INDEX` lines in the migration run slightly over 120 characters: cosmetic, left.
- **T2:** no e2e case covers the items limit, the transfers limit or the transfers order (`search.service.ts`): a
  follow-up, not built. The tenancy probe reaches only the items query, since the fixtures hold no `docNo`, and its
  comment should say so: fixed in the fix wave. `likePrefix`'s doc comment called it "a document-number pattern" though
  items use it too: fixed in the fix wave. The report's `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL` "jest not found" line
  beside a passing run is the plan defect below (the `pnpm --filter … exec` form); the `TS151002` ts-jest warning is
  the existing config warning the report names.
- **T3:** `act()` warnings in the `AppShell.test.tsx` output were called pre-existing; whether the new cases add any was
  not confirmed: left. The dialog repeats `MovementTypeBadge`'s own-keys check, and the raw-type fallback could live in
  that badge: left.
- **T4:** `m23b-search.spec.ts` `toContainText(item.code)` also passes for the `-S` item, and the URL assertion is the
  real proof; the card check asserts the generic heading and the code anywhere on the page, with the address pinning the
  item: both left (the fix wave adds a comment to the first and changes neither assertion). The date format is in the fix wave.
- **Cannot-verify items, answered by CI run 1:** T1's drift check (CI's upgrade job, step 7: clean); T4's axe scan of
  the results-showing dialog and the two-step Escape in Chromium (both passed).

**The plan defect.** The plan's commands `pnpm --filter @raseed/web exec vitest run …` and `pnpm --filter @raseed/api exec
jest …` do not find the runner. The form that works is `cd apps/web && pnpm exec vitest run <files>` (the same with
`cd apps/api` and `jest`). The plan was not amended.

**Not built:**
- a `/search` source in `apps/api/test/perf/load.e2e-spec.ts`;
- e2e cases for the items limit, the transfers limit and the transfers order;
- a retry for the same term after an error;
- ACCOUNTANT access (D-192 ruling 3's alternative).

## Gates

- **CI is the gate** (the owner's rule). This file is written before the final run.
- **CI run 1 (50438026447, on the branch head before the fix wave):** API e2e passed (12m9s); browser e2e (Playwright)
  passed (8m25s); upgrade from release passed, with the drift check clean; production build passed; production images
  passed; gitleaks passed. "lint, typecheck, unit tests" **failed** on one test, `apps/web/src/pwa/pwaConfig.test.ts`
  "every dvh utility in src has a vh fallback" (`GlobalSearchDialog` used `max-h-[50dvh]`), so `gate` failed. The fix
  wave above takes it. The fix wave has landed and was re-reviewed; the final run below covers it.
- **Final CI run (run 50440326881, with the fix wave and the records):** every job passed on the first attempt: lint,
  typecheck and unit tests; API e2e against Postgres; browser e2e (Playwright); production build; production images;
  upgrade from release (migrations); gitleaks; `gate`. That was the second of the four budgeted runs. The commit that
  writes this line is docs only and starts a third.
- **Local, per task:** the focused vitest or jest files, root `pnpm lint` and root `pnpm typecheck`, as each task report
  records. The drift check was not run locally (no local Postgres); CI's upgrade job proved it.
- **Not run locally:** Playwright, the API suites, a production build.

## Owed to you

### 1. Decisions

D-193 holds the ten plan rulings and the eleven ledger rulings, each reversible, with its alternative and cost. The ones most worth a glance:

1. **The dialog is a static import** (ruling 1). *Alternative:* a lazy chunk, which could reload the page over a
   half-entered movement if the chunk fails after a deploy. *Cost:* a few KB in the shell chunk.
2. **Voided rows, VOID rows and transfer movements are left out of the movements group** (ruling 2). *Alternative:*
   include them. *Cost:* a manager looking for a voided receipt by number does not find it here; the item card still
   shows it.
3. **One result per movement** (ruling 3). *Alternative:* one row per document, but a document has no screen to open.
   *Cost:* a twelve-line delivery note can fill the five rows; type more of the number.
4. **Document numbers match by `lower()` prefix, not the fold** (ruling 4, and the final review's minor 5).
   Arabic-Indic digits do not match (`٤٥` does not find `45`), and a few exotic letters may lower-case differently in
   JavaScript and in Postgres. *Alternative:* match through the fold. *Cost:* a new index and a `REINDEX` rule whenever
   the fold changes.
5. **The search box is `type="text"`, not `type="search"`** (ledger ruling 7). *Alternative:* `type="search"`. *Cost
   of the choice:* the browser's own clear "x" is gone. The alternative made Escape three presses in Chromium.
6. **A footer Close button and two copy keys the plan did not list** (`common:search.close`, `common:search.results`).
   *Alternative:* no footer button. *Cost:* two more Arabic words for the native read.
7. **No advisor review of the plan** (ruling 10): the advisor was off for this session. The reviews of the built work
   found no critical or important issue.
8. **The two notes queued for M23-b have no record, and nothing was built for them.** An earlier session queued "the
   audit-log entity-draft edge" and "the pre-filled role=status notes" for M23-b. Neither appears in D-192, in
   `docs/M23-CLOSEOUT.md` or in any workspace. **What were they?** Once you say, they can go into M24 or a fix.
   **Answered (D-194):** they were minors parked by M23's final re-review, recorded only in that plan's ledger, which
   was deleted at merge. D-194 states them and fixes them, with a third from the same review.
9. **Offered, not built:** a retry for the same term after an error; ACCOUNTANT access (D-192 ruling 3: a decorator, a
   scope filter and a role-matrix row).

### 2. Your actions

The release checks are in `docs/runbooks/release-qa.md` "M23-b checks":
- **The `EXPLAIN` of the two document-number queries** on production-sized data (or a rehearsal's), including the
  prepared-statement check: `PREPARE`, `EXECUTE` six times, then `EXPLAIN EXECUTE`. A generic plan cannot use a prefix
  index for a parameterised `LIKE`, so the sixth plan may be a sequential scan. The route still works then; it is
  slower on a large table. *Note (M24): as `raseed_app` under RLS neither index serves the match in any plan; see D-195
  "Correction to M23-b" and the corrected step in `docs/runbooks/release-qa.md`.*
- **Confirm that `movements` is still small at release,** or build the two indexes `CONCURRENTLY` by hand first, under
  the migration's names (its `IF NOT EXISTS` then does nothing). Otherwise the migration blocks writes to `movements`
  while its index builds.
- **A manager's search by item, by transfer number and by receipt number,** in English and Arabic, on a phone; and a
  storekeeper and an accountant see no button.
- **A native Arabic read of the new copy** (D-029): the search button and title, the box label and hint, the group
  names, «غير نشط», the route line, the nothing-found line, the count in its six forms, the offline line, the results
  label and «إغلاق».

## Release notes (M23-b)

### What users see

- Stores managers and management get a search button in the top bar. It opens a box: type at least two characters.
- The box finds items by code or name (Arabic names too, whatever the spelling of the hamza), and transfers and
  receipts and other movements by the start of their document number, in any case. Five of each.
- Pick a result with the arrow keys and Enter, or tap it. An item opens its card, a transfer opens its page, and a
  movement opens the item card on that project and that day.
- Escape closes the list, and Escape again closes the box. Offline, the box says it needs a connection.
- Storekeepers and accountants do not get the button.

### Operator steps

- A migration adds two indexes. Apply it as usual (the API deploy runs it); either order with the API is safe. See "Your
  actions" for the one thing to check first (the size of `movements`).
- No variable, no service, no new dependency.
