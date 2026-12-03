# M4b: Import Centre Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A stores manager can move a company in from any previous system through Excel templates (HANDOVER §10):
- download a template, fill it and upload it;
- the server validates every row;
- a preview lists row-level errors and warnings;
- fix and re-upload;
- confirm, committing all rows or none;
- a saved import report.

The templates cover Items, Opening balances, Historical movements, Assets and Plan lines, with a bilingual in-app guide.

**Architecture:**
- **One pipeline per template.** It runs read → parse → validate against preloaded state, as pure code in memory. The upload runs it to build the preview. The commit runs it again under the ledger locks, then writes only if it is still clean.
- **No catching constraint errors.** A failed statement aborts a Postgres transaction, so the pipeline never relies on catching a violation to collect row errors. Database constraints are the backstop.
- **`ImportJob` holds the parsed rows.** A job stores the parsed raw cell values, so a commit needs no second upload. A commit that finds new problems turns the job back to INVALID with fresh issues and returns normally, so that state is saved.
- **Its own transaction budget.** The upload and the commit run in the tenant transaction with an explicit longer timeout, set by a route decorator the tenant interceptor reads.

**Tech Stack:** existing, plus multer (bundled with `@nestjs/platform-express` 10.4.15) for the multipart upload, and exceljs 4.4.0 (already a dependency) for reading and writing workbooks. Guide screenshots are captured by a Playwright script against the built app.

