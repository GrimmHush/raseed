# M4a: Custom Fields, Hidden Fields, Asset Reports and Negative-Stretch Corrections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prepare the ground for the import centre (M4b).
- A company can define its own fields on items and on receipts and issues, and hide the built-in issue tags it does not use (HANDOVER §9), and neither changes any balance or valuation.
- Assets get their two reports with PDF and Excel export (deferred from M3b).
- A correction inside an already-negative stretch of a ledger is no longer refused for a position it does not make worse. Imported pilot history will contain such stretches.

**Architecture:**
- **Custom fields.** `FieldDefinition` rows per company and entity (ITEM, MOVEMENT) describe the allowed keys of the existing `customFields` JSONB columns.
  - One server rule, `CustomFieldsService.validate`, runs on every item create and update and on every receipt or issue create: direct, correction replacement and approved edit request.
  - The valuation engine never reads `customFields`.
- **Hidden fields.** A company-level list of hidden issue tags. It is presentation only: the entry screens do not show those fields, but the API still accepts and stores them.
- **Asset reports.** Two more report definitions in the M3b report engine (D-030), so screen, PDF and Excel come from one `ReportResult`.
- **Negative stretches.** `assertNoNewNegatives` learns which inserted row replaces which voided row, so a correction can take over its target's position.

**Tech Stack:** existing (NestJS, Prisma, Postgres RLS, React, zod in `@raseed/shared`, exceljs, playwright-core). No new dependency.

**Spec:** `HANDOVER.md`: §9 (flexibility), §7.1 (`customFields`), §8.13 (settings: custom fields), §7.7 and §17 ("Tools and assets with price, qty, available, history"), §14 (pilot history arrives with defects that must be reported, not silently fixed), §16 row M4. Supporting records:
- `docs/DECISIONS.md`: D-016 (negative positions), D-020 (corrections), D-025 (project lists), D-028 (assets), D-030 to D-033 (reports);
- `docs/M3B-CLOSEOUT.md` ("Known gaps", "What is deferred");
- `docs/M2-CLOSEOUT.md` (the negative-stretch correction gap).

**Done when:**
- §17's "Add/hide fields without affecting results" is ticked, with any residue stated.
- Both asset reports render on screen, as PDF and as Excel, in Arabic and English.
- A correction inside a negative stretch passes when it does not lower the balance at its own position, and is refused when it does.
- Every suite is green.

**Branch:** `m4a-fields-assets` from `master` at `db79c8b`.

**Evidence behind the negative-stretch task:** a scan of the pilot's `Consolidated_Transactions_Log`, done while planning, found 7 of 314 (project, item) ledgers going below zero, across 20 rows in file order. So imported history will be negative in places (D-016 anticipated this). M4b will import such history with an acknowledged warning, and the M2 gap becomes reachable.

---

## Global Constraints

The M1 to M3b Global Constraints apply word for word:
- tenancy and RLS;
- grants to `raseed_app` only, with REVOKE before GRANT because of `docker/init-db.sql`'s default privileges;
- new tenant models added to `apps/api/src/tenancy/tenant-models.ts` `TENANT_MODELS` and to the TRUNCATE list in `apps/api/test/helpers/app.ts`;
- composite foreign keys on `(companyId, id)` (D-014);
- no client-side formulas, Decimal only;
- stable error codes in `packages/shared/src/errors.ts`, with en and ar in `apps/web/src/locales/{en,ar}/errors.json` (`locales.test.ts` enforces this);
- logical CSS;
- zod from `@raseed/shared` on every endpoint;
- tests proven to fail first;
- **never `pnpm dev` or any API watcher** (it locks the Prisma engine DLL);
- migrations are written with `prisma migrate diff` plus hand-written RLS and grant SQL, and applied with `db:deploy` / `db:deploy:test`, never `migrate dev` and never a reset;
- every server and web day in the company zone (D-024).

In addition:
- **Custom fields never affect results.** No valuation, balance, alert, plan or report computation reads `customFields`. Task 2 pins this with a test.
- **Hiding never deletes or refuses.** A hidden field's stored values stay, and still print wherever they printed before (the item card tags, the consumption report). The API still accepts them.
- **One validation rule.** Every path that writes `customFields` calls `CustomFieldsService.validate`. No second check is written in the web.

---

## Decisions this plan makes

The user asked the builder to proceed without design questions. Each decision below becomes a `docs/DECISIONS.md` entry in the task named.

