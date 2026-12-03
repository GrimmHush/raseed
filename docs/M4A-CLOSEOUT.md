# M4a close-out — custom fields, hidden fields, asset reports, corrections in negative stretches

Written at the end of the M4a session so the next one can start from this file rather than from
the ledger. Branch `m4a-fields-assets`, off `master` at `db79c8b` (the M3b merge); its commits
include the plan, the browser e2e (`41a530c`), the final-review fix (`5089ac1`) and this close-out
(`git log --oneline db79c8b..m4a-fields-assets` lists them). M4 was split in two: M4a, this
file, is the small, self-contained half: company-defined custom fields, hideable issue fields, the
two asset reports and the correction rule the import will need. **M4b**, the import centre with its
templates, validation preview, transactional commit and in-app guide, is planned after this branch
merges, against the code it leaves.

The binding spec is still `HANDOVER.md`. Where this file disagrees with it, HANDOVER wins.

## State of the suites

Run on the final-review fix (`5089ac1`; the commits after it are docs only): web, api e2e and
browser by the fixer, shared, api unit and the guard re-run by the controller on `374f607`, whose
code is the same. Each step was run separately
to keep memory bounded, each green before the next: `pnpm lint`,
`pnpm typecheck`, `pnpm build`, `pnpm --filter @raseed/shared test`, `pnpm --filter @raseed/api test`,
`pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1`, `pnpm --filter @raseed/api test:e2e`,
`pnpm test:e2e:guard`, `pnpm test:e2e:browser`. The chain form,
`pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm --filter @raseed/api test:e2e && pnpm test:e2e:guard && pnpm test:e2e:browser`,
runs the same suites.

| suite | count | command |
|---|---|---|
| lint, typecheck, build | clean (`logical-css: ok`) | `pnpm lint`, `pnpm typecheck`, `pnpm build` |
| shared | 113 across 12 files | `pnpm --filter @raseed/shared test` |
| api unit | 280 across 27 suites | `pnpm --filter @raseed/api test` |
| web | 589 across 44 files | `pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1` |
| api e2e | 730 across 38 suites | `pnpm --filter @raseed/api test:e2e` |
| database guard | 5 | `pnpm test:e2e:guard` |
| browser | 9 (the 8 from M0–M3b, plus 1 in `e2e/m4a-flow.spec.ts`) | `pnpm test:e2e:browser` |

1,726 tests (113 + 280 + 589 + 730 + 5 + 9), from 1,650 at the end of M3b. Every suite was run on the final-review fix commit. The API e2e and the browser suite print real PDFs: both need the API's Chromium
(`pnpm --filter @raseed/api exec playwright-core install chromium` locally; CI runs the same command
with `--with-deps`).

**Never run `pnpm dev` or any API watcher.** It locks the Prisma engine DLL
(`query_engine-windows.dll.node`) and every later `prisma generate` fails with `EPERM`.
`pnpm test:e2e:browser` starting its own servers is fine: it builds and previews.

**Environment note (Windows).** Early in Task 1 Windows Smart App Control blocked Prisma's engine
binaries (`query_engine-windows.dll.node` and `schema-engine-windows.exe`): `prisma --version` failed
with `E_CANNOT_RESOLVE_VERSION` and nothing that touches the database could run. The task was
reported BLOCKED, the owner turned Smart App Control off, and work resumed. On a machine where it is
on again, the first symptom is that same `prisma --version` failure; the fix is the setting, not a
code change.

## What M4a delivered

- **Custom fields (D-035).** `FieldDefinition` (entity ITEM or MOVEMENT, key, labels, type TEXT,
  NUMBER, DATE or SELECT, required, options, active, sort order; at most 50 per entity). MANAGEMENT
  defines them on `/settings/custom-fields`; key, type and entity never change and nothing is
  deleted, only deactivated. Values are strings, validated on every item create and update, receipt,
  issue, correction replacement and approved edit request; a refusal is 422 `CUSTOM_FIELD_INVALID`
  with one `{key, reason}` per bad value. Required is enforced on create; an item update that does
  not send custom values is never blocked by a field made required later. Values never reach the
  valuation replay, the alerts or any report column.
- **Hidden issue fields (D-036).** MANAGEMENT hides any of block, floor, apartment, element and
  supervisor on `/settings/company`. It is presentation only: the issue entry and the correction
  dialog stop rendering the field; the API still accepts it, stored values keep printing, plan lines
  keep block and element. The supervisor, which the API always accepted, now has an input.
- **Corrections inside a negative stretch (D-037, amends D-016).** A correction whose replacement
  lands where the ledger was already negative is forgiven when it does not deepen the position (the
  rule is ruling T5-c, below). Closes the M2 gap that the pilot's history import (§14) would have hit.
