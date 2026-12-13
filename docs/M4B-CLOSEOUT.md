# M4b close-out — the import centre and its guide

Written at the end of the M4b session so the next one can start from this file rather than from
the ledger. Branch `m4b-import-centre`, off `master` at `3676056` (the M4a merge); its commits run
from the plan (`67b2c1c`) through the pilot smoke and browser flow (`348942b`) and the swapped-date
warning (`b7e6e7b`, Ruling T8-b, and its fixture fix `9fe417b`), the final review's fix wave
(`a7072f7` to `705f1cd`, Rulings F-8 and F-9, then `66102fd`, Ruling F-8b) and this close-out
(`git log --oneline 3676056..m4b-import-centre` lists them). M4b is the second half of M4: the
import centre, with its templates, validation preview, issue report, transactional commit and the
in-app bilingual guide (HANDOVER sections 10 and 14).

The binding spec is still `HANDOVER.md`. Where this file disagrees with it, HANDOVER wins.

## State of the suites

Run on `705f1cd`, the last commit of the final review's fix wave (its last code commit is
`14519b1`; `705f1cd` is DECISIONS only, and this close-out is docs only). Each step was run
separately, in this order, each green before the next: `pnpm lint`, `pnpm typecheck`, `pnpm build`,
`pnpm --filter @raseed/shared test`, `pnpm --filter @raseed/api test`,
`pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1`, `pnpm --filter @raseed/api test:e2e`,
`pnpm test:e2e:guard`, `pnpm test:e2e:browser`. The chain form,
`pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm --filter @raseed/api test:e2e && pnpm test:e2e:guard && pnpm test:e2e:browser`,
runs the same suites.

| suite | count | command |
|---|---|---|
| lint, typecheck, build | clean (`logical-css: ok`) | `pnpm lint`, `pnpm typecheck`, `pnpm build` |
| shared | 229 across 18 files | `pnpm --filter @raseed/shared test` |
| api unit | 388 across 37 suites | `pnpm --filter @raseed/api test` |
| web | 645 across 48 files | `pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1` |
| api e2e | 800 across 43 suites (3 in `imports-pilot.e2e-spec.ts`, 2 for Ruling T8-b, 1 each for Rulings F-8 and F-9) | `pnpm --filter @raseed/api test:e2e` |
| database guard | 5 | `pnpm test:e2e:guard` |
| browser | 10 (the 9 from M0–M4a, plus 1 in `e2e/m4b-flow.spec.ts`) | `pnpm test:e2e:browser` |

2,077 tests (229 + 388 + 645 + 800 + 5 + 10), from 1,726 at the end of M4a. The whole chain ran on
`705f1cd`. Ruling F-8b's commit `66102fd` then changed only the API's duplicate hash and its tests:
on it, api lint and typecheck, api unit (388, from 385) and the full api e2e (800, the five imports
suites 69) were re-run green. Web and browser are unaffected by it (no web, shared or e2e/ file
changed), so their counts stand from `705f1cd`. The pilot's printed counts are unchanged by the fix
wave (Ruling T8-c's clock now advances from its pin). The API e2e and the browser suite print real PDFs: both
need the API's Chromium (`pnpm --filter @raseed/api exec playwright-core install chromium` locally;
CI runs the same command with `--with-deps`).

Not in any suite: `pnpm guide:screenshots` (`playwright.guide.config.ts`), which re-captures the
guide's twelve screenshots into `apps/web/public/guide/{en,ar}/`. It needs Playwright's full
Chromium channel, not the headless shell the suites use, and it is not run in CI. Re-run it by hand
after a change to the import screens.

**Never run `pnpm dev` or any API watcher.** It locks the Prisma engine DLL
(`query_engine-windows.dll.node`) and every later `prisma generate` fails with `EPERM`.
`pnpm test:e2e:browser` starting its own servers is fine: it builds and previews.

**Environment note (Windows).** Windows Smart App Control must stay off: it blocks Prisma's engine
binaries, and the first symptom is `prisma --version` failing with `E_CANNOT_RESOLVE_VERSION`
(`docs/M4A-CLOSEOUT.md` tells the story). Docker Postgres must be running (`docker compose up -d`).

## What M4b delivered

- **Import jobs (D-039).** `ImportJob` holds the parsed rows (JSON-safe cells only), their hash,
  the issues, the summary and who uploaded and confirmed. It is never deleted or rewritten: it is
  the saved import report. Every `/imports` route is STORES_MANAGER's; every other role gets 403.
  The upload parses outside any transaction (A5) and validates in one of 60 s; the commit locks the
  job, re-validates under the ledger locks and writes everything or nothing in one of 120 s, with
  one `IMPORT_COMMITTED` audit row.
