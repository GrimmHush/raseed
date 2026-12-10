# 06 Internationalization and RTL

Arabic (`ar`, RTL) and English (`en`, LTR), switchable per user.

## Foundations [v1]
- [ ] `<html lang dir>` set from the user's locale on load and on switch, before first paint
- [ ] All user-facing strings in translation files from day one; lint rule or test fails on hardcoded JSX strings
- [ ] Translation keys namespaced by feature; no concatenated sentences
- [ ] ICU message format for plurals (Arabic has six plural forms: zero, one, two, few, many, other)
- [ ] Interpolation used for variables, never string concatenation
- [ ] Missing key detection in CI (both catalogs have identical key sets)
- [ ] Language switcher labels each language in its own script ("English", "العربية")
- [ ] Locale persisted on the user and applied on every device

## RTL layout
- [ ] Tailwind logical utilities only (`ms/me/ps/pe/start/end/text-start`); lint or grep check for `ml-/mr-/pl-/pr-/left-/right-/text-left/text-right`
- [ ] Directional icons (arrows, chevrons, back) mirror in RTL; non-directional icons (search, check, clock) do not
- [ ] Tables, charts axes, timelines, steppers, and progress bars mirror correctly
- [ ] Number columns align to the end in both directions
- [ ] Drawer and sidebar open from the correct side
- [ ] Toasts and popovers position correctly in RTL
- [ ] Animations with horizontal direction respect `dir`

## Mixed-direction text (bidi)
- [ ] Item codes, document numbers, phone numbers, and emails wrapped in `<bdi>` or `dir="ltr"` spans inside Arabic text
- [ ] Mixed Arabic/English item names render in the correct order
- [ ] Inputs for codes, emails, phone numbers use `dir="ltr"`; free-text inputs use `dir="auto"`
- [ ] Search matches Arabic with and without diacritics, and normalizes alef/ya/ta marbuta variants

## Numbers, money, dates
- [ ] Western digits (0-9) in both languages, as specified, via `Intl.NumberFormat` with `numberingSystem: 'latn'`
- [ ] Thousands separators and decimals consistent
- [ ] Currency label "KES" / "شلن" from translations, placement correct in each direction
- [x] Currency set per company (KES, EGP, TRY, USD) for markets beyond Kenya: labels such as «سعر الوحدة (شلن)» are built from the company currency, never a fixed "شلن"; the same in PDFs, Excel exports and import templates; no exchange-rate conversion inside a company *(added 2026-12-10, partner feedback)*
  - M8 evidence (`d8b0623`, `d8e08d8`, `50b5481`, D-073): `companies.currency` with a CHECK. Labels interpolate `{{currency}}`. The PDF header carries «العملة: …» and every Excel sheet a currency line. Import templates carry no currency word. No conversion; locked after the first movement (`CURRENCY_LOCKED`). Tests: `test/company.e2e-spec.ts`, `excel.renderer.test.ts`, browser `m8-partner-feedback.spec.ts` (d).
- [x] Company timezone selectable (Africa/Cairo, Europe/Istanbul, ...) for companies outside Kenya *(added 2026-12-10, partner feedback)*
  - Evidence: already in place before M8 (D-024). Company settings accept any IANA name, validated by `isValidTimeZone` (`packages/shared/src/schemas/m3a.ts`, test "updateCompanySchema refuses an unknown timezone"). The manual now names Africa/Cairo and Europe/Istanbul.
- [ ] Dates via `Intl.DateTimeFormat`; Gregorian calendar in both languages
- [ ] Timezone: all business dates stored and displayed in the company timezone (Africa/Nairobi default), never the browser's

## Content
- [ ] Item names show `nameAr` in Arabic UI with `nameEn` fallback, and vice versa
- [ ] API error codes translated on the client; no English error text from the server shown to users
- [ ] Emails and notifications sent in the recipient's language
- [ ] Arabic copy written by a native speaker (business partner reviews), not machine-translated without review
- [ ] Domain terms consistent in Arabic across the app (glossary in `docs/glossary-ar-en.md`)
- [x] One term per concept, in the app and the manual: «المؤسسات» (not «المؤسسية») for the Enterprise plan; «قيد الشحن» (not «قيد النقل») for in-transit, including the stray «قيد النقل» in `locales/ar` *(added 2026-12-10, partner feedback)*
  - M8 evidence (`0dc90a4`): `apps/web/src/locales/locales.test.ts` "uses one Arabic term per concept" bans «المؤسسية» and «قيد النقل» in every `ar/*.json`. The API report labels were fixed too, and the manual was updated (Task 14). `check-labels` finds 0 missing.

## Typography
- [ ] Arabic font (IBM Plex Sans Arabic or Noto Sans/Naskh Arabic) paired with the Latin font
- [ ] Arabic text slightly larger and with more line height than Latin
- [ ] No letter-spacing or uppercase transforms on Arabic

## Exports
- [ ] PDFs rendered right-to-left in Arabic with correct shaping (Chromium HTML to PDF)
- [ ] User-manual PDF: no broken or missing Arabic glyphs on the cover and table of contents (font embedding and RTL shaping checked on every page) *(added 2026-12-10, partner feedback)*
  - M8 evidence (Task 14): the defect was not reproduced. Pages 1–2 are clean in Chromium (pdfium) and Firefox (pdf.js). Every cover and TOC glyph comes from the embedded IBM Plex Sans Arabic, with no system fallback (Chromium `CSS.getPlatformFontsForNode`, now enforced by `render-manual.mjs`), and the fonts are embedded as CIDFontType2 subsets. Hardened with `font-synthesis: none` and no `opacity` on cover text. Still open: the partner to name the viewer or device that showed the problem.
- [ ] Excel exports set sheet direction RTL for Arabic and use localized headers
- [ ] Import templates bilingual (AR + EN headers)

## Verify before done
- [ ] Screenshot every screen in Arabic and English at 360px and 1440px
- [ ] Grep for physical direction utilities; report count (target zero)
- [ ] Translation key parity check output
- [ ] Generate one PDF and one Excel export per report in Arabic; attach
- [ ] Plural test: Arabic strings for 0, 1, 2, 3, 11, 100 items render correctly