**Spec:** `HANDOVER.md`: §10 (import centre and guide), §14 (pilot data defects: report, don't silently fix), §7.1, §7.2, §7.6, §7.7 (what each template creates), §4 (roles), §12 (bilingual, Western digits), §13 (audit, server-side validation), §16 row M4 ("Pilot data imports via templates"). Supporting records:
- `docs/DECISIONS.md`: D-016 and D-037 (negative ledgers), D-019 (return cost without a source issue), D-024 (company days), D-025 (project lists), D-026 (plans), D-028 (assets), D-029 (catalog writes are STORES_MANAGER's), D-035 (custom fields).
- `docs/M4A-CLOSEOUT.md`.
- The "Deferred to M4b" section of `docs/superpowers/plans/2026-12-03-m4a-fields-assets-corrections.md`.

**Done when:**
- All five templates download, validate with row-level issues, preview, and commit all-or-nothing in Arabic and English.
- The pilot's own `Master_Items_Directory` and OSTREA `Transactions_Log` go through the templates in an API e2e: preview, issue report, fix, commit.
- §17's "Excel import from previous systems + in-app guide" is ticked.
- Every suite is green.

**Branch:** `m4b-import-centre` from `master` at `3676056`.

---

## Global Constraints

The M1 to M4a Global Constraints apply word for word:
- tenancy and RLS on every new table, with `TENANT_MODELS` and the TRUNCATE list updated;
- grants to `raseed_app` only, REVOKE before GRANT, and the raseed_auth DO-block;
- composite FKs (D-014);
- no client-side formulas, Decimal only;
- stable error codes with en and ar;
- logical CSS;
- zod from `@raseed/shared` on every endpoint;
- tests proven to fail first;
- **never `pnpm dev`**;
- migrations by `migrate diff` plus hand SQL, applied with `db:deploy` / `db:deploy:test`, followed by a `migrate diff` drift check;
- company-zone days (D-024).

In addition:
- **One rule per field.** Each row is turned into the exact input of the existing create schema and parsed with it: `createItemSchema`, the asset and plan-line create schemas, and `movementInputByType`. Custom fields go through `validateCustomFields`, and tags through the project-lists matching rule. The import adds only what those cannot know: cross-row checks (duplicates, balances), references by code or name, and template parsing.
- **Report, never silently fix (§14).** Nothing is guessed:
  - a value that does not parse is an issue;
  - dates are day-first only and ambiguous shapes are flagged;
  - numbers accept Western or Eastern digits and proper thousands groups, nothing else;
  - a formula cell is refused.
- **Caps:** at most 5 MB per file and 5,000 data rows per upload. A larger file is refused before parsing, never truncated.
- **Every import is STORES_MANAGER's.** Every other role gets 403 on every `/imports` route, so import is never a way round D-029's catalog rule.

---

## Decisions this plan makes

The user asked the builder to proceed without design questions. Each becomes a `docs/DECISIONS.md` entry in the task named.

### D-039: import jobs, transport and transactions (Task 2)

**`ImportJob` model:**
- `id`, `companyId`;
- `kind` (`ImportKind`: `ITEMS` | `OPENING_BALANCES` | `MOVEMENTS` | `ASSETS` | `PLAN_LINES`);
- `projectId?`, a composite FK (D-014), set for the three project kinds;
- `status` (`ImportStatus`: `INVALID` | `VALIDATED` | `COMMITTED`);
- `fileName`, `fileSha256`, `rowCount`;
- `rows Json`: the parsed raw cell values per data row, keyed by column key, with the sheet row number;
- `issues Json`: `ImportIssue[]`;
- `summary Json?`: counts written;
- `createdById`, `createdAt`;
- `committedById?`, `committedAt?`.

**Grants:**
- REVOKE then `GRANT SELECT, INSERT`.
- Column UPDATE only on `status`, `issues`, `summary`, `committedById` and `committedAt`.
- No DELETE: a job is the saved import report.

**Upload:**
- `POST /imports`, `multipart/form-data`, with fields `kind` and `projectId?` and a file part `file`.
- multer memory storage with `limits.fileSize = 5 * 1024 * 1024`. Past it the request is refused with 413 `FILE_TOO_LARGE`, a new code, and `AllExceptionsFilter` maps 413.
- A file that is not an xlsx (no `PK` magic, or exceljs cannot load it) is refused with 422 `IMPORT_FILE_INVALID`.
- More than 5,000 data rows is refused with 422 `IMPORT_TOO_LARGE` `{ rows, max }`, checked on the worksheet's row count before rows are parsed.

**Transactions.** A route decorator `@TenantTransactionTimeout(ms)` sets metadata that `TenantTransactionInterceptor` reads and passes to `runInTenant` (new optional `{ timeoutMs }`; the default stays 15 s).
- Upload: 60 s.
- Commit: 120 s.

**Commit outcome:**
- `POST /imports/:id/commit` `{ acceptNegative?: boolean }` locks the job row (`FOR UPDATE`).
  - COMMITTED gives 409 `IMPORT_ALREADY_COMMITTED`.
  - INVALID gives 422 `IMPORT_HAS_ERRORS`.
- It re-runs the pipeline under the locks. If issues now include errors, it writes them, sets INVALID and returns 200 with the job. It never throws, so the new state commits. Nothing else is written.
- An unexpected database error rolls everything back and leaves the job VALIDATED, so it can be retried.
- Success writes the rows, the summary, COMMITTED, and one audit row.

**Audit and reads:**
- One audit row per committed import, `IMPORT_COMMITTED` `{ jobId, kind, projectId, summary }`, not one per created row. The job's stored rows are the per-row record (§13 is met at the import's grain).
- Reads: `GET /imports` (the newest 50 jobs, without rows) and `GET /imports/:id` (job and issues, without rows).

### D-040: template format and parsing (Task 1)

**Template definitions** live in `@raseed/shared` (`IMPORT_TEMPLATES`): per kind, ordered columns `{ key, labelEn, labelAr, required, type, max?, helpEn, helpAr, example }`. They drive the template writer, the parser and the guide's column reference, so the three cannot drift.

**The template workbook:**
- **Sheet 1, `data`.**
  - Row 1 is the bilingual header `"<labelAr> / <labelEn>"`, bold, frozen. Required columns are marked `*`.
  - Row 2 is the example row. Its first cell is exactly `EXAMPLE / مثال` and it is styled grey italic.
  - Company custom fields follow as extra columns (D-041).
- **Sheet 2, `how to fill`.** One line per column: label, required, type, help, in the downloader's language. Then the date and number rules.
- The workbook is right-to-left for Arabic users. The header is always bilingual.

**Reading:**
- The first worksheet is read.
- Header cells are matched to column keys, trimmed and case-insensitive, by any of: the bilingual label (without `*`), the en label, the ar label, or the key itself.
- Unknown columns are ignored and listed as a file-level warning.
- A missing required column gives 422 `IMPORT_TEMPLATE_MISMATCH` `{ missing: string[] }`.
- Fully blank rows are skipped. A row whose first cell is `EXAMPLE / مثال` is skipped.

**Cells:**
- A formula cell in a template column is a row error `FORMULA_NOT_ALLOWED`; its cached result is never trusted.
- Rich text is joined to plain text.
- Text is trimmed.

**Dates: `parseImportDate(cell, { date1904 })` in shared.** It returns `{ ok: true, day } | { ok: false, reason: 'INVALID' | 'AMBIGUOUS' }`.
- A Date cell gives its UTC Y-M-D.
- A number cell is an Excel serial, an integer part from 1 to 2958465, in the workbook's 1900 or 1904 system. The time part is dropped.
- A string `YYYY-MM-DD` is accepted.
- A string `D<sep>M<sep>Y` is accepted:
  - D and M have 1 to 2 digits, Y has 2 or 4;
  - the separator is one of `/ \ . -` and the same both times;
  - two-digit years mean 20YY;
  - day first, always.
- The result must be a real calendar day from 2000 to 2099.
- **AMBIGUOUS:** any other string containing digits and separators. That covers repeated separators (`21/8//26`), more than three parts (`18/8/8/26`), mixed separators (`21/8.26`), and a digits-only string (`45500` typed as text: is it a serial?).
- **INVALID:** no digits (`RETURN`), an impossible day (`31/2/26`), or out of range.
- There is no `Date` constructor fallback.

**Decimals: `parseImportDecimal(cell, dp)` in shared.**
- A number cell is converted with its shortest round-trip string.
- A string may use Western or Eastern Arabic digits, an optional leading `-`, an optional `.` decimal part, and commas only as correct thousands groups (`1,200.5` yes, `1,20` no).
- More than `dp` decimals is `INVALID_NUMBER`.
- The result is a canonical decimal string.

**Booleans: `parseImportBool`.** `yes / no / true / false / 1 / 0 / نعم / لا`, case-insensitive. Blank means false.

### D-041: what each template does (Tasks 3 and 4)

Every template is create-only; none updates existing records.

| Kind | Project | Columns (required*) | Rules |
|---|---|---|---|
| ITEMS | none | code*, nameEn, nameAr, category*, unit*, minQty, tracksExpiry, dimensions, pcsPerBox, m2PerBox, notes, + ITEM custom fields | See below |
| OPENING_BALANCES | chosen at upload | itemCode*, qty*, unitCost*, date | See below |
| MOVEMENTS | chosen at upload | date*, type*, itemCode*, qty*, unitPrice, supplier, docNo, expiryDate, block, floor, apartment, element, supervisor, returnReason, note, + MOVEMENT custom fields | See below |
| ASSETS | none | name*, category, unitPrice*, totalQty*, serialNumbers, notes | See below |
| PLAN_LINES | chosen at upload | itemCode*, block, element, plannedQty* | See below |

**ITEMS:**
- At least one name is required.
- The code is uppercased and trimmed.
- A code already in the catalog is `ALREADY_EXISTS`; a repeat within the file is `DUPLICATE_IN_FILE`.
- A category is matched case-insensitively to an existing `nameEn` or `nameAr`. An unknown category is created at commit, with the name in `nameAr` if it contains Arabic script, else in `nameEn`. It shows as a `NEW_CATEGORY` warning on its first row.

**OPENING_BALANCES:**
- The item must exist and be active (`UNKNOWN_ITEM`, `ITEM_INACTIVE`).
- A blank date means the upload's company day.
- A ledger that already holds a live OPENING_BALANCE, or a repeat within the file, is `ALREADY_EXISTS` / `DUPLICATE_IN_FILE`.
- Other existing movements do not block it.

**MOVEMENTS:**
- `type` is one of `RECEIPT`, `ISSUE`, `RETURN_FROM_SITE`, `RETURN_TO_SUPPLIER`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`, or their en or ar labels.
- Transfers are not importable. The pilot's free-text transfer blocks need the M7 mapping sheet.
- Each row is built into its type's `movementInputByType` input. A RECEIPT with a blank price is `pricePending`.
- Tags go through the project-list rule (`TAG_NOT_IN_LIST`).
- A `RETURN_FROM_SITE` names no source issue, so it takes the running average (D-019's fallback).
- `note` carries the adjustment reason or the OTHER return note.
- Custom fields are validated on RECEIPT and ISSUE rows only, in create mode.

**ASSETS:**
- A name repeated in the file or already present is a `DUPLICATE_NAME` warning, not an error, because names are not unique.

**PLAN_LINES:**
- Tags are normalised by project lists.
- A duplicate under `plan_lines_unique`'s rule (project, item, lower(coalesce(block)), lower(coalesce(element))), in the file or existing, is `ALREADY_EXISTS` / `DUPLICATE_IN_FILE`.

**Project kinds:**
- The project must be accessible and ACTIVE (`PROJECT_ARCHIVED` refuses the upload).
- STORES_MANAGER has no back-date limit, and the over-plan approval does not apply to it (D-026), so neither check runs.

**Issues:** `ImportIssue = { row: number; column: string | null; code: ImportIssueCode; severity: 'ERROR' | 'WARNING'; value?: string; detail?: Record<string, unknown> }`. The codes are:
- `REQUIRED`, `INVALID_NUMBER`, `INVALID_DATE`, `AMBIGUOUS_DATE`, `DATE_IN_FUTURE`;
- `INVALID_VALUE` (a zod refusal not covered above, with the zod message key in `detail`);
- `TOO_LONG`, `FORMULA_NOT_ALLOWED`;
- `UNKNOWN_ITEM`, `ITEM_INACTIVE`;
- `DUPLICATE_IN_FILE`, `ALREADY_EXISTS`;
- `TAG_NOT_IN_LIST`;
- `CUSTOM_FIELD_INVALID` (with `detail.reason`);
- `NEGATIVE_BALANCE` (WARNING);
- `DUPLICATE_NAME` (WARNING);
- `NEW_CATEGORY` (WARNING).

### D-042: imported negative history is a warning, acknowledged at commit (Task 4; amends HANDOVER §10's wording, applies D-016 and D-037)

**Evidence.** In the pilot's consolidated log, 7 of 314 (project, item) ledgers go below zero, across 20 rows.

**Rule.**
- A MOVEMENTS or OPENING_BALANCES row at which its ledger's running balance goes below zero gives a `NEGATIVE_BALANCE` WARNING. The ledger is the existing live rows plus the file's rows, replayed with the engine's pure `replay` in movement order. `detail` carries `{ balance }`.
- The commit requires `acceptNegative: true` when any such warning exists. Without it the request is refused with 422 `IMPORT_NEGATIVE_NOT_ACCEPTED`.
- Committed negative ledgers behave as D-016 and D-037 say:
  - they are flagged on the item card;
  - later outbound movements are refused only for positions they add;
  - corrections are judged at their own position.

**Spec change.** HANDOVER §10's preview list keeps "negative balance", now as a warning. §10 is edited to say so.

### D-043: committing, and same-day order (Task 4)

**`occurredAt`.** An imported row's `occurredAt` is the start of its company day (`zonedDayBounds(day, tz).start`) plus N milliseconds, where N is the row's 1-based position among the file's data rows (at most 5,000 ms).
- Why: `compareMovements` breaks an `occurredAt` tie by `createdAt`, then by a random uuid. Rows written in one transaction can share `createdAt`, so without an offset the file order within a day would be lost.
- Existing movements on the same day keep their real times. Imported rows sit at the day's first seconds, before them. This is stated in the guide.

**Write path:**
1. Lock the job, then every touched ledger (`lockLedgers`, sorted).
2. Re-run the pipeline.
3. Write with `createMany` in chunks of 500, reusing `MovementsService.entryFor`'s per-type mapping through a new `MovementsService.insertImportedMovements(rows)`, which documents that its caller holds the locks and validated the rows.
4. `valuation.recompute` once per touched ledger.
5. Write the audit row and the job.

Items, categories, assets and plan lines use `createMany` the same way.

**Budget (measured in Task 4's perf test, not assumed):** a 2,100-row MOVEMENTS file over 300 items, as in the pilot, previews in under 15 s and commits in under 60 s locally. 647 ITEMS commit in under 20 s.

---

## Amendments after plan review (binding; they supersede any earlier text above that they contradict)

- **A1. Normalised, JSON-safe cells.** The reader converts every cell into
  `ImportCell = { t: 's'; v: string } | { t: 'n'; v: number } | { t: 'd'; v: 'YYYY-MM-DD' } | { t: 'f' } | null`.
  - A Date-typed cell becomes `t:'d'` with its UTC calendar day.
  - A formula becomes `{ t: 'f' }`.
  - Rich text is joined into `t:'s'`.

  `ParsedRow.cells` and `ImportJob.rows` hold only this shape, and pipelines consume only it. That way the upload, the commit and a re-uploaded issue report parse identical input. `parseImportDate` accepts `ImportCell` (`t:'d'` is already a day).

  `ImportJob` gains two columns:
  - `date1904 Boolean`;
  - `rowsSha256`, the sha256 of the canonical JSON of `rows`.

  A blank OPENING_BALANCES date defaults to the job's `createdAt` company day, never the commit's.
- **A2. Caps and memory.** The 5,000 cap counts NON-BLANK data rows; formatted empty rows do not count. The pilot sheets report 1,112 rows for 647 codes and 2,000 rows for 1,709 lines. Test it with a 200-row sheet formatted past row 5,000.

  exceljs `xlsx.load` builds the whole workbook before the count, so the 5 MB byte cap is what bounds memory. "Refused before parsing" in D-039 means "before rows are validated". The lack of a streaming reader is a recorded known gap.
- **A3. Negative positions are judged on the whole ledger.**
  - For each touched ledger, replay the existing live rows alone (before) and with the file's rows (after). Every ADDED negative position, D-016's definition, is a `NEGATIVE_BALANCE` WARNING with `detail { balance, itemCode, day }`.
  - A position on a file row is reported on that row. A position on an EXISTING row is reported on row 0 with `detail.movementId`; that happens when a back-dated import pushes a later existing row below zero. Positions already negative before the import are not warned again.
  - `acceptNegative` is required when any added position exists.
  - Backstop: after `recompute`, the commit re-derives the added positions from the recomputed ledgers, as `assertNoNewNegatives` does. If any exist while `acceptNegative` is false, it throws and everything rolls back.
- **A4. The `createMany` path equals the row-by-row path.** `insertImportedMovements` writes rows equal, column for column, to what `MovementsService.create` writes: `direction`, `pricePending`, `editWindowFrom`, `createdById`, `customFields` and the per-type columns. D-043 carries a table of the service-level checks:

  | Check | Treatment |
  |---|---|
  | Scope and project writable | Mirrored at upload, re-checked at commit |
  | Inactive item on an inbound row | Mirrored as `ITEM_INACTIVE` |
  | Back-date limit | Waived: STORES_MANAGER |
  | Available compare | Replaced by A3's warning |
  | `assertReturnable` | Not applicable: no source issue |
  | Over-plan approval | Waived: STORES_MANAGER, D-026 |
  | Tag normalisation | Mirrored |
  | Custom fields | Mirrored |

  A test pins the equality (Task 4a).
- **A5. The upload body and the parse run outside any transaction.** `FileInterceptor` is a route interceptor, so it runs inside the global tenant interceptor's transaction, where a slow client would hold a pooled connection.
  - The upload route is marked `@ManualTenantTransaction()`. The global interceptor opens no transaction for it, while JWT auth and the `@Roles` guards still run.
  - The handler buffers and parses with no database access.
  - It then calls `prisma.runInTenant(ctx, fn, { timeoutMs: 60_000 })`. Its `fn` first runs the interceptor's own session re-check (active, sessionVersion, activeDeviceId, role, homeProjectId). That check is factored into `TenantSessionCheck.verify(db, auth)` and shared by both. Then `fn` validates and inserts the job.
  - The commit keeps `@TenantTransactionTimeout(120_000)`.
  - Task 2 tests this with a slow-body upload: the job is created, and no transaction is open while the body streams. Assert that `runInTenant` is called once, after the parse.
- **A6. Smaller rules:**
  - **Custom field header:** `"<labelAr> / <labelEn> [<key>]"`, matched by the bracketed key or either label. Two header cells mapping to one key, built-in or custom, give 422 `IMPORT_TEMPLATE_MISMATCH` `{ duplicate: string[] }`. `matchHeader` takes the custom definitions as an argument.
  - **Example row:** a skipped example row whose other cells differ from the template's example values gives a WARNING `EXAMPLE_ROW_EDITED` (a new issue code).
  - **Number cells:** rounded to 15 significant digits before the decimals check, so float noise is not `INVALID_NUMBER`.
  - **Duplicate imports:** `ALREADY_IMPORTED` (ERROR, row 0) compares `rowsSha256` with COMMITTED jobs of the same kind and project.
  - **`propagate`:** imports write no transfers, but recomputing an item with existing transfer lines runs `propagate`, so Task 4b's perf case includes them.
  - **Pilot smoke:** it also imports SYMPHONY from the consolidated log, where D-042's negative ledgers live. The item-code header cell is blank in both pilot logs, so the converter reads column A by position.

## Review Focus

1. **A file with the right look but the wrong sheet first** (a user who moved "how to fill" in front of the data). The header match fails with `IMPORT_TEMPLATE_MISMATCH` naming the missing columns, not a crash or an empty import. *Task 2 test.*
2. **Two uploads, then both committed** (a user double-submits, or uploads twice and confirms both). For ITEMS, the second commit re-validates under the lock and turns INVALID with `ALREADY_EXISTS`, writing nothing. For MOVEMENTS it would double the history: the second job's re-validation cannot know about it. Rule: a MOVEMENTS or OPENING_BALANCES job whose `fileSha256` matches an already COMMITTED job of the same project gets an error `ALREADY_IMPORTED` on row 0 at upload and at commit (add the code). *Task 4 test.*
3. **Eastern Arabic digits and thousands separators in qty and price cells typed as text.** `١٢٠٠` and `1,200` parse; `1.200,5` is `INVALID_NUMBER`, never 1.2. *Task 1 test.*
4. **Excel's 1904 date system and Date-typed cells.** A Mac workbook's serials land on the right day, and a Date cell typed in Nairobi is not shifted a day by UTC. *Task 1 and Task 2 tests (a workbook built with `date1904` set).*
5. **A commit after the catalog changed** (an item deactivated, a project list entry removed between preview and confirm). The commit returns the job INVALID with the new errors, writes nothing, and the preview shows them. *Task 4 test.*

---

### Task 0: Branch

- [ ] `git checkout -b m4b-import-centre` from `master` (`3676056`).
- [ ] Run `pnpm install`, then `pnpm lint && pnpm typecheck && pnpm --filter @raseed/shared test`. Expected: green.

### Task 1: Shared template definitions and cell parsers

**Files:**
- Create: `packages/shared/src/imports/{templates.ts,parse-date.ts,parse-decimal.ts,parse-bool.ts,issues.ts,index.ts}` (+ `*.test.ts` beside each), exported from the package index
- Modify:
  - `packages/shared/src/enums.ts` (`ImportKind`, `ImportStatus`, `ImportIssueCode` including `ALREADY_IMPORTED`, `MovementImportType`);
  - `packages/shared/src/errors.ts` (`FILE_TOO_LARGE`, `IMPORT_FILE_INVALID`, `IMPORT_TEMPLATE_MISMATCH`, `IMPORT_TOO_LARGE`, `IMPORT_HAS_ERRORS`, `IMPORT_NEGATIVE_NOT_ACCEPTED`, `IMPORT_ALREADY_COMMITTED`);
  - `apps/web/src/locales/{en,ar}/errors.json`.
- Docs: D-040

**Interfaces:**
- Produces:
  - `IMPORT_TEMPLATES: Record<ImportKindValue, ImportTemplate>`, where `ImportTemplate = { kind; needsProject: boolean; columns: ImportColumn[] }` and `ImportColumn = { key; labelEn; labelAr; required; type: 'text'|'decimal'|'int'|'date'|'bool'|'enum'; dp?; max?; enumValues?; helpEn; helpAr; example: string }`;
  - `EXAMPLE_MARKER = 'EXAMPLE / مثال'`;
  - `bilingualHeader(col): string`;
  - `matchHeader(text, template): string | null`;
  - `parseImportDate(cell: unknown, opts: { date1904: boolean }): DateParse`;
  - `parseImportDecimal(cell: unknown, dp: number): { ok: true; value: string } | { ok: false }`;
  - `parseImportBool(cell: unknown): boolean | null`;
  - `type ImportIssue`, `importIssueSchema`, `importJobDtoSchema`.

- [ ] **Step 1: Date tests**, a table in `parse-date.test.ts`:
  - accepted: `'21/8/26'` → `2026-08-21`; `'21/8/2026'` → `2026-08-21`; `'21\\8\\26'` → `2026-08-21`; `'21.8.26'` → `2026-08-21`; `'2026-08-21'` → `2026-08-21`;
  - Excel serials `46255` → `2026-08-21` (1900 system) and `44793` with `date1904:true` → `2026-08-21`;
  - a JS Date `new Date(Date.UTC(2026,7,21))` → `2026-08-21`;
  - AMBIGUOUS: `'21/8//26'`, `'18/8/8/26'`, `'21/8.26'`, `'45500'`;
  - INVALID: `'RETURN'`, `'31/2/26'`, `'21/13/26'`, `''`, `'1/1/1999'`.
- [ ] **Step 2: Decimal and bool tests:**
  - `'١٢٠٠'` → `'1200'`; `'1,200.5'` → `'1200.5'`; `1200.5` (number) → `'1200.5'`; `'-3'` → `'-3'`;
  - `'1,20'`, `'1.200,5'` and `'12a'` → not ok; `'1.2345'` with dp 3 → not ok;
  - bool: `'نعم'` → true; `'No'` → false; `''` → false; `'maybe'` → null.
- [ ] **Step 3: Template tests:**
  - every kind's columns have unique keys and both labels;
  - `matchHeader('رمز الصنف / Item code *', ITEMS)` → `'code'`, and also `'item code'` and `'code'` → `'code'`;
  - every `example` parses under its own column type.
- [ ] **Step 4:** Run `pnpm --filter @raseed/shared test imports`. Expected: FAIL.
- [ ] **Step 5:** Implement exactly D-040, with the column lists of D-041.
- [ ] **Step 6:** Run. Expected: PASS. Run `pnpm --filter @raseed/web test locales` (the new error codes have en and ar). Expected: PASS.
- [ ] **Step 7:** Write D-040. Commit: `feat(shared): import template definitions and strict cell parsers (D-040)`.

### Task 2: ImportJob, upload, workbook reader and template download

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (`ImportKind`, `ImportStatus`, `ImportJob`)
- Create: migration `…_m4b_import_jobs` (RLS, grants per D-039, DO-block)
- Modify: `tenant-models.ts`, `test/helpers/app.ts`
- Create:
  - `apps/api/src/imports/{imports.module.ts,imports.controller.ts,imports.service.ts}`;
  - `apps/api/src/imports/workbook/read-workbook.ts` (+ test): returns `{ date1904, rows: ParsedRow[], unknownColumns }` or throws the file-level codes;
  - `apps/api/src/imports/workbook/write-template.ts` (+ test);
  - `apps/api/src/imports/pipeline/types.ts` (`ImportPipeline` interface, below);
  - `apps/api/src/tenancy/transaction-timeout.decorator.ts`.
- Modify:
  - `prisma.service.ts` (`runInTenant(partial, fn, opts?: { timeoutMs?: number })`);
  - `tenant-transaction.interceptor.ts` (read the decorator through `Reflector`);
  - `all-exceptions.filter.ts` (413 maps to `FILE_TOO_LARGE`);
  - the audit action catalogues (`IMPORT_COMMITTED`, en and ar, in both label files).
- Test: `apps/api/test/imports-upload.e2e-spec.ts`
- Docs: D-039

**Interfaces:**
- Produces:
  - `ParsedRow = { row: number; cells: Record<string, CellValue> }`, where `CellValue = string | number | Date | { formula: true } | null`;
  - `interface ImportPipeline { kind; validate(rows: ParsedRow[], ctx: PipelineContext): Promise<{ issues: ImportIssue[]; plan: unknown }>; commit(plan: unknown, ctx: PipelineContext): Promise<Record<string, number>> }`, with `PipelineContext = { projectId: string | null; date1904: boolean; acceptNegative: boolean; jobId: string }`;
  - `ImportsService.upload(file, kind, projectId)`;
  - `ImportsService.commit(id, acceptNegative)`;
  - `ImportsService.list()`, `ImportsService.get(id)`;
  - a pipeline registry keyed by kind. Tasks 3 and 4 register pipelines; until then an unregistered kind returns 422 `VALIDATION_FAILED`.

- [ ] **Step 1: Unit tests on `read-workbook`**, with workbooks built in memory with exceljs:
  - the bilingual, en-only and key-only headers all map;
  - the example row and fully blank rows are skipped;
  - a formula cell gives `{ formula: true }`;
  - a missing required column throws `IMPORT_TEMPLATE_MISMATCH` with `missing`;
  - Review Focus 1: the "how to fill" sheet first gives `IMPORT_TEMPLATE_MISMATCH`;
  - 5,001 data rows throws `IMPORT_TOO_LARGE`;
  - a 1904 workbook reports `date1904: true`.
- [ ] **Step 2: Unit tests on `write-template`:**
  - row 1 is `bilingualHeader` per column, plus the company's active custom fields (ITEMS: ITEM; MOVEMENTS: MOVEMENT);
  - row 2's first cell is `EXAMPLE_MARKER`;
  - a second sheet "how to fill" exists;
  - for `locale:'ar'` the view is right-to-left;
  - reading the written template back gives zero data rows.
- [ ] **Step 3: E2E:**
  - `GET /imports/templates/ITEMS.xlsx` as STORES_MANAGER gives 200, a `PK` body and filename `import-items.xlsx`; as MANAGEMENT gives 403;
  - `POST /imports` with a 6 MB file gives 413 `FILE_TOO_LARGE`; a `.txt` gives 422 `IMPORT_FILE_INVALID`;
  - a valid ITEMS workbook gives 201 `{ id, status, rowCount, issues }`. Use a stub pipeline registered in the test module, since real pipelines are Task 3;
  - `GET /imports` lists it without `rows`;
  - company B cannot GET A's job (404);
  - `raseed_app` cannot DELETE `import_jobs`;
  - an interceptor test: a route with `@TenantTransactionTimeout(60_000)` survives a 16 s handler delay. Use a tiny test-only controller, or assert that `runInTenant` receives `timeoutMs`.
- [ ] **Step 4:** Run. Expected: FAIL.
- [ ] **Step 5:** Implement. The upload controller uses `FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } })`, `@Roles(STORES_MANAGER)` and `@TenantTransactionTimeout(60_000)`. Commit uses `120_000`. Apply the migration, then run the drift check.
- [ ] **Step 6:** Run the unit tests, the e2e and the full api e2e. Expected: PASS.
- [ ] **Step 7:** Write D-039. Commit: `feat(api): import jobs, multipart upload, template download and workbook reader (D-039)`.

### Task 3: ITEMS, ASSETS and PLAN_LINES pipelines

**Files:**
- Create:
  - `apps/api/src/imports/pipeline/{row-schema.ts,items.pipeline.ts,assets.pipeline.ts,plan-lines.pipeline.ts}` (+ unit tests for the pure parts);
  - `row-schema.ts` holds the shared helpers: cell → typed value per `ImportColumn` (Task 1 parsers), zod issue → `ImportIssue` (column from the issue path; `INVALID_VALUE` with the zod message in `detail`), `FORMULA_NOT_ALLOWED`, `REQUIRED` and `TOO_LONG`.
- Modify: `apps/api/src/imports/imports.module.ts` (register), plus the `items`, `assets`, `plans` and `project-lists` modules (export what the pipelines read: a batch item-by-code read, a category list, a project-list read, existing plan-line keys).
- Test: `apps/api/test/imports-catalog.e2e-spec.ts`
- Docs: D-041 (the ITEMS, ASSETS and PLAN_LINES rows)

**Interfaces:**
- Consumes: Task 1's parsers and templates; Task 2's `ImportPipeline` and `ParsedRow`; `validateCustomFields` (D-035); `ProjectListsService.normaliseIssueTags` or its pure matching core. If it reads the database per call, extract a pure `matchTag(list, value)` and preload the lists once.
- Produces: three registered pipelines. Their `commit` uses `createMany` (categories first for ITEMS) and returns counts `{ items, categories }`, `{ assets }` or `{ planLines }`.

- [ ] **Step 1: E2E for ITEMS** (upload, then commit):
  - three rows: valid, a code already in the catalog (`ALREADY_EXISTS`, column `code`), and a repeat of row 1's code in lowercase (`DUPLICATE_IN_FILE`);
  - a new category `"مواد"` gives a `NEW_CATEGORY` warning once, and after commit the category exists with `nameAr` set;
  - a missing name gives `REQUIRED`; `pcsPerBox` `'2.5'` gives `INVALID_VALUE` or `INVALID_NUMBER` on `pcsPerBox`;
  - a required ITEM custom field missing gives `CUSTOM_FIELD_INVALID` `detail.reason: 'REQUIRED'`;
  - with errors: commit gives 422 `IMPORT_HAS_ERRORS`;
  - with a fixed file: status VALIDATED; commit gives 200 COMMITTED, `summary {items: 2, categories: 1}`, one `IMPORT_COMMITTED` audit row, and the items readable through `GET /catalog/items`;
  - Review Focus 2: a second upload of the same file, committed, gives INVALID with `ALREADY_EXISTS` and writes nothing new;
  - a second commit of the first job gives 409 `IMPORT_ALREADY_COMMITTED`.
- [ ] **Step 2: E2E for ASSETS:** a duplicate name gives a `DUPLICATE_NAME` warning only; commit creates the assets with `GET /assets` figures.
- [ ] **Step 3: E2E for PLAN_LINES:**
  - with a project ELEMENT list `[Slab]`, `'slab'` stores `Slab` and `'Beam'` gives `TAG_NOT_IN_LIST`;
  - an existing plan line `(item, 'A', null)` and a file row `(item, 'a', '')` gives `ALREADY_EXISTS`;
  - an archived project refuses the upload with `PROJECT_ARCHIVED`.
- [ ] **Step 4:** Run. Expected: FAIL.
- [ ] **Step 5:** Implement. Every row goes through the existing create schema, as the Global Constraints say.
- [ ] **Step 6:** Run the spec and the full api e2e. Expected: PASS.
- [ ] **Step 7:** Write D-041's three rows. Commit: `feat(api): items, assets and plan lines import pipelines (D-041)`.

### Task 4a: MOVEMENTS pipeline, negative warning and the commit path

**Files:**
- Create: `apps/api/src/imports/pipeline/{movements.pipeline.ts,ledger-preview.ts}` (+ unit tests). `ledger-preview.ts` is pure: given each touched ledger's existing rows (the `readLedger` shape) and the file's new rows with their `occurredAt`, it replays before and after with `replay` and returns the ADDED negative positions (A3), each mapped to its file row or, for an existing row, to row 0 with `movementId`.
- Modify:
  - `apps/api/src/movements/movements.service.ts`: `insertImportedMovements(rows: ImportedMovement[]): Promise<number>`, using `entryFor` and `createMany` in chunks of 500. It takes no locks; the caller holds them and has validated the rows. Document it per D-043.
  - `valuation.service.ts`: a read of several ledgers' rows in one query for a set of keys, if none exists.
  - `ImportsService.commit`: the `acceptNegative` gate and the post-`recompute` backstop (A3).
- Test: `apps/api/test/imports-ledger.e2e-spec.ts`, `apps/api/src/imports/pipeline/ledger-preview.test.ts`
- Docs: D-041 (the MOVEMENTS row), D-042, D-043 (with the parity table, A4); `HANDOVER.md` §10 (negative balance becomes a warning, pointing to D-042)

**Interfaces:**
- Consumes: Tasks 1 to 3; `replay`, `toEngine` and `compareMovements`; `movementInputByType`; `zonedDayBounds`; `lockLedgers`, `recompute`.
- Produces: the MOVEMENTS pipeline, with counts `{ movements, pricePending }`, and `ledger-preview.ts` and `insertImportedMovements` for Task 4b.

- [ ] **Step 1: E2E for MOVEMENTS:**
  - rows on `21/8/26` in file order (receipt 10 with blank price, then issue 4, then issue 3) commit in that ledger order. The item card shows the running balances 10, 6, 3 and the receipt as price pending;
  - each row's `occurredAt` = day start + 1, 2, 3 ms;
  - mixed cells: a Date-typed date cell, a serial number and a text `d/m/yy` give the same day;
  - `'21/8//26'` gives `AMBIGUOUS_DATE`, `'RETURN'` gives `INVALID_DATE`, and a future date gives `DATE_IN_FUTURE`;
  - type `'صرف'` (the ar label of ISSUE) is accepted;
  - a RETURN_TO_SUPPLIER without a reason gives an issue on `returnReason`;
  - an issue tag not in a non-empty project list gives `TAG_NOT_IN_LIST`.
- [ ] **Step 2: E2E for the negative warning:**
  - an issue of 5 before any receipt gives `NEGATIVE_BALANCE` WARNING `detail.balance '-5'`, and status VALIDATED;
  - commit without `acceptNegative` gives 422 `IMPORT_NEGATIVE_NOT_ACCEPTED`; with it, COMMITTED;
  - the item card flags the row negative;
  - a later normal issue that does not add a position is accepted (D-016);
  - a back-dated imported issue that pushes a later EXISTING row below zero gives a row-0 warning with `movementId`, and needs `acceptNegative`;
  - a ledger already negative before the import gets no warning for the old positions.
- [ ] **Step 3: Parity (A4):** one imported RECEIPT and one imported ISSUE equal the same movements posted over HTTP, column for column (except id, timestamps and `occurredAt`).
- [ ] **Step 4: Review Focus 5:** deactivate the item between upload and commit. Commit returns 200 with status INVALID, an `ITEM_INACTIVE` issue, and no movement written. Archive the project between upload and commit: the same outcome with `PROJECT_ARCHIVED` on row 0.
- [ ] **Step 5:** Run. Expected: FAIL.
- [ ] **Step 6:** Implement per D-042, D-043 and A3–A4. Run the spec, the unit tests and the full api e2e. Expected: PASS.
- [ ] **Step 7:** Write D-042, D-043 and D-041's MOVEMENTS row. Edit HANDOVER §10's sentence: "negative balance" becomes "negative balance (a warning the user acknowledges at confirm; D-042)". Commit: `feat(api): historical movement import with acknowledged negative history (D-042, D-043)`.

### Task 4b: OPENING_BALANCES pipeline, ALREADY_IMPORTED, performance

**Files:**
- Create: `apps/api/src/imports/pipeline/opening-balances.pipeline.ts` (+ unit test)
- Modify: `ImportsService` (the `ALREADY_IMPORTED` check by `rowsSha256`, at upload and at commit)
- Test: extend `imports-ledger.e2e-spec.ts`; create `apps/api/test/imports-perf.e2e-spec.ts` (skippable with `SKIP_PERF=1`; on by default)
- Docs: D-041 (the OPENING_BALANCES row)

**Interfaces:**
- Consumes: Task 4a's `ledger-preview.ts` and `insertImportedMovements`.
- Produces: the OPENING_BALANCES pipeline, with counts `{ openingBalances }`.

- [ ] **Step 1: E2E for OPENING_BALANCES:**
  - a ledger with a live opening balance gives `ALREADY_EXISTS`;
  - a blank date gives the job's `createdAt` company day (A1);
  - an inactive item gives `ITEM_INACTIVE`;
  - two items with two rows each pass.
- [ ] **Step 2: Review Focus 2:** the same MOVEMENTS data committed twice gives `ALREADY_IMPORTED` (row 0) and status INVALID on the second upload. This holds when the second file is the same data re-saved with different bytes.
- [ ] **Step 3: Performance:**
  - 300 items, 20 existing transfers touching 10 of them, and 2,100 MOVEMENTS rows across 60 days;
  - assert upload under 15,000 ms and commit under 60,000 ms;
  - assert 2,100 movements and one `IMPORT_COMMITTED` audit row;
  - log the measured times.
  - 647 ITEMS commit in under 20,000 ms.
- [ ] **Step 4:** Run. Expected: FAIL.
- [ ] **Step 5:** Implement. Run the spec, the perf spec and the full api e2e. Expected: PASS. If a budget fails, report the measured times (DONE_WITH_CONCERNS) rather than raising the budget.
- [ ] **Step 6:** Write D-041's OPENING_BALANCES row. Commit: `feat(api): opening balance import, duplicate-import guard and performance budget`.

### Task 5: Issue report workbook

**Files:**
- Create: `apps/api/src/imports/workbook/write-issues.ts` (+ test)
- Modify: the imports controller (`GET /imports/:id/issues.xlsx`); `apps/api/src/reports/report-labels.ts` or a new `imports/import-labels.ts` (issue-code words, en and ar, with a parity test against the web's `imports.json` `issues.*`, added in Task 6. Until Task 6 the parity test lives on the API side only.)
- Test: extend `imports-catalog.e2e-spec.ts`

**Interfaces:**
- Produces: `writeIssuesWorkbook(job, template, locale): Promise<Buffer>`. It writes the job's stored rows in the template's columns, in the template's header format, plus a trailing `Issues / المشاكل` column listing each row's issues in words. Rows with no issues are included, so the file is the user's whole upload ready to fix. Uploading it again works, because the reader ignores the unknown Issues column.

- [ ] **Step 1: Tests:**
  - the issues workbook of a job with an `AMBIGUOUS_DATE` on row 3 has that row's Issues cell containing the localised word and the value;
  - re-uploading the workbook unchanged gives the same issue set;
  - filename `import-issues-<kind>-<company-day>.xlsx`.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(api): downloadable import issue report that re-uploads after fixing`.