- **Templates and strict parsing (D-040).** One definition per kind in `@raseed/shared` drives the
  template writer, the parser and the guide's column reference. Bilingual headers, an example row
  that is never imported, the company's custom fields as extra columns. Dates are day-first only,
  and an ambiguous shape is flagged, never guessed; numbers take Western or Eastern digits and
  proper thousands groups only; a formula is refused.
- **Five pipelines (D-041).** ITEMS (new categories created at commit), OPENING_BALANCES (one per
  ledger), MOVEMENTS (six types, by code or en/ar label; no transfers), ASSETS and PLAN_LINES. Each
  row is parsed by the existing create schema, so a field's rule lives in one place.
- **Negative history (D-042).** A row where a ledger goes below zero is a `NEGATIVE_BALANCE`
  warning, acknowledged at confirm against the exact set the user was shown (`negativeKey`); a
  commit-time backstop rolls back anything the preview missed.
- **Order and the write path (D-043).** An imported row's `occurredAt` is its company day's start
  plus its position in the file in milliseconds, so the file's order within a day is the ledger's
  order. Rows are written with `createMany` and equal, column for column, what the row-by-row path
  writes (A4). `ALREADY_IMPORTED` stops the same rows being committed twice for MOVEMENTS,
  OPENING_BALANCES and ASSETS. Measured: a 2,100-row MOVEMENTS file previews in under 1 s and
  commits in about 5 s locally (budgets 15 s and 60 s).
