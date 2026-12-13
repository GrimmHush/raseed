-- M12 Task 6: one search folding rule, offline and online. raseed_search_fold is the SQL twin of searchFold in
-- packages/shared/src/search-fold.ts and does the same steps in the same order; both are driven through the one
-- fixture table packages/shared/src/search-fold.fixtures.ts (apps/api/test/catalog.e2e-spec.ts). Change one,
-- change both.
--
-- A pure function of its argument: no table, no companyId, nothing tenant-scoped. EXECUTE stays granted to
-- PUBLIC (the default), so raseed_app can call it from the catalog search.
--
-- Steps:
--   1. NFKC (presentation forms, lam-alef ligatures, full-width Latin, digits and punctuation);
--   2. Arabic-Indic U+0660-0669 and Persian U+06F0-06F9 digits to Western, the Arabic decimal separator
--      U+066B to a point;
--   3. lower case;
--   4. tatweel U+0640 and the diacritics U+064B-065F, U+0670, U+06D6-06ED removed;
--   5. alef forms U+0622 U+0623 U+0625 U+0671 to alef U+0627, ta marbuta U+0629 to ha U+0647,
--      ya forms U+0649 U+0626 U+06CC to ya U+064A, U+0624 to waw U+0648, Persian kaf U+06A9 to kaf U+0643,
--      and hamza U+0621 removed (translate drops a character with no counterpart in the target);
--   6. trimmed of the characters JavaScript's String.prototype.trim removes.
CREATE OR REPLACE FUNCTION raseed_search_fold(input text) RETURNS text
  LANGUAGE sql
  IMMUTABLE
  PARALLEL SAFE
  AS $$
    SELECT btrim(
      translate(
        regexp_replace(
          lower(
            translate(
              normalize(input, NFKC),
              U&'\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9\066B',
              '01234567890123456789.'
            )
          ),
          U&'[\0640\064B-\065F\0670\06D6-\06ED]', '', 'g'
        ),
        U&'\0622\0623\0625\0671\0629\0649\0626\06CC\0624\06A9\0621',
        U&'\0627\0627\0627\0627\0647\064A\064A\064A\0648\0643'
      ),
      U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'
    )
  $$;
