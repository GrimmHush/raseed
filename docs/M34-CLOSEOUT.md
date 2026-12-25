# M34 close-out: clear messages and trustworthy entries

**In plain words.** The red bar and the other strips across the screens are gone. A project cannot return more than it
issued. Receipts carry the supplier and the delivery note number. When something cannot be saved, the reason is beside the button.

- **Plan:** `docs/superpowers/plans/2026-12-25-m34-clear-messages.md`. **Decision:** D-217.
- **Branch:** `feat/m34-clear-messages`. No migration. API: a stricter return check, the days of an import in its `summary`,
  `supplier` and `docNo` on an edit request's movement.

## Delivered

| Part | Where | Checked by |
|---|---|---|
| Alerts number instead of the strip | `AlertWatch.tsx`, `AppNav.tsx`, `BottomNav.tsx` | `AlertWatch.test.tsx`, `AppNav.test.tsx`, `m3a-flow.spec.ts` |
| Notices as cards | `ui/Notice.tsx` and the six notices | their tests, `contrast.test.ts` |
| Install in the account menu | `AccountMenu.tsx`, `installStore.ts` | `AccountMenu.test.tsx`, `a11y.spec.ts` |
| Return limit | `movements.service.ts` `assertReturnable` | `returns-adjustments.e2e-spec.ts`, `sync.e2e-spec.ts` |
| Refusal beside the button; a refused void says why | `MovementEntry.tsx`, `TransferNew.tsx`, `ItemForm.tsx`, `VoidDialog.tsx` | `MovementEntry.test.tsx`, `VoidDialog.test.tsx` |
| Supplier and delivery note | `SupplierFields.tsx`, `movementBody.ts`, `CardTable.tsx`, `EditRequests.tsx` | their tests |
| Days in an import's preview | `ledger-import.ts` `daysOf`, `ImportPreview.tsx` | `imports-ledger.e2e-spec.ts`, `ImportPreview.test.tsx` |
| Arabic dates; the project on a phone's item card | `ui/table.ts`, `Alerts.tsx`, `EditRequests.tsx`, `CardTable.tsx` | every menu page measured in Chromium, computer and phone |

## Step 2: the storekeeper (D-218, branch `feat/m34-storekeeper`)

| Part | Where | Checked by |
|---|---|---|
| Price alerts only to those who may price | `alerts.service.ts` | `alerts.e2e-spec.ts` |
| Change requested on the card; no second request | `item-card.service.ts`, `CardTable.tsx` | `edit-requests.e2e-spec.ts`, `CardTable.test.tsx` |
| Rejection with a reason; the requester sees values, decider and reason | `RejectRequestDialog.tsx`, `EditRequests.tsx` | `EditRequests.test.tsx` |
| "Needs a connection" on opening a screen offline | `RequireAuth.tsx` | `RequireAuth.test.tsx` |
| A queued entry keeps its item's name | `offline/db.ts`, `SyncIssues.tsx` | `SyncIssues.test.tsx` |
| Inactive item said on picking it | `MovementEntry.tsx` | `MovementEntry.test.tsx` |

If the reason should be the server's rule too: one schema in `edit-request.ts`, once no old version is in use.

## Step 2, addition: answers come to the storekeeper (D-219, branch `feat/m34-request-notices`)

A decided request raises an alert and a card on every screen for its requester, until the request has been shown to them.
One migration (`20261225120000_m34_request_decision_seen`, one nullable column). In the app only: no email, no push.

## Step 3: the billing page (D-220, branch `feat/m34-billing`)

One summary at the top, projects and seats together, one payment list, purchases in dialogs, cancelling as a quiet link. No API
change. Then the card's brand and last four digits (D-221, branch `feat/m34-card-digits`; one migration, two nullable columns).

## Step 4: the rest of the list (D-222, branch `feat/m34-rest`)

| Part | Where | Checked by |
|---|---|---|
| Item card newest first, its name as the title, reasons | `item-card.service.ts`, `ItemCard.tsx`, `CardTable.tsx`, `item-card.view.ts` | `item-card.e2e-spec.ts`, `xlsx-formula-injection.test.ts` |
| Blank value for stock without a price | `reports.service.ts` | `reports.e2e-spec.ts` |
| Prices entered on the alerts page | `Alerts.tsx` | `Alerts.test.tsx` |
| Direction must be chosen | `AdjustmentFields.tsx`, `movementBody.ts` | `MovementEntry.test.tsx`, `movementBody.test.ts` |
| Company name, timezone list, locked currency | `CompanySettings.tsx`, `company.service.ts` | `CompanySettings.test.tsx`, `company.e2e-spec.ts` |
| Custom field key made from the label | `CustomFieldsSettings.tsx` | `CustomFieldsSettings.test.tsx` |
| Audit log time and list | `AuditLog.tsx` | `AuditLog.test.tsx` |
| Page not found, fixed top bar, one edge | `NotFound.tsx`, `AppShell.tsx`, `Page.tsx` | `App.test.tsx`, `Page.test.tsx`, `visual.spec.ts` |
| Reports as cards on a phone | `Reports.tsx` | `Reports.test.tsx`, `a11y.spec.ts` |
| Problem report form; one kind of dialog | `SupportDialog.tsx`, `TransferDetail.tsx`, `CustomFieldsSettings.tsx` | `SupportDialog.test.tsx` |

No migration.

## Rulings, and what each costs if wrong

1. **The return limit holds for a stores manager too.** Older material comes back as an adjustment. If wrong: one condition in
   `assertReturnable`.
2. **Prices still to enter raise no number.** They stay on the alerts page and in the dashboard's total. If wrong: `badgeCount`.
3. **Nothing asks anyone to install the app.** If wrong: a line in the setup checklist would be the place.
4. **The supplier is free text,** not a list. If wrong: suggestions from earlier receipts.
5. **An import may still hold more returns than issues.** It records history. If wrong: a warning in the preview.

## Left for the next steps

New pictures for the role guides (`e2e/capture-role-guides.ts`): the item card in them has the old title and order.

## Questions for the client

None new.