### D-035: custom field definitions (Tasks 1 and 2)

**Model.** `FieldDefinition` has:
- `id`, `companyId`;
- `entity` (`CustomFieldEntity`: `ITEM` | `MOVEMENT`);
- `key`, matching `^[a-z][a-z0-9_]{0,39}$`, unique per (company, entity), immutable;
- `labelEn`, `labelAr` (at least one, each at most 100 characters);
- `type` (`CustomFieldType`: `TEXT` | `NUMBER` | `DATE` | `SELECT`), immutable;
- `required` (default false);
- `options` (`text[]`): for SELECT, 1 to 50 distinct trimmed non-empty values of at most 100 characters each; empty for the other types;
- `active` (default true), `sortOrder` (int, default 0);
- timestamps.

**Grants.**
- There is no DELETE. A definition is deactivated, never removed, so stored values keep their meaning.
- Column UPDATE is granted on `labelEn`, `labelAr`, `required`, `options`, `active`, `sortOrder` and `updatedAt` only.

**Limits and roles.**
- At most 50 definitions per (company, entity), active or not. This is the existing `customFieldsSchema` key cap; past it the request is refused with 409 `CUSTOM_FIELD_LIMIT`.
- Every role reads the definitions (`GET /custom-fields`), because the entry screens need them.
- Only MANAGEMENT creates or edits them (§8.13 places custom fields in Settings).
- Writes are audited as `CUSTOM_FIELD_CREATED` / `CUSTOM_FIELD_UPDATED`.
- A duplicate key is refused with 409 `CUSTOM_FIELD_KEY_TAKEN`.

**Values.** A MOVEMENT definition applies to RECEIPT and ISSUE, the two types that already carry `customFields`. Values are validated against the company's definitions:
- TEXT: a string of at most 1,000 characters.
- NUMBER: a decimal string matching `^-?\d{1,15}(\.\d{1,6})?$`. It is stored as that string, never as a JSON number, so no float ever stands in for it.
- DATE: a `calendarDay` (`YYYY-MM-DD`).
- SELECT: exactly one of `options`, matched case-sensitively after trimming.
- `""` and `null` mean "absent" and are not stored.

**Refusals.** Each failure is listed in 422 `CUSTOM_FIELD_INVALID` `{ fields: [{ key, reason }] }`, where reason is one of:
- `UNKNOWN`: no definition with that key, or only an inactive one;
- `REQUIRED`;
- `TYPE`: wrong shape for the type;
- `OPTION`: not one of the select's options.

**Required.**
- Enforced on every create: an item, a receipt, an issue, a correction's replacement, and the row an approved edit request writes.
- On an item update it is enforced only when the update sends `customFields`. An update that leaves them alone is never blocked by a field made required later.

**Inactive definitions.**
- Their stored values are carried over unchanged by an item update. The server merges them back, and a client may not set them (`UNKNOWN`).
- The web does not show them.

**Never in results.** The valuation replay input (`toEngine`), the alerts and every report ignore `customFields`. A test pins it for the replay.

### D-036: hidden issue fields (Task 3)

- `Company.hiddenIssueFields text[] NOT NULL DEFAULT '{}'`, a subset of `block`, `floor`, `apartment`, `element`, `supervisor`. Set by MANAGEMENT through the existing `PATCH /company` and audited by the existing `COMPANY_UPDATED`.
- It is presentation only:
  - the issue entry screen and the correction dialog do not render a hidden field;
  - the API still accepts the field from any client (M4b's imports, M5's queued commands written before the change);
  - stored values keep printing on the item card and in the consumption report.
- Plan lines keep their block and element whatever is hidden. A plan line is the BOQ, not an issue entry.
- When a hidden tag still has project list entries (D-025), issues simply arrive without it. An absent tag stays absent and passes, so hiding never makes an issue impossible.
- `supervisor` has never been rendered in the web, although the API accepts it. Task 4 adds it to the issue fields, and it is hideable like the others.

### D-037: a correction may take over its target's negative position (Task 5, amends D-016)

**The gap.** `assertNoNewNegatives` identifies positions by movement id. A correction voids target T and inserts replacement R, so inside a stretch that was already negative, R's position always reads "added" and the correction is refused (M2 close-out, Known gaps).

**The new rule.** The delta gains a required `replaces: readonly { replacementId: string; targetId: string }[]`. Callers with nothing to report pass `[]`, the same convention as `voidedIds`.