- **Asset reports (D-038).** The asset register and the assignment history, on screen, PDF and
  Excel through the M3b engine; MANAGEMENT and STORES_MANAGER only, company-wide.
- **Web.** Custom field inputs on the item form and the movement entry (SELECT, DATE, NUMBER, TEXT;
  required marked, a required select starts blank); custom values on the item card; per-key error
  text from `CUSTOM_FIELD_INVALID`; item cards' rows carry their `customFields`, so a correction
  keeps them; an item edit sends no custom values while none changed and, once one differs, the full active set
  (D-035: the server reads what it is sent as the complete set).
- **Browser e2e** (`e2e/m4a-flow.spec.ts`), in Arabic against the built bundle: MANAGEMENT defines
  the item field `brand` (TEXT) and the movement field `gate` (SELECT A or B, required) through the
  settings screen and hides the apartment on the company screen; the stores manager sets the brand
  on an item and the item card shows it; the storekeeper's issue entry has no apartment, has the
  supervisor and the gate, a save without the gate is refused with the field error (422) and with the
  gate it saves; MANAGEMENT runs the asset register report and downloads the PDF and the workbook,
  each non-empty, starting `%PDF-` and `PK`, named `assets-<day>.pdf` and `.xlsx`. The data (company,
  project, users, item, stock, one asset) is seeded through the API; no admin database connection.

§17's checklist now carries **18 ticks**: M4a ticked "Add/hide fields without affecting results",
with its residue stated in HANDOVER itself (imports carry custom columns in M4b; custom fields show on
the item card and the entry screens, not as report columns; values are text, number, date or select
only). Still open: works online and offline (M5), calculations protected (closes with M5), Excel
import and the in-app guide (M4b), no copyable file (M7), and the trial, grace and read-only rules (M6).

## Decisions added this milestone

`docs/DECISIONS.md` now runs D-001 to D-038. All four M4a entries are present:

- **D-035** custom fields: the definition, string-only values and their per-type shape, the
  validator and where it runs, required on create only, and ruling T4-a in its consequences.
- **D-036** hidden issue fields: a company-level set, presentation only, plan lines unaffected.
- **D-037** a correction may take over its target's negative position (amends D-016), as ruling T5-c
  words it.
- **D-038** the asset register and assignment history reports, their roles and definitions.

## Owed to you, not to the code

1. **A native Arabic speaker's review of every new M4a string** (welcome, not blocking: D-029
   accepted the Arabic copy as is). New keys in `apps/web/src/locales/ar/`:
   - `settings.json`: the whole `customFields` block (title, intro, `entities.*`, `empty`, `add`,
     `addTo`, `edit`, `editLabel`, `inactive`, `required`, `types.*`, `form.*` and `errors.*`),
     `company.hiddenFields` and `company.hiddenFieldsHint`, and the two audit actions
     `audit.actions.CUSTOM_FIELD_CREATED` and `CUSTOM_FIELD_UPDATED`;
   - `common.json`: `nav.customFields` and the `customFields` block (`none`, `choose`, `reason.*`);
   - `errors.json`: the three new codes `CUSTOM_FIELD_KEY_TAKEN`, `CUSTOM_FIELD_LIMIT`,
     `CUSTOM_FIELD_INVALID`;
   - `movements.json`: `entry.tags.supervisor`;
   - `reports.json`: `names.ASSETS` and `names.ASSET_ASSIGNMENTS`.

   And the Arabic half of the API-side catalogue `apps/api/src/reports/report-labels.ts`: the two
   report titles, the asset columns (`asset`, `totalQty`, `assignedQty`, `lostQty`, `availableQty`,
   `unitPrice`, `person`, `assignedAt`, `returnedAt`, `condition`), the `inactive` word, the four
   return conditions (`assetCondition.*`) and the two audit action labels (kept equal to the web's
   by the parity test). Worth a specific look: "المسلّم" (assigned out) against the assets screen's
   own wording, and "عهد الأصول" as the name of the assignment history.
2. **D-035 to D-038 as definitions to confirm with the client** (each stays as built under the same
   owner delegation as D-029 unless the client reverses it; each is reversible):
   - **D-035.** Four field types only; required enforced when a record is created, never when an
     existing item is edited without touching its custom values (an edit that changes one value sends
     the whole active set, so a required field must then be filled); no delete, only deactivate; a type
     cannot be changed (a new field and a deactivated old one instead); custom values are not report
     columns.
   - **D-036.** Hiding is per company and presentation only; the API still accepts a hidden field;
     plan lines keep block and element.
   - **D-037.** A correction inside a negative stretch is allowed if it does not make the position
     worse; one that deepens it, or moves it where stock existed, is refused.
   - **D-038.** The asset reports are for management and the stores manager, not the accountant;
     inactive assets are listed with a word; the assignment report is by assignment date.
