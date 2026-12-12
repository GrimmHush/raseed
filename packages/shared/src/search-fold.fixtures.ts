/**
 * Input → folded output, for `searchFold` and its SQL twin `raseed_search_fold`. The shared unit test and the API
 * e2e drive this one table through both, so the offline and online searches cannot drift apart. Escapes are used
 * where a glyph would be invisible or easy to mistype.
 */
export const SEARCH_FOLD_PAIRS: readonly (readonly [input: string, folded: string])[] = [
  // Harakat (fatha, sukun, kasra) and an alef with hamza below.
  ['إِسْمَنْت', 'اسمنت'],
  // Shadda.
  ['حدّاد', 'حداد'],
  // Tatweel.
  ['حديـــد', 'حديد'],
  // Superscript alef (U+0670), wavy hamza below (U+065F, the top of the harakat range), Quranic marks U+06D6 and U+06ED.
  ['هٰذا', 'هذا'],
  ['اٟ', 'ا'],
  ['قلۖ', 'قل'],
  ['مۭ', 'م'],
  // Alef forms: أ إ آ ٱ.
  ['أإآٱ', 'اااا'],
  // Alef followed by a combining hamza above composes under NFKC to أ, then folds to ا.
  ['أ', 'ا'],
  // Ya forms: ى, ئ and Persian ی.
  ['أرضى', 'ارضي'],
  ['بيئة', 'بييه'],
  // Ta marbuta.
  ['مدرسة', 'مدرسه'],
  // Waw with hamza.
  ['مؤشر', 'موشر'],
  // Persian kaf and Persian ya.
  ['کیس', 'كيس'],
  // A standalone hamza is dropped.
  ['جزء', 'جز'],
  // Latin case.
  ['Portland CEMENT', 'portland cement'],
  // Arabic-Indic and Persian digits; the Arabic decimal separator.
  ['بلاط ٦٠×٦٠', 'بلاط 60×60'],
  ['۱۲۳', '123'],
  ['٢٫٥', '2.5'],
  // NFKC: the lam-alef ligature (U+FEFB), full-width Latin, digits and a full-width percent sign.
  ['ﻻ', 'لا'],
  ['ＡＢＣ－１', 'abc-1'],
  ['５０％', '50%'],
  // LIKE metacharacters pass through untouched; escaping them is the caller's job.
  ['A_1', 'a_1'],
  ['Cut\\Fill', 'cut\\fill'],
  // Surrounding whitespace, including a tab, a newline, a no-break space and an ideographic space.
  ['  \tاسمنت\n ', 'اسمنت'],
  [' x y　', 'x y'],
  // Folds to nothing.
  ['ـ', ''],
];