- **Issue report.** `GET /imports/:id/issues.xlsx`: the uploaded rows as typed, with an issues
  column in the reader's language and a `file issues` sheet for every finding with no stored row
  (file-level ones, and the edited example row's, each with its row); each issue's detail is worded
  as the preview words it (item and day of a negative, the type's label, category candidates, the
  earlier import's file and day). Fixed and re-uploaded, it parses as the original did.
- **Web.** The import centre at `/imports` (kind and project, template download, upload, preview
  with errors first, the issue report, the negative acknowledgement, confirm and summary, the
  history of jobs), and the six-step bilingual guide at `/imports/guide` with captured screenshots
  in both languages, the column reference and the import order.
- **Date cells that may be swapped (Ruling T8-b, D-040 amended).** In MOVEMENTS and
  OPENING_BALANCES, an Excel Date cell in a date column whose day is 12 or less and differs from its
  month is read as stored and reported as the WARNING `DATE_MAY_BE_SWAPPED` with both readings
  (`detail { asStored, ifSwapped }`), in the preview, the issue report and the guide's date rule.
  MOVEMENT custom fields of type DATE get the same warning on RECEIPT and ISSUE rows (Ruling F-9).
  Text dates (day first by rule) and serial numbers are not flagged. It came out of the pilot data
  below.
- **Pilot smoke** (`apps/api/test/imports-pilot.e2e-spec.ts`, with the test-only converter
  `apps/api/test/helpers/pilot-to-template.ts`, from which M7's `migrate-pilot.ts` will grow): the
  client's real workbooks through upload, issue report, fix pass and commit. The counts are below.
- **Browser e2e** (`e2e/m4b-flow.spec.ts`), in Arabic against the built bundle: the stores manager
  opens Import, picks Items and downloads the template (`import-items.xlsx`, `PK`); fills it with two
  items, one with a minimum quantity typed `1.200,5`, and sees that row's issue in Arabic (row 4,
  "الحد الأدنى", "ليس رقمًا صالحًا"); downloads the issue report (`import-issues-items-<day>.xlsx`,
  `PK`); uploads the corrected file, confirms and sees the summary (2 items, 1 category); finds the
  item in the catalog; and opens the guide, which has six steps. The Items template has no date
  column, so the brief's "bad date row" became a bad number row: the same path on the kind the
  catalog check needs.

§17's checklist now carries **19 ticks**: M4b ticked "Excel import from previous systems + in-app
guide", with its residue stated in HANDOVER itself (transfers and the free-text mapping are M7's;
imports are create-only; one project per file for the project kinds; the 5 MB and 5,000-row caps).
Still open: works online and offline (M5), calculations protected (closes with M5), no copyable file
(M7), and the trial, grace and read-only rules (M6).

## Pilot data

Measured by `apps/api/test/imports-pilot.e2e-spec.ts`, which prints them as `PILOT COUNTS`. Its
clock is pinned to 2026-12-04T09:00Z (Ruling T8-c: only `Date` is faked, in the test process the
app runs in; it starts at the pin and advances with real time, `advanceTimers: true`), so the counts below do not move when real time passes a day in the logs.
Without the pin, from 8 December 2026 the 41 future-dated SYMPHONY rows would import (a check with
the pin at 2026-12-09 gives 1 `DATE_IN_FUTURE` and 98 negatives). The spec measures every expected count from the source workbooks itself and asserts
the import reports exactly that; nothing below is hard-coded in it. The converter copies raw cells
(a Date cell stays a Date cell, text stays text): nothing is cleaned or guessed. A fix pass touches
only what the job's issues name.

**How the logs are read.** The item-code header cell is blank in both logs, so column A is read by
position (A6). Qty In becomes a RECEIPT with the Unit Price, Qty Out an ISSUE; a row with both
becomes the two rows; a row with neither becomes one row with a blank type, so the import reports
it. Date, item code, Doc No, the tags and the Supervisor are copied onto every row made from a
source row, so a value the type does not store is reported as `NOT_FOR_TYPE`, not dropped by the
converter.

### Items: `_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx`, `Master_Items_Directory`

- 647 rows with an item code (`rowCount` 647). 13 more rows carry other cells but no code; they are
  not items and the converter leaves them out.
- First upload, INVALID:

  | issue | column | rows |
  |---|---|---|
  | ERROR `REQUIRED` (no name) | name (English) | 194, every row with an empty Description |
  | ERROR `REQUIRED` | unit | 194, the same rows |
  | ERROR `INVALID_NUMBER` (`-`) | pieces per box | 640 |
  | ERROR `INVALID_NUMBER` (`-`) | square metres per box | 640 |
  | ERROR `INVALID_NUMBER` (`-`) | minimum quantity (Critical Quantity) | 620 |
  | WARNING `NEW_CATEGORY` | category | 5 |

- The fix pass, one handler per issue the report names (any other issue fails the test): an empty
  name becomes the code (as the brief asks); a `-` in an optional number column becomes blank; an
  empty unit becomes the placeholder `TBC`. The unit placeholder is this test's choice, not a reading
  of the data: the client must give those 194 units (client question 4 below).
- Second upload VALIDATED; committed: **647 items, 5 categories**.

### OSTREA: `_Project_Site_O.xlsx`, `Transactions_Log`, into a project named OSTREA

- 1,053 source rows with a code (656 more rows hold only formulas and no code). Converted: 192
  receipts, 863 issues, 3 rows with both quantities, 1 with neither: **1,056 template rows**.
- First upload:

  | issue | column | rows |
  |---|---|---|
  | ERROR `INVALID_VALUE` (quantity 0) | quantity | 12 |
  | ERROR `REQUIRED` | type, quantity | 1 each (the row with neither quantity) |
  | ERROR `AMBIGUOUS_DATE` (`12\826`) | date | 1 |
  | ERROR `INVALID_DATE` | date | 0 |
  | ERROR `UNKNOWN_ITEM` | item code | 0: every code is in the directory |
  | WARNING `NOT_FOR_TYPE` | document number on an ISSUE | 863 |
  | WARNING `NOT_FOR_TYPE` | block / floor / element on a RECEIPT | 4 / 2 / 4 |

- The fix pass drops the 14 rows with an error (12 receipts, 1 issue, 1 blank). Second upload
  VALIDATED with **no negative balance** (A6: OSTREA has none). Committed: **1,042 movements, 122
  pending a price** (every kept receipt with a blank Unit Price).

### SYMPHONY: `_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx`, `Consolidated_Transactions_Log`, Project Name SYMPHONY

- 958 source rows. Converted: 149 receipts, 804 issues, 7 with both, 12 with neither: **965 template
  rows**.
- First upload:

  | issue | column | rows |
  |---|---|---|
  | ERROR `DATE_IN_FUTURE` | date | 42: 41 Date-typed cells holding 8 December 2026 and one text `19/9/27` (19 September 2027) |
  | ERROR `INVALID_VALUE` (a Date cell in a text column, Ruling T3-c) | floor | 48 |
  | ERROR `REQUIRED` | date | 11 |
  | ERROR `REQUIRED` | type, quantity | 12 each (the rows with neither quantity) |
  | ERROR `AMBIGUOUS_DATE` (`18/8/8/26`, `21/8//26`) | date | 2 |
  | ERROR `INVALID_DATE` (`RETURN`) | date | 1 |
  | ERROR `UNKNOWN_ITEM` | item code | 0 |
  | WARNING `NOT_FOR_TYPE` | document number on an ISSUE | 801 |
  | WARNING `NOT_FOR_TYPE` | block / floor / apartment / element on a RECEIPT | 40 / 12 / 13 / 4 |
  | WARNING `NEGATIVE_BALANCE` | quantity | 93 |
  | WARNING `DATE_MAY_BE_SWAPPED` (Ruling T8-b) | date | 249 (OSTREA: 0, its dates are all text) |

- The fix pass drops the 105 rows with an error (83 issues, 10 receipts, 12 blank). Second upload
  VALIDATED with **93 `NEGATIVE_BALANCE` warnings on 32 ledgers**, all on file rows (none on a
  stored row). Confirming without the acknowledgement is refused (422
  `IMPORT_NEGATIVE_NOT_ACCEPTED`); with `acceptNegative` and the job's `negativeKey` it commits:
  **860 movements, 79 pending a price**.
- **Why 93 and not D-042's 20.** D-042's evidence was 7 of 314 ledgers below zero across 20 rows,
  the sheet's own running balance over the whole consolidated log. The import replays by date. The
  gap comes mostly from SYMPHONY's **Date-typed date cells**, 381 of its 958 source rows. Text dates
  in the log are written day first with the month second, and the month is 8 or 9 on 566 of 567
  rows. The Date cells, all but two of them, fall on the 8th, 9th or 10th of a month: 2026-10-08 (45),
  2026-11-08 (30), 2026-12-08 (39), 2026-01-09 (31), 2026-02-09 (28), 2026-04-09 (19), and so on,
  one of them in 2024. That is the pattern of `d/8/26` and `d/9/26` read month first by the Excel
  that saved the file. A Date cell is a day Excel already decided, and the import reads it as stored
  (D-040), so most of these rows import on a day that is probably not the one typed, and the ledger
  is replayed in that order. Since Ruling T8-b they no longer pass silently: each of the 249 rows
  carries a `DATE_MAY_BE_SWAPPED` warning naming both readings. Measured as a diagnostic only,
  never as a fix:
  - swapping day and month on the 249 template rows whose Date cell has a day of 12 or less (and
    differs from its month) drops the negatives to **26 on 9 ledgers**, and the rows with an error
    from 105 to 74 (the future dates go);
  - only 5 of the 32 negative ledgers hold one of the 10 dropped receipts.

  The import does what D-040 rules. Which day each cell means is the client's to confirm (client
  question 3). Either way the history imports as D-042 rules: flagged, after one acknowledgement.