An added position at R is forgiven when both hold:
- T was negative in the before-replay;
- R's running balance after the request is greater than or equal to T's running balance before it.

Every other added position is still refused with `INSUFFICIENT_STOCK`. That covers rows after R that were not negative before.

**Consequences.**
- A correction that lowers the issue inside a stretch passes. One that deepens its own position is refused.
- A void of an inbound row that deepens positions that were already negative still passes, as under D-016 (positions, not depths, are judged). It is restated here so no one reads the amendment as tightening that.

### D-038: asset reports (Task 6)

Two more `ReportId` values, rendered by the M3b engine (D-030 to D-033). Both are company-wide (`COMPANY_WIDE_REPORTS`) and for MANAGEMENT and STORES_MANAGER only. An ACCOUNTANT or STOREKEEPER gets 403, because assets are managed by the stores manager (§4) and are not project-scoped stock.

**ASSETS (not period-based):** one row per asset.
- Columns: name, category, total qty, assigned out, lost, available, unit price, value.
- The figures are the ones `AssetsService` already computes for the asset list. No second formula.
- Sorted by name with the code-point comparator, then id.
- Total: the sum of value.
- Inactive assets are included, with an `Inactive` row word.
- Never provisional (it has no pending prices).

**ASSET_ASSIGNMENTS (period report, `from`/`to` required):** one row per assignment whose `assignedAt` falls in the period (company days).
- Columns: asset, qty, project, person, assigned at, returned at, return condition.
- `datetime` column kind for the two instants.
- Sorted by `assignedAt`, then id.
- No totals.

---

## Review Focus

1. **A required custom field added after data exists.** Editing an old item's name must still work, and a correction of an old issue must ask for the new required value rather than fail obscurely. *Task 2 tests both; Task 4 pre-fills the correction dialog from the target and shows the field error.*
2. **SELECT options shrink.** A stored value that is no longer an option stays stored and displayed. Re-saving the item without touching custom fields is not blocked. Re-saving with the old value is refused with `OPTION`. *Task 2.*
3. **A NUMBER typed with separators or Eastern Arabic digits in the form** (`1,200.5`, `١٢٠٠`). The web normalises to Western digits with no separators before sending (reuse `westernDigits`). The server stores the canonical string and refuses anything else with `TYPE`. *Task 4 test; Task 2 server test for `1,200.5` refused.*
4. **Tenant isolation of definitions.** Company B's definitions never validate or appear for company A, and a definition id from B cannot be patched by A (404). *Task 1.*
5. **Correction near, not inside, a negative stretch.** A correction just before a stretch that raises an outbound so the stretch starts earlier must be refused. Its own position was not negative before. *Task 5.*

---

### Task 0: Branch

- [ ] **Step 1:** `git checkout -b m4a-fields-assets` from `master` (`db79c8b`). Run `pnpm install`, then `pnpm --filter @raseed/api exec playwright-core install chromium`.
- [ ] **Step 2:** Run `pnpm lint && pnpm typecheck && pnpm --filter @raseed/shared test && pnpm --filter @raseed/api test`. Expected: green, with the counts in `docs/M3B-CLOSEOUT.md`.

### Task 1: FieldDefinition model, migration and API

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (enums `CustomFieldEntity`, `CustomFieldType`; model `FieldDefinition` with `@@unique([companyId, entity, key])`, `@@unique([companyId, id])`, and the composite FK to company per D-014)
- Create: `apps/api/prisma/migrations/20261203090000_m4a_custom_fields/migration.sql` (diff output plus RLS `tenant_isolation` policy, REVOKE then `GRANT SELECT, INSERT` and column UPDATE per D-035, plus the `DO $$` block asserting raseed_auth holds nothing, as in `20261119210100_m3a_plans_assets_alerts/migration.sql`)
- Modify: `apps/api/src/tenancy/tenant-models.ts`, `apps/api/test/helpers/app.ts` (TRUNCATE list)
- Create: `packages/shared/src/schemas/custom-fields.ts` (+ export from the schemas index); `packages/shared/src/schemas/custom-fields.test.ts`
- Modify: `packages/shared/src/enums.ts` (`CustomFieldEntity`, `CustomFieldType`), `packages/shared/src/errors.ts` (`CUSTOM_FIELD_KEY_TAKEN`, `CUSTOM_FIELD_LIMIT`, `CUSTOM_FIELD_INVALID`), `apps/web/src/locales/{en,ar}/errors.json`
- Create: `apps/api/src/custom-fields/{custom-fields.module.ts,custom-fields.controller.ts,custom-fields.service.ts}`; register the module in `app.module.ts`
- Modify: the audit action list and `apps/web/src/locales/{en,ar}/settings.json` `audit.actions` (`CUSTOM_FIELD_CREATED`, `CUSTOM_FIELD_UPDATED`; parity is tested)
- Test: `apps/api/test/custom-fields.e2e-spec.ts`