3. **The controller's rulings, for you to check.** They were made during execution and are recorded
   here in full, each with what it costs if it is wrong:
   - **Ruling P1:** a PATCH sending `options` to a non-SELECT definition, or empty/duplicate options to a SELECT, is 422 VALIDATION_FAILED; the service validates options against the stored type — the plan's intent, the sentence was garbled — cost if wrong: one status code.
   - **Ruling P2:** T2 updates any existing fixture/test that put numbers or booleans in customFields to strings — D-035 makes NUMBER a decimal string; nothing in web renders customFields today — cost if wrong: a schema widening later.
   - **Ruling T1-m:** carry three Minors into Task 2 (same service): PATCH blank label → treated as null (clear), still refused if both labels end empty; options column NOT NULL DEFAULT '{}' via a small follow-up migration; assert VALIDATION_FAILED code on one options-422 case. Others (empty-PATCH audit row, options:[] on TEXT accepted like create, no 51st race test) stay as built — consistent with create / plan didn't require — cost if wrong: trivial.
   - **Ruling T4-a:** a correction's replacement does not carry values of DEACTIVATED movement definitions (replacement is a create; inactive keys are UNKNOWN on create) — record in D-035 consequences — cost if wrong: lost legacy values on corrected rows only.
   - **Ruling T5-a:** forgiveness applies only when R and T share a ledger (same project+item); a correction onto another item takes over nothing — a different ledger has no "target position" — cost if wrong: such corrections inside negative stretches stay refused.
   - **Ruling T5-b:** fixture via admin rows in the signed-up company instead of insertLedgerFixture — that helper's user can't authenticate and its receipt would break the numbers — cost if wrong: none.
   - **Ruling T5-c (amends D-037 text):** an added position at replacement R is forgiven iff R is named in `replaces` (same ledger as its target, T5-a stands) AND the before-replay running balance at R's own sort position (balance after every live before-row that sorts before R in movement order) is negative AND R's after-balance ≥ that before-balance. "T was negative" is replaced by "the ledger was negative where R lands". Checked: case1 −6≥−7 pass; case2 −8<−7 refuse; RF5 before 6 → refuse; moved-earlier before 10 → refuse; same-instant −8≥−8 pass — cost if wrong: one predicate.

   Rulings of the final whole-branch review:
   - **Ruling F-1:** C1 fixed by option (a) — keep D-035's server semantics (customFields sent = complete active set); web sends no customFields when nothing changed, otherwise every active definition's current value (blank as null) — matches D-035 as written, no server change — cost if wrong: none functionally.
   - **Ruling F-2:** movement custom values shown nowhere after saving, and edit requests not checked at submit → recorded known gaps (no spec line requires display; D-025 precedent) — cost if wrong: a later display task.

   One ruling made in this task, for the same list: **Ruling T7-a:** `returnable-issues`' N+1 (one returned-quantity read per candidate issue) goes to the M7 performance pass rather than being fixed before M4b, because M4b's imports do not call it — cost if wrong: a slow returns screen on a very large issue history until M7.
4. **Deployment items, still M7 launch requirements** (none of them code here; unchanged from
   M3b): the shared rate-limit store, `TRUST_PROXY` at the platform's hop count, a per-account
   failed-login counter, and Chromium in the API's Docker image (every PDF, including the new
   asset reports, answers 503 `EXPORT_FAILED` without it).

## Known gaps in the record itself

- **Receipt lowering versus void (D-016 against D-037).** Lowering a receipt's quantity by
  correction inside a negative stretch is refused when its replacement lands negative, while a plain
  void of the same receipt passes (D-016 judges positions, not depths). Deliberate, and stated in
  D-037 (its last Consequences bullet), but a reader will see a void succeed where the gentler
  correction does not.
- **Minors the per-task reviews left open** (none affects results):
  - T4: a decimal comma in a NUMBER field ("1,5") is read as 15 (`normaliseNumber` strips commas as
    thousands separators); the settings edit path hand-validates instead of using
    `updateFieldDefinitionSchema`; the guard test uses a 50 ms sleep; `CustomFieldList`'s raw DATE and
    NUMBER display is untested; the card rows' `customFields` is untyped in the DTO.
  - T2: no `ItemsService` test that an order-insensitive custom value update writes nothing; no test
    pinning that a receipt's FORBIDDEN beats the 422; legacy null stored values are dropped on merge.
  - T3: the hidden-fields case is a bundled e2e `it`; the company audit compare of `hiddenIssueFields` is order-sensitive.
  - T6: the ASSETS "never provisional" rule is an id check (a named `NEVER_PROVISIONAL` set is
    preferred, and one comment is stale); no RED run was recorded; no `reports.service` unit test; the
    Arabic inactive word and labels are untested; one import is out of order.
  - T1 (kept as built, per ruling T1-m): an empty PATCH writes an audit row; `options: []` on a TEXT
    definition is accepted, like create; there is no 51st-field race test.