### Totals the client question rests on

- **Doc No on ISSUE rows** (Ruling T4a-d, client question 1): 863 in OSTREA and 801 in SYMPHONY, as
  imported; 1,664 of 1,667 issue rows across the whole consolidated log (Ruling T4a-b's count). The
  values are not stored. They stay recoverable: every job keeps its rows.
- **Tags on RECEIPT rows**: 10 cells in OSTREA, 69 in SYMPHONY, not stored. No imported receipt
  carries a supervisor; PAVO, not imported here, has 30 receipts with one (Task 4a's count).
- **Time-dependent count.** 41 SYMPHONY template rows (39 source cells; two source rows hold both
  quantities) are Date cells holding 8 December 2026. On the pinned day they are refused only because
  that day is still ahead (each also carries `DATE_MAY_BE_SWAPPED`, naming 12 August). From 8 December
  2026 on a real import would take them as December movements, like their siblings in October and
  November already are (above), warned but not blocked. The 42nd row, text `19/9/27`, stays refused
  until 2027.

## Decisions added this milestone

`docs/DECISIONS.md` now runs D-001 to D-043. All five M4b entries are present, each as built:

- **D-039** import jobs, transport and transactions: the job model and its grants, the routes, the
  upload checks in order, the two-phase reader, `@ManualTenantTransaction` and
  `@TenantTransactionTimeout`, and the commit outcome. Its rule, quoted: "New errors are written with
  status INVALID and returned with 200 [...] An unexpected error throws and rolls back the whole
  transaction, job included: it stays VALIDATED and can be retried."
- **D-040** the template format and strict cell parsing. Quoted: "Day first only, result a real
  calendar day from 2000 to 2099, no `Date` constructor fallback." and "More than `dp` decimals is
  refused, never rounded."
- **D-041** what each template does: one rule per field (the create schemas), and each kind's rules.
  Quoted: "Every template is create-only; none updates existing records." and "A value in a column
  the row's type does not store [...] is a `NOT_FOR_TYPE` WARNING with `detail.type`: the value is
  ignored, and the preview says so (Ruling T4a-b)."
- **D-042** imported negative history is a warning, acknowledged at commit; amends HANDOVER
  section 10's wording. Quoted: "`acceptNegative` therefore only ever covers positions the user was
  shown" and "A history that goes below zero imports as it is, flagged, after one explicit
  acknowledgement; the user sees every row where it happens before confirming."
- **D-043** committing a ledger import, and the order within a day. Quoted: "`occurredAt` = the
  start of the row's company day [...] plus N milliseconds, N the row's 1-based position among the
  file's data rows", the A4 parity table, and `ALREADY_IMPORTED` with its advisory lock.

## Owed to you, not to the code

1. **Client questions.**
   1. **Should an ISSUE carry a document number** (1,664 of 1,667 issue rows in the consolidated log
      carry one), **and should a RECEIPT carry block, floor, apartment, element and supervisor**?
      Today both are reported as `NOT_FOR_TYPE` and not stored (Ruling T4a-d): HANDOVER section 7.2
      gives the document number to receipts only, and A4 requires the import to write what the
      entry screen writes. Storing them is a spec and schema change; the values stay in every job's
      stored rows, so they can be recovered after it.
   2. **Confirm D-042**: negative history is imported as a warning the stores manager acknowledges
      at confirm, not refused. SYMPHONY brings 93 such positions on 32 ledgers as its file stands,
      most of them from the Date cells of question 3. A diagnostic with those cells' day and month
      swapped leaves 26 on 9 ledgers.
   3. **The Date-typed date cells.** 381 of SYMPHONY's 958 rows in the consolidated log hold a
      Date cell rather than text. Most of them fall on the 8th, 9th or 10th of a month from January
      to December (2026-10-08, 2026-01-09, and one 2024-11-08), where the text dates around them
      read as August and September. The import reads a Date cell as stored and text day first
      (D-040), never guessing; since Ruling T8-b the preview flags the 249 rows whose day could be
      their month, with both readings. The client must say which day each was meant to be, or re-type
      them as text, before the migration. Otherwise they import on the stored day, which reorders
      the ledger (question 2), and the 39 cells on 8 December 2026 start importing on that day. One
      text cell reads `19/9/27`.
   4. **The 194 items with no description and no unit.** The smoke gave them their code as a name
      and `TBC` as a unit to get past the report; the real migration needs the client's names and
      units (HANDOVER section 14 already lists the blank descriptions).
2. **A native Arabic speaker's review of every new M4b string** (welcome, not blocking: D-029
   accepted the Arabic copy as is):
   - `apps/web/src/locales/ar/imports.json` and `guide.json`, both new and whole (including
     Ruling T8-b's `issues.DATE_MAY_BE_SWAPPED`, `details.swapped` and the amended `steps.3.rules.dates`);
   - `errors.json`: `FILE_TOO_LARGE`, `IMPORT_FILE_INVALID`, `IMPORT_TEMPLATE_MISMATCH`,
     `IMPORT_TOO_LARGE`, `IMPORT_NO_ROWS`, `IMPORT_HAS_ERRORS`, `IMPORT_NEGATIVE_NOT_ACCEPTED`,
     `IMPORT_ALREADY_COMMITTED`;
   - `common.json`: `nav.imports` and the dashboard's `importGuide` link; `settings.json`:
     `audit.actions.IMPORT_COMMITTED`;
   - the API side: `apps/api/src/imports/import-labels.ts` (issue words, severity words, report
     headings), the template's `how to fill` sheet, and in `@raseed/shared` every column's `labelAr`
     and `helpAr` in `IMPORT_TEMPLATES` and `MOVEMENT_IMPORT_TYPE_LABELS` (`تسوية واردة`,
     `تسوية صادرة` are new words, Ruling T4a-a). Worth a specific look: فئة for category app-wide
     (Ruling T6-a), and صالح against صحيح.
3. **D-039 to D-043 as definitions to confirm with the client** (each stays as built under the same
   owner delegation as D-029 unless the client reverses it): every import is the stores manager's;
   create-only templates; day-first dates and no guessing; one opening balance per ledger through the
   import; imported rows sit in the first seconds of their day, before that day's other movements;
   the same rows cannot be imported twice for the same project.
4. **The controller's rulings, for you to check.** They were made during execution and are recorded
   here in full, each with what it costs if it is wrong:
   - **Ruling P1:** Task 1 implements A1/A6 signatures directly (parseImportDate takes ImportCell; matchHeader(text, template, customDefs)) — amendments are binding — cost if wrong: none.
   - **Ruling P2:** upload route follows A5 (@ManualTenantTransaction + runInTenant after parse with shared TenantSessionCheck), not Step 5's decorator wording; commit keeps @TenantTransactionTimeout(120_000) — amendments supersede — cost if wrong: one decorator.
   - **Ruling P3:** ALREADY_IMPORTED compares rowsSha256 (A6); fileSha256 kept for the record — cost if wrong: none.
   - **Ruling T1-a:** Eastern Arabic digits are accepted in date text and booleans (normalised to Western before matching), like numbers — the date shape is unchanged so nothing is guessed; HANDOVER §12 wants Western digits for display, not refusal of input — cost if wrong: one normalisation line.
   - **Ruling T2-a:** a file with zero data rows is refused 422 IMPORT_NO_ROWS (new error code, en/ar) at upload — an untouched template committed as an empty "import" is a mistake, not a record — cost if wrong: one code.
   - **Ruling T2-b:** blank-header data column as UNKNOWN_COLUMN warning accepted (report, don't drop) — §14.
   - **Ruling T2-c:** GET /imports returns errorCount/warningCount instead of issues — D-039 names issues only for GET /:id — cost if wrong: one field.
   - **Ruling T3-a:** ALREADY_IMPORTED (rowsSha256) also covers ASSETS (names not unique, so re-commit would double assets) — carried to Task 4b — cost if wrong: an extra blocked re-import.
   - **Ruling T3-b:** a unique-index race between re-validate and write rolls back as a 500 with the job left VALIDATED; retry reports ALREADY_EXISTS — accepted (needs a concurrent hand-entry within the commit window) — recorded in close-out known gaps.
   - **Ruling T3-c:** Date cell in a text column → INVALID_VALUE (report, don't guess) — §14.
   - **Ruling T3-d:** ambiguous case-insensitive category match (two categories differing only by case) → ERROR INVALID_VALUE on category with detail naming both — report, never guess.
   - **Ruling T3-e:** D-041 moved to newest-first position; D-039/D-040 order fixed too (newest first: 41, 40, 39? → file is newest-first, so 41 above 40 above 39).
   - **Ruling T4a-d (controller):** pilot Doc No on ISSUE rows (~1,664) and tags/supervisor on RECEIPT rows stay NOT_FOR_TYPE warnings (value not stored) — HANDOVER §7.2 gives docNo to RECEIPT only and A4 requires parity with the row-by-row path; storing it would need a spec change — CLIENT QUESTION for close-out: should issues carry a doc no? — cost if wrong: re-import of those values after a schema change (rows kept in ImportJob.rows, so recoverable).
   - **Ruling T4a-e (controller)** (as built, D-042 keys the set by row, column, `detail.movementId` and `detail.balance`; the ruling's wording was): at commit, if the re-validated NEGATIVE_BALANCE set (keyed by row + movementId/item+day) differs from the job's stored warnings, save the refreshed issues on the job (status stays VALIDATED), write nothing else, return 200 with the job (not COMMITTED) — same shape as the INVALID path, so the web shows "the data changed since upload" with the new rows; acceptNegative covers only warnings the user was shown. The 422 IMPORT_NEGATIVE_NOT_ACCEPTED stays for "same set, not acknowledged" — cost if wrong: one extra confirm round.
   - **Ruling T4b-a:** ASSETS identical-data re-import stays blocked (ALREADY_IMPORTED); a genuine identical second purchase goes through POST /assets or a changed row — accepted, close-out note.
   - **Ruling T4b-b:** accepted — a corrected file differs; identical re-import after voiding all is rare (D-043's void-then-reimport sentence).
   - **Ruling T6-a:** Arabic for category is فئة app-wide (catalog/assets locales); the API report's تصنيف in import-labels.ts must change to فئة — folded into the Task 6 fix round.
   - **Ruling T6-b:** backstop-only negatives (not shown in preview) ask for a fresh upload — accepted.
   - **Ruling T6-c:** close the cross-session stale acknowledgement — the job DTO carries `negativeKey` (hash of negativeSetKey over its stored NEGATIVE_BALANCE issues); commit body may carry `negativeKey`; with acceptNegative true the server requires it and it must equal the fresh set's key, else 200 VALIDATED with the refreshed issues (nothing written) — D-042's "user sees every row before confirming" holds across tabs/users — cost if wrong: one more confirm round.
   - **Ruling T6-d:** skip the key check when the fresh set is empty (an `acceptNegative` on a job without negatives is a no-op); the backstop is kept when there are no negatives (accepted).

   Rulings the Task 4a implementer made and the review accepted (the ledger's own T4a-d above is a
   different ruling from the implementer's T4a-d below):
   - **T4a-a** ADJUSTMENT_IN/OUT labels did not exist anywhere: defined as `Adjustment in` / `تسوية واردة`, `Adjustment out` / `تسوية صادرة`; the other four copy web `movements.json`. Cost: two strings.
   - **T4a-b** A well-formed value in a column the row's type does not store is a `NOT_FOR_TYPE` **WARNING** (ignored, reported), not an ERROR and not silent. Evidence: the pilot consolidated log has a Doc No on 1,664 of its 1,667 issue rows, and an ISSUE stores no docNo (createIssueSchema / entryFor). An ERROR would block the pilot import; silence would break §14. A cell that fails its own parse in such a column keeps its ERROR. Cost: one severity flip.
   - **T4a-c** An inbound file row landing while the ledger is still below zero is warned (its id is a new negative position), although D-016 exempts an inbound HTTP movement from the check. Needed so the preview agrees with the by-id backstop. Recorded in D-042's consequences. Cost: warning noise on repairing receipts in negative stretches (needs acceptNegative anyway).
   - **T4a-d (implementer)** Archived-at-commit is a row-0 `PROJECT_ARCHIVED` finding (new issue code) for every project kind, since the brief's Step 4 asks for 200/INVALID while `assertWritable` throws 409. Upload keeps its 409. Cost: one code.
   - **T4a-e (implementer)** `returnReason` matches the codes case-insensitively (no labels); anything else is passed to the schema to refuse.

   One choice made in this task, for the same list: **Ruling T8-a:** the pilot smoke's fix pass
   gives the 194 items with no unit the placeholder unit `TBC`, beside the brief's name-from-code,
   because the directory leaves unit blank on exactly the rows it leaves the description blank, and
   the brief's "expect VALIDATED" cannot hold otherwise — cost if wrong: none in the product (test
   data only); the real migration needs the client's units (client question 4).

   Two rulings of the Task 8 fix round:
   - **Ruling T8-b (product):** report plausibly swapped Excel dates, never change them. In the MOVEMENTS and OPENING_BALANCES pipelines, a date column cell of type `t:'d'` (Excel Date cell) whose day ≤ 12 and day ≠ month gets a WARNING `DATE_MAY_BE_SWAPPED` on that row/column with detail `{ asStored: 'YYYY-MM-DD', ifSwapped: 'YYYY-MM-DD' }`. Text dates (day-first by rule) and numeric serials are not flagged. (As built: the date columns the row's type stores, see T8-d; also on a cell then refused as `DATE_IN_FUTURE`; not on a cell its column already refused. D-040 amended.)
   - **Ruling T8-d:** limit DATE_MAY_BE_SWAPPED to date columns the row's type stores (an unstored expiry on a non-RECEIPT row already gets NOT_FOR_TYPE; one warning is enough). (As built: `storedColumns(type)` in `movements.pipeline.ts`; the pilot counts do not move, its logs have no expiry column.)
   - **Ruling T8-e:** the browser flow's bad row is a bad number (`1.200,5`), not a bad date, because the Items template has no date column. The flow still proves an issue shown in Arabic, the issue report download, and a fixed re-upload.
   - **Ruling F-5:** the web asset form's over-cap total quantity names the 1,000,000 maximum (en and ar). It was fixed in the final wave rather than deferred, because it was cheap.
   - **Ruling T8-c:** the pilot spec must not change outcome when the real date passes 2026-12-08 (41 future rows). (As built: the spec pins `Date` to 2026-12-04T09:00Z with Jest's fake timers, advancing from there with real time (`advanceTimers: true`, added in the final fix wave; the pilot counts did not change), every other timer real; the browser spec reads no calendar day except the issue report's file name, which it matches by pattern.)
5. **Deployment items, still M7 launch requirements** (unchanged from M4a): the shared rate-limit
   store, `TRUST_PROXY` at the platform's hop count, a per-account failed-login counter, and Chromium
   in the API's Docker image.

   Two rulings of the final whole-branch review:
   - **Ruling F-8:** `ALREADY_IMPORTED` must not be defeated by a custom-field definition change. (As first built, `sheetRowsSha256` hashed header texts and every non-blank column; the re-review found that let the same data in another header shape slip past, hence F-8b.)
   - **Ruling F-8b:** the hash keys built-in columns. (As built: per data row, example and blank rows dropped and row numbers out, an object of its non-null cells keyed by built-in template column, identified with `matchHeader(h, template, [])`; custom, unknown and `Issues / المشاكل` columns left out. Header language, the ` *` marker, column order and absent optional columns do not count, and a file hashes as its own issue report. Consequence: files differing only in custom or unknown cells count as the same import. Jobs committed before it hold a hash of the old meaning: accepted pre-release, D-039.) Cost if wrong: one hash function.
   - **Ruling F-9:** `DATE_MAY_BE_SWAPPED` also on MOVEMENT custom DATE fields on the rows that validate custom fields. (As built: `swappedCustomDateIssues`; ITEMS' custom DATE fields are not flagged, the ruling naming only the movement rows. D-040 amended.)

## Known gaps in the record itself

- **No streaming reader: the A2 zip-expansion memory gap. CLOSED in M14 (D-112).** exceljs inflates and
  builds the whole workbook before the rows are counted; the 5 MB byte cap bounds the upload, not what it
  expands to (A2, D-039). A highly compressed file (a zip bomb, or many formatted empty rows) could still
  expand large in memory before `IMPORT_TOO_LARGE` could refuse it. Since D-112 every entry is inflated and
  counted on its real bytes before exceljs loads the file (50 MiB in all, 100:1 per entry past 1 MiB,
  10,000 entries), and no sheet may be wider than 200 columns: `IMPORT_TOO_LARGE` with a `details.reason`.
- **Files differing only in custom or unknown cells are the same import** (Ruling F-8b): the
  duplicate hash keys only the built-in columns, so a second file whose built-in cells equal a
  committed one's is `ALREADY_IMPORTED` even if its custom values differ.
- **The guide screenshots were not re-captured after the final fix wave**, which added detail lines
  to the preview; step 5's capture may differ on the next `pnpm guide:screenshots`.
- **The preview table is not paged.** A file with thousands of issues renders every one as a table
  row in the preview; the issue report is the way through such a file, but the screen can be slow.
- **`rowsSha256` changed meaning in the final fix wave** (Rulings F-8, F-8b): a job committed before it
  carries a hash of its rows, so a later upload of the same file is not matched. No production data
  exists, so nothing is affected; noted in D-039.
- **A unique-index race between re-validation and write rolls back as a 500** (Ruling T3-b): a
  manual create of the same item code or plan key inside the commit window hits the index, the job
  stays VALIDATED, and the retry reports `ALREADY_EXISTS`.
- **Exotic-Unicode case folding.** Plan-line keys and category matching fold case with JS
  `toLowerCase`, which agrees with Postgres `lower()` for ASCII and Arabic; where exotic Unicode
  disagrees, the duplicate falls into the race above (D-041).
- **The same-millisecond tie under `acceptNegative`** (D-043): a stored row at exactly day start + N
  ms is ordered by the commit's `createdAt`; with `acceptNegative` a clock disagreement between
  servers could order it differently from the preview the user acknowledged. Recorded, not handled.
- **An identical ASSETS file, and a fully voided import, cannot be re-imported with identical data**
  (Rulings T4b-a, T4b-b): the earlier job stays COMMITTED, so `ALREADY_IMPORTED` refuses it; a
  changed row (or `POST /assets`) gets round it.
- **`POST /movements/opening-balance` allows more than one opening balance per ledger.** Pre-existing
  and outside M4b; the import enforces one per ledger (D-041).
- **The guide screenshots need the full Chromium channel and are not in CI** (`pnpm guide:screenshots`).
  A change to the import screens leaves them stale until someone re-runs the capture.
- **The pilot smoke and the browser flow were written against finished code**: they characterise what
  Tasks 1 to 7 built, so their RED is a mutation, not missing code. Removing the fix pass's unit
  handler fails all three pilot tests ("no fix for REQUIRED unit"); uploading the bad file as the
  "fixed" one fails the browser flow (errors "1", expected "0"). The pilot spec's expectations are
  measured from the source, and the browser spec's text comes from the catalogues the app renders.
- **The guide screenshots predate Ruling T8-b.** Their preview shows no `DATE_MAY_BE_SWAPPED`
  warning; the capture script dates its rows relative to the day it runs, so a re-capture may add
  one to step 5 when a Date cell's day is 12 or less. The guide's text already states the rule.
- **The browser flow's bad row is a number, not a date** (the Items template has no date column);
  bad dates in the preview are covered by the guide capture and the API e2e.
- Still open from earlier milestones (unchanged by M4b): see `docs/M4A-CLOSEOUT.md`'s list
  (`instantFor` beyond UTC±11, the `returnable-issues` N+1 ruled to M7, the M3b export gaps, and the
  rest).

## What is deferred, and to where

- **M5**: the offline PWA and sync, and with it the "calculations protected" tick.
- **M7**:
  - **the migration script** `apps/api/scripts/migrate-pilot.ts` (HANDOVER section 14), grown from
    the test-only converter `apps/api/test/helpers/pilot-to-template.ts`: import-ready template
    files plus a data quality report for the client;
  - **the transfer mapping**: the inter-site sheets' free-text item names mapped to codes on a sheet
    the client confirms, before transfers can be imported (they are not importable today);
  - **the element-case mapping** (`slab`/`Slab`, `column`/`columns`), normalised through a confirmed
    mapping rather than guessed;
  - the performance pass, backup and restore, and the Railway deployment with Chromium.
- **M6**: subscriptions and READ_ONLY blocking (every import route is a write and will need its
  guard).

## To resume

```bash
cd "D:/Projects/Inventory System"
git checkout m4b-import-centre   # if it was kept rather than merged
pnpm install
pnpm --filter @raseed/api exec playwright-core install chromium   # the API prints PDFs
pnpm lint && pnpm typecheck && pnpm test     # expect the table above
```

The working notes, with every task brief, report and review round, are git-ignored scratch, so
they are not part of the record: the rulings above are quoted in full here, and D-039 to D-043
carry the decisions.