**Interfaces:**
- Produces (shared):
  - `createFieldDefinitionSchema` (entity, key, labelEn?, labelAr?, type, required?, options?, sortOrder?) with superRefine: at least one label; options exactly as D-035 for SELECT, empty otherwise.
  - `updateFieldDefinitionSchema` (labelEn?, labelAr?, required?, options?, active?, sortOrder?): no key, no type, no entity.
  - `type FieldDefinitionDto = { id, entity, key, labelEn: string|null, labelAr: string|null, type, required, options: string[], active, sortOrder }`.
- Produces (API):
  - `GET /custom-fields?entity=ITEM|MOVEMENT` (any role; active and inactive, ordered by sortOrder then key);
  - `POST /custom-fields` and `PATCH /custom-fields/:id` (`@Roles(MANAGEMENT)`);
  - `CustomFieldsService.listActive(entity): Promise<FieldDefinitionDto[]>`.
- A PATCH that changes `type`'s options for a non-SELECT is a 422 from the schema's refine, which receives the stored type through the service (the service re-validates options against the stored type).

- [ ] **Step 1: Shared schema tests** in `custom-fields.test.ts`:
  - key `Item_Size` is refused, while `size_mm` and `a` are accepted and a 41-char key is refused;
  - SELECT with `[]` or with duplicate `['A','A']` is refused, while `['A','B']` is accepted;
  - TEXT with options `['A']` is refused;
  - no labels is refused.
- [ ] **Step 2: Run** `pnpm --filter @raseed/shared test custom-fields`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the schemas and enums.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: E2E tests** in `custom-fields.e2e-spec.ts` (helpers `createTestApp`, `makeTenant`, `forgeAccess`, as in `plans.e2e-spec.ts`):
  - MANAGEMENT creates `{entity:'ITEM', key:'brand', labelEn:'Brand', type:'TEXT'}`, which returns 201 and an audit row `CUSTOM_FIELD_CREATED`;
  - the same key again gives 409 `CUSTOM_FIELD_KEY_TAKEN`, and the same key with entity MOVEMENT gives 201;
  - STORES_MANAGER, ACCOUNTANT and STOREKEEPER POST give 403, while every role's GET gives 200;
  - PATCH `{active:false}` hides nothing from GET (it returns `active:false`);
  - a PATCH body with `type` or `key` gives 422;
  - a 51st definition gives 409 `CUSTOM_FIELD_LIMIT`;
  - company B's GET does not list A's definitions, and B's PATCH on A's id gives 404;
  - an admin-connection check: `raseed_app` cannot DELETE from `field_definitions`, and cannot UPDATE `key`.
- [ ] **Step 6: Run** `pnpm --filter @raseed/api test:e2e custom-fields`. Expected: FAIL.
- [ ] **Step 7: Implement** the migration (apply with `pnpm --filter @raseed/api db:deploy:test` and `db:deploy`), the tenant-model registration and the module. The 51-definition count is taken under a `FOR UPDATE` on the company row, as the seat limit is.
- [ ] **Step 8: Run** the e2e spec and the tenant-model guard test. Expected: PASS.
- [ ] **Step 9: Commit:** `feat(api): company-defined custom field definitions (D-035)`.

### Task 2: Custom field values validated on every write

**Files:**
- Create: `apps/api/src/custom-fields/validate-custom-fields.ts` (pure) + `validate-custom-fields.test.ts`
- Modify:
  - `apps/api/src/custom-fields/custom-fields.service.ts` (`validate`);
  - `apps/api/src/catalog/items.service.ts` (`create` :134, `update` :167);
  - `apps/api/src/movements/movements.service.ts` (`normaliseEntry`, the shared path for direct issues and corrections; also make receipts pass through it, or call `validate` at the same point in `createReceipt`);
  - `apps/api/src/movements/corrections.service.ts` and the edit-request approval path, if either builds its entry without `normaliseEntry`;
  - `packages/shared/src/schemas/catalog.ts` (`customFieldsSchema` values: string | null only, since NUMBER is a decimal string per D-035; booleans are dropped).