- **`e2e/m4a-flow.spec.ts` checks the files, not their contents**: each download is asserted by
  name, size and magic bytes. The asset report's text and cells are proved in the API e2e. The
  opening stock and the asset are posted through the API; the custom fields, the hidden field, the item
  edit, the issue and the downloads run through the screens.
- **Custom fields are not report columns and not on the item list**; imports carry them from M4b.
- **Movement custom values are shown nowhere after saving** (ruling F-2): they re-appear only when a
  correction pre-fills them. The item's own values show on its card.
- **Edit requests are not checked for custom fields at submit**, only when approved (the D-025
  precedent; ruling F-2).
- **The final-review fix wave left three small test gaps**: the movement entry's message for a
  refused custom field the form does not show is untested (the item form's identical path is
  tested); the sort-order maximum check in the custom fields settings is untested; and no RED run
  was recorded for the fix wave's new tests.
- **The browser e2e's download size floor is arbitrary**: it asserts each file is over 1,000 bytes,
  a number chosen by feel; the magic bytes and names are the real checks.
- Still open from earlier milestones (unchanged by M4a): `instantFor` beyond UTC±11 (D-024);
  `isValidTimeZone` accepts non-canonical names; `returnedAt >= issuedAt` is not checked; a transfer
  is overdue from the start of its overdue day; other open sessions keep the old timezone until
  refresh; the N reads in `returnable-issues` (now ruled to M7, T7-a) and the edit-request queue;
  the back-date-limit correction gap and the RETURN_FROM_SITE migration comment in
  `docs/M2-CLOSEOUT.md`; and the M3b gaps in `docs/M3B-CLOSEOUT.md` (the SIGKILL of a wedged
  Chromium, a disconnecting client keeping its render slot, Excel precision above about 1e13,
  consolidated plan vs actual at 2N queries).

## What is deferred, and to where

- **M4b, the import centre** (HANDOVER §16): the templates, the validation preview, the
  transactional commit and the in-app bilingual guide. Its plan is written after this branch merges,
  against the code it leaves, and starts from rulings already made while planning M4:
  - **Role.** Every import is STORES_MANAGER's. Any other role would make import a way round D-029's catalog rule.
  - **Negative history.** It is imported with a per-row warning the user must acknowledge at confirm, never as a blocking error. The pilot evidence is why. HANDOVER §10's "negative balance" in the preview stays, as a warning. This will be a D-entry amending §10's wording, and a client-facing ruling.
  - **Validation runs in memory against preloaded state.** The commit re-validates under the ledger locks in its own tenant transaction with an explicit budget, not the 15 s request transaction. The `ImportJob` status and errors are written in a separate transaction so a failed commit still leaves its report.
  - **Templates carry the company's active custom fields as extra columns** (Items: ITEM fields; Historical movements: MOVEMENT fields on RECEIPT and ISSUE rows).
  - **Same-day file order.** It must survive into the ledger order. Check `readLedger`'s tie-break before fixing the day-to-`occurredAt` rule.
- **M7**: the `returnable-issues` N+1 (ruling T7-a), with the rest of the performance pass, backup
  and restore, and the Railway deployment with Chromium in its image.
- **M5**: the offline PWA and sync (a queued command written before a field was hidden is why D-036
  keeps the API accepting hidden fields). **M6**: subscriptions and READ_ONLY blocking of every
  export, which now includes the two asset reports.

## To resume

```bash
cd "D:/Projects/Inventory System"
git checkout m4a-fields-assets   # if it was kept rather than merged
pnpm install
pnpm --filter @raseed/api exec playwright-core install chromium   # the API prints PDFs
pnpm lint && pnpm typecheck && pnpm test     # expect the table above
```

If `prisma --version` fails with `E_CANNOT_RESOLVE_VERSION`, Windows Smart App Control has blocked
the engine binaries again (see the environment note above). Docker Postgres must be running
(`docker compose up -d`).

The working notes, with every task brief, report and review round, are git-ignored scratch, so
they are not part of the record: the rulings above are quoted in full here, and D-035 to D-038
carry the decisions.
