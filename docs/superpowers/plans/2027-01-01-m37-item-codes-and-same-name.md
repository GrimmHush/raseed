# M37: automatic item codes, and a warning for a name already in use

From the partner's questions and the owner's answer of 2027-01-01. One pull request (`feat/item-codes-and-same-name`). Rulings: D-235.

1. **Same name.** Adding or renaming an item whose name another item has shows that item, and the save can go on. The Excel import warns the same way.
2. **Automatic codes, by choice.** A company setting, off by default. On: the code is filled in from the category, and a blank code in an
   Excel file is given one. Off: nothing changes, and **Suggest a code** on a new item gives one code when asked.
3. **Codes that make sense.** `ItemCoder` (`apps/api/src/catalog/item-codes.ts`): carry on the category's own numbering, else letters from
   the category's name and a number. Pure, with unit tests; the form and the import share it.
4. Help in both languages, API changelog, new pictures of the two changed screens from CI.