- Test: `apps/api/test/custom-fields-values.e2e-spec.ts`; `apps/api/src/valuation/replay.test.ts` (the never-in-results pin)
- Docs: `docs/DECISIONS.md` D-035

**Interfaces:**
- Consumes: `CustomFieldsService.listActive` (Task 1).
- Produces:
  - pure `validateCustomFields(defs: FieldDefinitionDto[], values: Record<string, string|null> | undefined, opts: { mode: 'create' | 'update'; stored?: Record<string, unknown> | null }): { values: Record<string, string> | null; errors: { key: string; reason: 'UNKNOWN'|'REQUIRED'|'TYPE'|'OPTION' }[] }`. In update mode with `values === undefined` it returns the stored object unchanged and no errors. Otherwise it returns cleaned values (absent keys dropped) merged with the stored values of inactive definitions.
  - `CustomFieldsService.validate(entity, values, opts): Promise<Record<string,string> | null>`, which throws 422 `CUSTOM_FIELD_INVALID { fields }` when there are errors.

- [ ] **Step 1: Pure tests** in `validate-custom-fields.test.ts`, one per D-035 rule:
  - unknown key gives `UNKNOWN`; inactive key sent gives `UNKNOWN`;
  - required missing on create gives `REQUIRED`; required missing on an update with `values` undefined gives no error;
  - NUMBER `'1,200.5'` gives `TYPE`, `'1200.5'` is kept, and `'-3'` is kept;
  - DATE `'2026-02-30'` gives `TYPE`;
  - SELECT `'C'` with options `['A','B']` gives `OPTION`;
  - `''` and `null` are dropped;
  - update merge: stored `{old_inactive:'x', brand:'y'}`, values `{brand:'z'}`, gives `{old_inactive:'x', brand:'z'}`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/api test validate-custom-fields`. Expected: FAIL.
- [ ] **Step 3: Implement** `validateCustomFields` and `CustomFieldsService.validate`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: E2E** `custom-fields-values.e2e-spec.ts`:
  - item create with an unknown key gives 422 `CUSTOM_FIELD_INVALID` `fields[0] = {key:'nope', reason:'UNKNOWN'}`;
  - make `brand` required, then PATCH an existing item's `nameEn` only, which gives 200;
  - PATCH with `customFields: {}` gives 422 `REQUIRED`;
  - an issue with MOVEMENT field `gate` (SELECT A/B) set to `'C'` gives 422 `OPTION`; `'A'` gives 201 and is stored;
  - a correction (D-020 path) of an issue made before `gate` became required, sent without `gate`, gives 422 `REQUIRED`; with it, 201;
  - a SELECT whose options shrink: the stored value stays readable on `GET /catalog/items/:id`.
- [ ] **Step 6: Never-in-results pin** in `replay.test.ts`: two ledgers identical except `customFields` give deep-equal `ReplayResult`s. Also add a type-level guard: `toEngine`'s output type has no `customFields` key (an `expectTypeOf`, or a `// @ts-expect-error` access).
- [ ] **Step 7: Run** both. Expected: FAIL on the e2e (no validation yet).
- [ ] **Step 8: Wire** `validate` into the item and movement paths listed under Files. The movement audit payload stays without `customFields`, as today.
- [ ] **Step 9: Run** the e2e spec, then the whole api e2e suite (`pnpm --filter @raseed/api test:e2e`), since the schema change narrows `customFieldsSchema`. Expected: PASS.
- [ ] **Step 10: Write D-035** in `docs/DECISIONS.md` (newest first, with the Context/Decision/Consequences format).
- [ ] **Step 11: Commit:** `feat(api): validate custom field values on every item and movement write (D-035)`.

