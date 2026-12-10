# 14 Imports, Exports, and Reports

## Import templates
- [ ] Templates for items, opening balances, historical movements, assets, plan lines
- [ ] Each template: bilingual headers, example row, "how to fill" sheet, data validation dropdowns for enums and units
- [ ] Template version embedded; old template versions rejected with a clear message

## Import processing [v1 for pilot]
- [ ] Upload size and row limits (checklist 10)
- [ ] Parsing in a background job with progress shown
- [ ] Every row validated; errors reported per row and column with a translated reason
- [ ] Date parsing accepts the formats in the spec and flags ambiguous or invalid values (e.g. `21/8//26`, `RETURN`) instead of guessing
- [ ] Ambiguous day/month order detected and requires the user to choose the file's format
- [ ] Unknown item codes, duplicates, missing quantities, and resulting negative balances reported
- [ ] Preview before commit, with counts of rows to create
- [ ] Commit in one transaction (all or nothing)
- [ ] Import report saved and downloadable
- [ ] Imported movements tagged with the import job ID; an import can be fully reversed by voiding its movements **[owner: allow reversal?]**
- [ ] Mapping step for free-text values (transfer item names, element names) with saved mappings reused next time

## Pilot migration
- [ ] `migrate-pilot.ts` repeatable and idempotent; runs against a staging tenant first
- [ ] Data quality report produced for the client before import
- [ ] Post-migration reconciliation: totals per project match the source workbooks (or differences explained)

## Exports
- [ ] Every report exportable to PDF and Excel (blocked in READ_ONLY)
- [ ] Exports generated asynchronously for large data, with notification and download link
- [ ] Download links signed, short-lived, and authorized
- [ ] Formula injection protection (checklist 10)
- [ ] Excel numbers exported as numbers (not text) with correct number formats; dates as real dates
- [ ] Export filenames meaningful and safe (`stock-on-hand_OSTREA_2026-12-07.xlsx`)
- [ ] Export events audited

## PDF reports
- [ ] HTML templates rendered with Chromium (correct Arabic shaping and RTL)
- [ ] Company name, report name, filters, generation date, and generated-by on every PDF
- [ ] Page numbers, repeated table headers across pages, no rows split awkwardly
- [ ] Provisional values (price pending) marked
- [ ] A4 default, landscape for wide tables

## Reports
- [ ] Every report defines its exact calculation in `docs/reports.md` (inputs, filters, formula)
- [ ] Every report figure reconciles with the item card for the same scope
- [ ] Reports respect role scope (storekeeper only sees own project)
- [ ] Large reports paginated in UI and computed with SQL aggregates
- [ ] Report filters reflected in the URL so a report can be shared within the company

## Verify before done
- [ ] Pilot workbooks imported through the templates into staging; import report and reconciliation attached
- [ ] Import with deliberately broken rows; screenshot of row-level errors in Arabic and English
- [ ] Every report exported to PDF and Excel in both languages; attached
- [ ] Spot check: three report numbers traced to item card values
