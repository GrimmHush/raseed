# Importing from Excel

The [import centre](/imports) brings your data in from Excel files, so you do not type it by hand. Only a stores manager can import, and only a stores manager can undo an import. Management can read the step-by-step [import guide](/imports/guide) but has no import screen.

# What you can import

Choose **What to import**:

- **Items**
- **Opening balances**
- **Historical movements**
- **Assets**
- **Plan lines**

Opening balances, historical movements and plan lines belong to one project, so you choose the project too. Items are found by their code, so import in this order: items first, then balances, movements and plan lines.

# The steps

1. Press **Download template** for the kind you chose. Its first row names every column in Arabic and English, and a star marks the required ones.
2. Fill one row per item or movement, starting under the grey example row, which is never imported. Your company's custom fields are added to the template as extra columns.
3. Choose your file and press **Upload**. It is checked row by row, and nothing is saved yet. A file can have at most 5,000 rows and be 5 MB.
4. Read the preview. It counts the rows, errors and warnings, and lists each issue beside its row and column. Press **Download issue report** to get your file back with an Issues column, fix the errors and upload it again.
5. If some items go below zero in their history, tick the box that says you have seen them. Then press **Confirm import**.

Nothing is saved until you confirm. After that the whole file is saved, or none of it if anything fails. Dates are read day first, formulas are refused, and uploading data that was already imported is refused. The guide explains each rule, and lists every column of every template.

# Items without codes

Turn on automatic codes first: a stores manager ticks **Automatic codes for new items** on the **Add item** screen, or management turns on **Automatic item codes** in [Company settings](/settings/company). Then leave the code blank and each item gets one from its category when you confirm. You then find the codes on [Items](/items), and need them for opening balances and the other files. A warning tells you when a name is already used by another item.

# Past imports

Every import stays on the import centre under **Past imports**, with its file, project, status and the person who uploaded it. The status is Has errors, Ready to confirm, Imported or Undone.

# Undoing an import

A stores manager can choose **Undo import** on an imported file for 7 days after it was confirmed, and must give a reason. What happens depends on the kind:

- **Items**: the items it added are deleted, with the categories it created. If any item has been used since, nothing is deleted, and you can deactivate the imported items instead.
- **Opening balances** and **historical movements**: each row is voided, and the voids stay on the item card.
- **Assets** and **plan lines**: the ones it added are deleted. An asset that has been assigned blocks the undo.

An undo is refused if it would do harm, and the screen says why. For example, stock the import received has since been issued, a price has been entered on an imported receipt, an imported item was edited, or an edit request is waiting on an imported row. After 7 days an import cannot be undone: correct what is wrong with a new file or by hand.

See also [Getting started](/help/getting-started).