### Task 3: Hidden issue fields on the company

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (`Company.hiddenIssueFields String[] @default([])`)
- Create: `apps/api/prisma/migrations/20261203091000_m4a_hidden_issue_fields/migration.sql`: the column, a CHECK `hiddenIssueFields <@ ARRAY['block','floor','apartment','element','supervisor']::text[]`, and an UPDATE grant on the column if `companies` uses column grants (check the m3a migration for `companies`).
- Modify: `packages/shared/src/enums.ts` (`HIDEABLE_ISSUE_FIELDS = ['block','floor','apartment','element','supervisor'] as const`), `packages/shared/src/schemas/m3a.ts` `updateCompanySchema` (`hiddenIssueFields: z.array(z.enum(HIDEABLE_ISSUE_FIELDS)).max(5)`, deduplicated by a transform), `apps/api/src/company/company.service.ts` (`COMPANY_SELECT`)
- Test: extend `apps/api/test/company.e2e-spec.ts` (or whichever spec covers `PATCH /company`)
- Docs: D-036

**Interfaces:**
- Produces: `GET /company` returns `hiddenIssueFields: HideableIssueField[]`; `PATCH /company` accepts it (MANAGEMENT).

- [ ] **Step 1: E2E:**
  - PATCH `{hiddenIssueFields:['supervisor','floor','floor']}` gives 200, and GET returns `['supervisor','floor']` (set order is irrelevant; compare sorted);
  - `['colour']` gives 422;
  - STORES_MANAGER PATCH gives 403;
  - with `floor` hidden, a storekeeper issue sending `floor:'3'` gives 201 with `floor:'3'` stored (hiding is presentation only).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the migration (deploy to test and dev DBs), schema and service.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Write D-036.**
- [ ] **Step 6: Commit:** `feat(api): company can hide built-in issue fields (D-036)`.

### Task 4: Web: custom fields settings, hidden-field toggles, custom inputs, supervisor

**Files:**
- Create: `apps/web/src/routes/CustomFieldsSettings.tsx` (+ test): a list per entity with create and edit dialogs; route `/settings/custom-fields`, `RequireRole roles={[Role.MANAGEMENT]}`, with a link from the settings area like `/settings/company`.
- Modify: `apps/web/src/routes/CompanySettings.tsx` (+ test): a "Hidden issue fields" group of five checkboxes.
- Create: `apps/web/src/components/CustomFieldInputs.tsx` (+ test): renders active definitions for an entity in sortOrder.
  - TEXT is an input; NUMBER is an input with `inputMode="decimal"`, normalised through `westernDigits` with separators stripped before submit; DATE is a date input; SELECT is a select with an empty option unless required.
  - Each field shows its label in the reader's language (fallback the other), a required marker, and the server's `CUSTOM_FIELD_INVALID` reason for its key.
