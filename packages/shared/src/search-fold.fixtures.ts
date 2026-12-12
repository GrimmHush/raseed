/**
 * Input → folded output, for `searchFold` and its SQL twin `raseed_search_fold`. The shared unit test and the API
 * e2e drive this one table through both, so the offline and online searches cannot drift apart. Escapes are used
 * where a glyph would be invisible or easy to mistype.
 */
export const SEARCH_FOLD_PAIRS: readonly (readonly [input: string, folded: string])[] = [
  // Harakat (fatha, sukun, kasra) and an alef with hamza below.
  ['إِسْمَنْت', 'اسمنت'],
  // Fathatan (U+064B, the bottom of the harakat range).
  ['شكرا\u064B', 'شكرا'],
  // Shadda.
  ['حدّاد', 'حداد'],
  // Tatweel.
  ['حديـــد', 'حديد'],
  // Superscript alef (U+0670), wavy hamza below (U+065F, the top of the harakat range), Quranic marks U+06D6 and U+06ED.
  ['ه\u0670ذا', 'هذا'],
  ['ا\u065F', 'ا'],
  ['قل\u06D6', 'قل'],
  ['م\u06ED', 'م'],
  // Alef forms: أ إ آ ٱ.
  ['أإآٱ', 'اااا'],
  // Alef followed by a combining hamza above composes under NFKC to أ, then folds to ا.
  ['ا\u0654', 'ا'],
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
  // Non-ASCII Latin case. SQL lower() folds by the database's ctype: under C or POSIX it folds ASCII only, and this
  // pair fails online while it passes offline (the R20 release check).
  ['ÉCLAIR Ş', 'éclair ş'],
  // Arabic-Indic and Persian digits; the Arabic decimal separator.
  ['بلاط ٦٠×٦٠', 'بلاط 60×60'],
  ['۱۲۳', '123'],
  ['٢٫٥', '2.5'],
  // Every digit of both ranges and the separator alone, so each entry of the SQL translate table is pinned.
  ['\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669', '0123456789'],
  ['\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9', '0123456789'],
  ['\u066B', '.'],
  // NFKC: the lam-alef ligature (U+FEFB), full-width Latin, digits and a full-width percent sign.
  ['\uFEFB', 'لا'],
  ['ＡＢＣ－１', 'abc-1'],
  ['５０％', '50%'],
  // LIKE metacharacters pass through untouched; escaping them is the caller's job.
  ['A_1', 'a_1'],
  ['Cut\\Fill', 'cut\\fill'],
  // Surrounding whitespace, including a tab and a newline.
  ['  \tاسمنت\n ', 'اسمنت'],
  // NFKC maps a no-break space (U+00A0) and an ideographic space (U+3000), like the other compatibility spaces, to
  // U+0020 before the trim, so their btrim entries are a backstop. U+FEFF, U+2028, U+2029, U+1680 and the C0
  // controls survive NFKC: they reach btrim, which must remove them as JavaScript's trim does.
  ['\u00A0x y\u3000', 'x y'],
  ['\u00A0\u3000x\u3000\u00A0', 'x'],
  ['\uFEFFx\uFEFF', 'x'],
  ['\u2028x\u2028', 'x'],
  ['\u2029\u1680\u000B\u000C\u000Dx\u000D\u000C\u000B\u1680\u2029', 'x'],
  // Folds to nothing.
  ['ـ', ''],
];