### Task 6: Web import centre

**Files:**
- Create:
  - `apps/web/src/routes/Imports.tsx` (+ test);
  - `apps/web/src/components/imports/{ImportPreview.tsx,ImportHistory.tsx}` (+ tests);
  - `apps/web/src/locales/{en,ar}/imports.json`, registered in `apps/web/src/i18n/index.ts`.
- Modify:
  - `apps/web/src/api/client.ts`: `apiFetch` omits `content-type` when the body is `FormData`;
  - `apps/web/src/api/queries.ts`: `downloadImportTemplate(kind)`, `uploadImport(form)`, `listImports()`, `getImport(id)`, `commitImport(id, acceptNegative)`, `downloadImportIssues(id)`;
  - `App.tsx`: route `/imports`, `RequireRole [STORES_MANAGER]`;
  - `AppNav.tsx`: `nav.imports`.

**Interfaces:**
- Consumes: Tasks 2 to 5's endpoints and `importJobDtoSchema`.

**Screen:**
1. Pick a kind (the five, with names).
2. Pick a project for the project kinds (active projects only).
3. "Download template".
4. File input and "Upload".
5. Preview:
   - counts (rows, errors, warnings);
   - an issues table (row, column label in the reader's language, issue words, value), errors first;
   - "Download issue report".
   - When there are `NEGATIVE_BALANCE` warnings, a checkbox "I understand these items will show negative history" that `acceptNegative` follows.
   - "Confirm import", disabled while there are errors, or negatives remain unacknowledged.
6. After a commit:
   - the summary counts;
   - or, if the job came back INVALID, the new issues with a line saying the data changed since the upload.
7. History of past imports (kind, project, file name, status, rows, date, who).
- File-level codes (`FILE_TOO_LARGE`, `IMPORT_TEMPLATE_MISMATCH` with the missing column labels, `IMPORT_TOO_LARGE` with the count, `IMPORT_FILE_INVALID`) show as form errors.

- [ ] **Step 1: Vitest:**
  - `apiFetch` with a FormData body sends no content-type;
  - preview: two errors and one warning render errors first, and Confirm is disabled;
  - negatives only: Confirm is disabled until the box is ticked, and the commit body carries `acceptNegative: true`;
  - `IMPORT_TEMPLATE_MISMATCH` lists the missing columns' labels;
  - a commit returning INVALID shows the "data changed" line and the new issues;
  - a non-STORES_MANAGER is redirected.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. All copy in en and ar, logical CSS only. **Step 4:** Run the web suite, `pnpm lint` and `pnpm build`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(web): import centre with preview, issue report and acknowledged negatives`.

### Task 7: In-app bilingual import guide with screenshots

**Files:**
- Create:
  - `apps/web/src/routes/ImportGuide.tsx` (+ test): route `/imports/guide`, STORES_MANAGER and MANAGEMENT, linked from the import centre and from the dashboard's empty state;
  - `apps/web/src/locales/{en,ar}/guide.json`;
  - `e2e/capture-guide-screenshots.ts`, run by a root script `pnpm guide:screenshots`. It builds and previews like the browser suite, seeds a company through the API, and saves `apps/web/public/guide/{en,ar}/step-{1..6}.png` at a fixed viewport;
  - the committed PNGs.

**Guide content.** Six steps, each a heading, two or three sentences and its screenshot in the reader's language:
1. choose what to import;
2. download the template;
3. fill it (the example row, required columns, the date and number rules from D-040, one item per row);
4. upload;
5. read the preview and the issue report, fix and re-upload;
6. confirm (negatives acknowledged; all or nothing; the report in history).

Then a column reference per template, generated from `IMPORT_TEMPLATES` (label, required, help), so it cannot drift from the templates. Then a note on import order: items, opening balances, movements, assets, plan lines; and that imported rows sit at the start of their day (D-043).

- [ ] **Step 1: Vitest:**
  - the guide renders six steps with images whose `src` points to the reader's language folder;
  - the ITEMS column reference lists every `IMPORT_TEMPLATES.ITEMS` column label, with required markers;
  - Arabic renders right-to-left with the ar labels.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement the route and copy. Write the capture script and run it to produce the PNGs, checking each image by eye with the Read tool. Commit the images. **Step 4:** Run the web suite and the build. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(web): bilingual import guide with captured screenshots`.

### Task 8: Pilot smoke, browser e2e, full gate, close-out

**Files:**
- Create: `apps/api/test/helpers/pilot-to-template.ts` (test-only). It reads `docs/source/_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx` `Master_Items_Directory` and `docs/source/_Project_Site_O.xlsx` `Transactions_Log` with exceljs and writes them into the ITEMS and MOVEMENTS templates:
  - Qty In becomes RECEIPT with Unit Price; Qty Out becomes ISSUE with the tags and Supervisor;
  - a row with both becomes two rows;
  - Date is copied as the raw cell, so the template parser meets the real formats.
  - M7's `migrate-pilot.ts` will grow from it. Nothing is cleaned.
- Create: `apps/api/test/imports-pilot.e2e-spec.ts`:
  - **ITEMS:** upload the converted directory. Assert `rowCount` equals the directory's non-empty code rows, and the `REQUIRED` issues on name equal the number of rows with an empty description (count it in the test from the source; HANDOVER §14 says about 194).
  - Then a test-side fix pass sets `nameEn = code` for those rows only, writes a new workbook, and uploads. Expect VALIDATED. Commit.
  - **MOVEMENTS:** upload the converted OSTREA log into a project named OSTREA. Assert the issue counts by code (dates `INVALID_DATE` / `AMBIGUOUS_DATE`, `UNKNOWN_ITEM`), counted, not hard-coded.
  - Then drop the rows the issue report names, re-upload, commit with `acceptNegative` if warned.
  - Assert `pricePending` in the summary equals the converted receipts with a blank price.
  - Log the counts; they go in the close-out's pilot section.
- Create: `e2e/m4b-flow.spec.ts`, in Arabic:
  - STORES_MANAGER opens Import, picks Items, downloads the template (`import-items.xlsx`, `PK`);
  - uploads a prepared workbook with one bad date row and sees the issue in Arabic;
  - downloads the issue report;
  - uploads a fixed workbook, confirms, and sees the summary;
  - finds the item in the catalog;
  - opens the guide and sees six steps.
- Modify:
  - HANDOVER §17: tick "Excel import from previous systems + in-app guide" with its residue: transfers and the free-text mapping are M7; imports are create-only; one project per project-kind file; the 5 MB and 5,000-row caps.
  - `docs/M4B-CLOSEOUT.md`, in the M4a close-out's shape, with a "Pilot data" section of the measured counts and the rulings quoted in full.
  - Deferred items to name: M5 (offline), M7 (the migration script from the helper, the transfer mapping, the element-case mapping).

- [ ] **Step 1:** Write and run the pilot spec. Expected: PASS, with counts logged.
- [ ] **Step 2:** Write and run the browser spec with `pnpm test:e2e:browser`. Expected: PASS, and every earlier spec still passes.
- [ ] **Step 3: Full gate, step by step:** lint, typecheck, build, shared, api unit, web, api e2e, guard, browser. Record the counts.
- [ ] **Step 4:** Close-out and the HANDOVER tick. Commit: `docs: M4b close-out`.