- Modify:
  - the item create/edit form in `routes/Catalog.tsx` (ITEM) and the item detail (show non-empty values, active definitions only, label: value);
  - the receipt and issue entry and the correction dialog (MOVEMENT; the correction pre-fills from the target's `customFields`);
  - `components/movement-fields/IssueFields.tsx`: add `supervisor` (free text, at most 200, like apartment) to `ORDER`, and drop every field named in the company's `hiddenIssueFields`.
- Modify:
  - `apps/web/src/api/queries.ts`: `listCustomFields(entity)`, `createCustomField`, `updateCustomField`, and the `CompanySettings` type's `hiddenIssueFields`;
  - `apps/web/src/App.tsx`, `AppNav.tsx` if settings links live there;
  - `apps/web/src/locales/{en,ar}/settings.json` (custom fields screen, the hidden-fields group), `movements.json` (`supervisor` label).
- Modify: `apps/web/src/auth/formErrors.ts` if field-level server errors are mapped there (`CUSTOM_FIELD_INVALID` → per-key messages: `customFields.reason.UNKNOWN|REQUIRED|TYPE|OPTION`).

**Interfaces:**
- Consumes: Tasks 1 to 3's endpoints and `FieldDefinitionDto`.
- Produces: `<CustomFieldInputs entity values onChange errors />`, where `errors` comes from the 422's `fields`.

- [ ] **Step 1: Vitest:**
  - `CustomFieldInputs` renders a SELECT with its options and a required marker;
  - `'١٬٢٠٠٫٥'` typed into a NUMBER submits `'1200.5'`;
  - a 422 `{key:'gate',reason:'OPTION'}` shows the OPTION message under the gate field;
  - `IssueFields` with `hiddenIssueFields=['supervisor','element']` renders block, floor and apartment only, and without hidden fields renders supervisor;
  - `CustomFieldsSettings` hides the create button for non-MANAGEMENT (a route guard test) and posts the form body.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** All copy goes in locale files in both languages. Logical CSS only (`logical-css` lint).
- [ ] **Step 4: Run** the web suite and `pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(web): custom fields, hidden issue fields and the supervisor input (D-035, D-036)`.

### Task 5: A correction may take over its target's negative position

**Files:**
- Modify:
  - `apps/api/src/valuation/valuation.service.ts` `assertNoNewNegatives` (:209): add the required `replaces` field;
  - every caller: `movements.service.ts:384`, `corrections.service.ts:90` and `:161`, `transfers.service.ts:198` and `:354`. Only the correction path at :161 passes a non-empty `replaces`; the others pass `[]`.
- Test: `apps/api/src/valuation/valuation.service.test.ts` (or the closest unit spec), `apps/api/test/corrections.e2e-spec.ts` (a negative-stretch block using `insertLedgerFixture` through the admin connection, since no HTTP path writes a negative ledger yet)
- Docs: D-037 (and a one-line amendment pointer under D-016's Consequences)

**Interfaces:**
- Produces: `assertNoNewNegatives(delta: { keys; insertedIds; voidedIds; replaces: readonly { replacementId: string; targetId: string }[] })`. The forgiveness rule is exactly D-037's. The running balance per position is the replay's `balanceQty` for that movement id, in the after-replay for R and the before-replay for T.

- [ ] **Step 1: E2E** on the fixture ledger, one project and item, all dated in one week: receipt 10 (day 1), issue 15 (day 2, balance −5), issue 2 (day 3, −7), receipt 20 (day 5, 13).
  - Correct the day-3 issue to 1 (balance −6 at R): 201. Before this task it was 409 `INSUFFICIENT_STOCK` with `addedAt` = [R].
  - Correct the day-3 issue to 3 (−8 at R): 409, with `addedAt` containing R.
  - Review Focus 5: on a ledger of receipt 10 (day 1), issue 4 (day 2, balance 6), issue 8 (day 3, −2), correct the day-2 issue to 12 (R at −2, T was not negative). Expected 409.
  - A plain new issue back-dated into the stretch is still refused, as D-016 says.
- [ ] **Step 2: Run** `pnpm --filter @raseed/api test:e2e corrections`. Expected: the first case FAILS (409).
- [ ] **Step 3: Implement** the `replaces` field and the forgiveness check. Update every caller with an explicit `replaces: []`, except the correction.
- [ ] **Step 4: Run** the corrections, movements and transfers e2e specs and the api unit suite. Expected: PASS.
- [ ] **Step 5: Write D-037.** In D-016 add "Amended 2026-12-03 by D-037 (a correction's replacement may take over its target's negative position)". In `docs/M2-CLOSEOUT.md` mark the Known-gaps line closed, in the style of the existing "[Closed in m3a-hardening …]" notes.
- [ ] **Step 6: Commit:** `fix(api): a correction inside a negative stretch is judged against its target's position (D-037)`.

### Task 6: Asset reports with PDF and Excel

**Files:**
- Modify:
  - `packages/shared/src/enums.ts` `ReportId` (`ASSETS`, `ASSET_ASSIGNMENTS`);
  - the shared `REPORT_ROLES`, `COMPANY_WIDE_REPORTS` and the period-report list behind `isPeriodReport` (ASSET_ASSIGNMENTS is a period report);
  - `packages/shared/src/schemas/report.test.ts`;
  - `apps/api/src/reports/reports.service.ts` (two definitions);
  - `apps/api/src/reports/report-labels.ts` (titles, columns, the `Inactive` row word, the return conditions, en and ar);
  - `apps/api/src/assets/assets.service.ts` (export the figure computation the asset list already uses, if it is private);
  - `apps/web/src/locales/{en,ar}/reports.json` (`names.ASSETS`, `names.ASSET_ASSIGNMENTS`).
- Test: `apps/api/src/reports/reports.service.test.ts`, `apps/api/test/reports.e2e-spec.ts` (the two reports in JSON, PDF and xlsx), `packages/shared/src/schemas/report.test.ts`
- Docs: D-038; HANDOVER §17's asset residue sentence ("Asset reports and exports did not land with M3b … deferred to M4 or later") rewritten to say M4a ships both reports with PDF and Excel; `docs/M3B-CLOSEOUT.md` Known gaps line marked closed.

**Interfaces:**
- Consumes: the M3b `ReportResult`, renderers and `REPORT_ROLES` machinery unchanged.

- [ ] **Step 1: Tests:**
  - `isPeriodReport(ASSETS) === false` and `isPeriodReport(ASSET_ASSIGNMENTS) === true`.
  - e2e, ASSETS: with two assets (one with 2 of 5 assigned and 1 lost, unit price 1,000), the row reads total 5, assigned 2, lost 1, available 2, value as `AssetsService` computes it, and the total equals the sum.
  - e2e, scope: ACCOUNTANT and STOREKEEPER get 403 on JSON, `.pdf` and `.xlsx`; a `projectId` is ignored (`filters.projectName` null).
  - e2e, ASSET_ASSIGNMENTS: an assignment at 22:30Z on the 18th (Nairobi the 19th) is inside `from=to=2026-11-19`.
  - e2e, Arabic: the Arabic PDF's extracted text (`test/helpers/pdf-text.ts`) contains the Arabic title, and the workbook sheet is right-to-left.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the definitions, labels and web names. Figures come from `AssetsService`; no second formula.
- [ ] **Step 4: Run** the shared, api unit, api e2e (reports) and web suites. Expected: PASS.
- [ ] **Step 5: Write D-038**, update HANDOVER §17's asset sentence and the M3b close-out gap line.
- [ ] **Step 6: Commit:** `feat(reports): asset register and assignment history reports with PDF and Excel (D-038)`.

### Task 7: Browser e2e, full gate, close-out

**Files:**
- Create: `e2e/m4a-flow.spec.ts`, in Arabic against the built bundle, seeded through the API like `e2e/m3b-flow.spec.ts`:
  - MANAGEMENT creates an ITEM custom field `brand` (TEXT) and a MOVEMENT field `gate` (SELECT A/B, required), and hides `apartment`.
  - STORES_MANAGER edits an item and sets brand, which is shown on the item detail.
  - STOREKEEPER opens issue entry: there is no apartment field, the supervisor field is present, and `gate` is required. Submitting without it shows the field error; with it, the issue saves.
  - MANAGEMENT downloads the ASSETS report PDF and xlsx; each is non-empty, starting `%PDF-` and `PK`, named `assets-<day>.pdf|.xlsx`.
- Modify:
  - HANDOVER §17: tick "Add/hide fields without affecting results" with its residue paragraph. The residue: imports carry custom columns in M4b; custom fields show on the item detail and entry screens, not as report columns; values are text, number, date or select only.
  - `docs/M4A-CLOSEOUT.md` (new), in the M3b close-out's shape: suites table with counts, what was delivered, decisions D-035 to D-038, rulings in full with "cost if wrong", what is owed to the owner (Arabic review of the new keys; D-035 to D-038 as client-confirmable definitions), known gaps, and what is deferred.
  - Deferred items to name: the import centre is M4b; the `returnable-issues` N+1 goes to the M7 performance pass (ruled here, since M4b's imports do not call it).

- [ ] **Step 1:** Write the browser spec and run `pnpm test:e2e:browser`. Expected: the new spec PASSES and the 8 earlier ones still pass.
- [ ] **Step 2: Full gate, step by step:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm --filter @raseed/shared test`, `pnpm --filter @raseed/api test`, `pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1`, `pnpm --filter @raseed/api test:e2e`, `pnpm test:e2e:guard`, `pnpm test:e2e:browser`. Record every count.
- [ ] **Step 3:** Write the close-out and the HANDOVER tick.
- [ ] **Step 4: Commit:** `docs: M4a close-out`.

---

## Deferred to M4b (the import centre)

The import centre's plan is written after this branch merges, against the code it leaves. Rulings already made while planning M4, so M4b starts from them:
- **Role.** Every import is STORES_MANAGER's. Any other role would make import a way round D-029's catalog rule.
- **Negative history.** It is imported with a per-row warning the user must acknowledge at confirm, never as a blocking error. The pilot evidence above is why. HANDOVER §10's "negative balance" in the preview stays, as a warning. This will be a D-entry amending §10's wording, and a client-facing ruling.
- **Validation runs in memory against preloaded state.** The commit re-validates under the ledger locks in its own tenant transaction with an explicit budget, not the 15 s request transaction. The `ImportJob` status and errors are written in a separate transaction so a failed commit still leaves its report.
- **Templates carry the company's active custom fields as extra columns** (Items: ITEM fields; Historical movements: MOVEMENT fields on RECEIPT and ISSUE rows).
- **Same-day file order.** It must survive into the ledger order. Check `readLedger`'s tie-break before fixing the day-to-`occurredAt` rule.
