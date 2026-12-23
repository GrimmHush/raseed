# 06 Internationalization and RTL

Arabic (`ar`, RTL) and English (`en`, LTR), switchable per user.

*M13 (2026-12-13, branch `m13-checklists-04-07`, record in `docs/M13-CLOSEOUT.md`): each done item carries a one-line evidence pointer. **[owner]** items need the partner or the owner. Items marked "(audit-06)" were found already done when the code was read for the M13 audit (`.superpowers/sdd/2026-12-13-m13-checklists-04-07/audit-06.md`); the file named is where to look. The Arabic wording written in M13 is the agent's, and a native read is owed.*

## Foundations [v1]
- [x] `<html lang dir>` set from the user's locale on load and on switch, before first paint
  - Evidence (audit-06): `apps/web/public/locale-boot.js`, a blocking classic script that sets `lang` and `dir` before paint (the key is pinned by a test); the browser suite asserts `<html dir>`.
- [x] All user-facing strings in translation files from day one; lint rule or test fails on hardcoded JSX strings
  - Evidence (`c5566d0`, `59c6f3e`): `react/jsx-no-literals` for `apps/web/src/**/*.tsx` (tests excluded) in `apps/web/eslint.config.mjs` (since M18, D-164; it was `apps/web/.eslintrc.cjs`), part of root `pnpm lint`. A planted `<p>Hello</p>` failed it. 45 existing hits were all punctuation. Limit: `:` is allow-listed, so a JSX label split from its value by a literal colon passes (close-out, known gaps), and a template string is invisible to the rule.
- [x] Translation keys namespaced by feature; no concatenated sentences
  - **M19 evidence (D-184): ticked Amended.** The label:value colon sites are label/value pairs, not concatenated sentences (a whole translated label, a colon, an isolated value); the audited concatenations are fixed. Earlier note: namespaced, yes. The audited concatenations are fixed (`c5566d0`, `59c6f3e`: Alerts, SyncIssues, ItemCard, AssetDialogs, and the `→` between projects). About 18 more label:value splits outside the audit list (the Task 9 review's count) remain behind the `:` allow-list (`CompanyDetail.tsx` 332-339, `AssetDetail.tsx`, `EditRequests.tsx`, `Billing.tsx` 329, `CardTable.tsx`, `CustomFieldInputs.tsx`, `AppShell.tsx`); see the close-out.
- [x] ICU message format for plurals (Arabic has six plural forms: zero, one, two, few, many, other)
  - **M19 evidence (D-184):** `billing:downgrade.projectsCount`, `auth:verifyEmail.done`, `auth:verifyBanner.available/availableNoDate/readOnly` and `common:dashboard.moversCaption` are six-form Arabic plurals with a numeric `count` (callers `Billing.tsx`, `VerificationBanner.tsx`, `VerifyEmail.tsx`, `Dashboard.tsx`); `locales.test.ts` "checklist 06: count strings are plurals" and "the trial-days and mover-days strings take the Arabic form for 1, 2, 3, 11, 12, 30 and 90 days". The Arabic wording awaits a native read (D-029). Earlier note: done for the five audited count strings plus `assets:assign.insufficient` (`c5566d0`), with i18next suffix plurals (not ICU syntax). Two count strings are still not plurals: `auth.json` «لمدة {{days}} أيام» (the trial, four keys) and `billing downgrade.projectsCount` (close-out, known gaps).
- [x] Interpolation used for variables, never string concatenation
  - **M19 evidence (D-184): ticked Amended**, the same ruling as the namespacing line. Earlier note: same as above: the audited sites are fixed; the ~18 colon splits and any template string `${t(x)}: ${v}` are not covered by the guard.
- [x] Missing key detection in CI (both catalogs have identical key sets)
  - Evidence (`c5566d0`): `apps/web/src/locales/locales.test.ts`; its `pairs` now include `reports` and `platform` (the platform English file had carried Arabic plural forms, fixed).
- [x] Language switcher labels each language in its own script ("English", "العربية")
  - Evidence (audit-06): `apps/web/src/components/LanguageToggle.tsx`; `language.en` and `language.ar` in `locales/en/common.json`.
- [x] Locale persisted on the user and applied on every device
  - Evidence (audit-06): `PATCH /me/locale` (`apps/api/src/me/`) stores `users.locale`; the web applies it at sign-in.

## RTL layout
- [x] Tailwind logical utilities only (`ms/me/ps/pe/start/end/text-start`); lint or grep check for `ml-/mr-/pl-/pr-/left-/right-/text-left/text-right`
  - Evidence: `scripts/check-logical-css.mjs` in root `pnpm lint` (`lint:rtl`, with `check-logical-css.test.mjs`). Exit 0 at the end of M13.
- [x] Directional icons (arrows, chevrons, back) mirror in RTL; non-directional icons (search, check, clock) do not
  - Evidence (`c5566d0`): `Undo2` and `Redo2` in `MovementTypeBadge` carry `rtl:-scale-x-100`, and only the RETURN_FROM_SITE and RETURN_TO_SUPPLIER icons do (`MovementTypeBadge.test.tsx`). Other directional icons were fine when the audit read the code.
- [x] Tables, charts axes, timelines, steppers, and progress bars mirror correctly
  - Evidence (audit-06): charts mirror; M12 added a data table behind the bar chart. Not re-verified by eye in M13.
- [x] Number columns align to the end in both directions
  - Evidence: M12 (end-aligned ledger figures); M13 `c5566d0` gave the platform money cells (open invoices, invoice and payment amounts) `text-end` in header and cell (`PlatformApp.test.tsx`).
- [x] Drawer and sidebar open from the correct side
  - Evidence (audit-06): `apps/web/src/components/shell/MobileDrawer.tsx` uses logical placement; the a11y e2e scans the drawer in both languages.
- [x] Toasts and popovers position correctly in RTL
  - N/A: Raseed has no toast or popover component (toasts are deferred, M12 close-out).
- [x] Animations with horizontal direction respect `dir`
  - Not checked in M13.
  - 2026-12-18 audit: N/A today, nothing to respect: `apps/web/src` has no translate, slide or keyframe animation (only colour `transition` utilities and `motion-safe:animate-pulse` on `PageSkeleton`), and `index.css` disables all motion under `prefers-reduced-motion`. Apply if a sliding drawer or panel is added.
  - *2026-12-22 audit: still true after M22 to M26 (no `translate-x`, slide or keyframe animation in `apps/web/src`; only `motion-safe:animate-pulse` skeletons), but an audit's N/A is not a D-entry (D-190). To build (S): a guard test that fails on a horizontal animation without an `rtl:` variant, or a D-entry ruling the line N/A (`00-AUDIT-2026-12-22.md`).*
  - *2026-12-23 M28 (D-206): closed by a guard: `pnpm lint:rtl` fails on motion along X (`scripts/check-logical-css.mjs`). Nothing in the app moves that way today.*

## Mixed-direction text (bidi)
- [x] Item codes, document numbers, phone numbers, and emails wrapped in `<bdi>` or `dir="ltr"` spans inside Arabic text
  - Evidence (audit-06, `c5566d0`): `<bdi>` is used widely (`components/isolateName.tsx`, `CardTable.tsx`); `c5566d0` generalised it (`isolateValues`) so each value in the SyncIssues card and copied summary sits in its own `<bdi>`, quantities and dates `dir="ltr"` (`SyncIssues.test.tsx`).
- [x] Mixed Arabic/English item names render in the correct order
  - Evidence (audit-06): `apps/web/src/components/itemName.ts` (`displayName`) and `<bdi>` around names.
- [x] Inputs for codes, emails, phone numbers use `dir="ltr"`; free-text inputs use `dir="auto"`
  - Evidence (`c5566d0`, `59c6f3e`): `apps/web/src/components/ui/Input.tsx` is `dir="ltr"` for the `ltr` prop, `type=number` and `inputMode` `decimal` or `numeric`, and `dir="auto"` otherwise (`Input.test.tsx`: three tests); the custom-field options textarea got `dir="auto"` (`59c6f3e`). Raw `<input>`s outside `Input` are checkboxes, radios and a file input.
- [x] Search matches Arabic with and without diacritics, and normalizes alef/ya/ta marbuta variants
  - Evidence: M12 (`f4a7f25`, `c12ae0b`, D-099): one fold shared by the offline picker and the SQL catalog search, pinned by a fixture table.

## Numbers, money, dates
- [x] Western digits (0-9) in both languages, as specified, via `Intl.NumberFormat` with `numberingSystem: 'latn'`
  - Evidence: `packages/shared/src/format.ts`; the generic plural test also asserts Western digits and no Eastern ones for every plural form (`locales.test.ts`, `c5566d0`); the new relative time and timestamps use `numberingSystem: 'latn'` (`components/relativeTime.ts`, `16484c2`).
- [x] Thousands separators and decimals consistent
  - Not checked in M13.
  - 2026-12-18 audit: `packages/shared/src/format.test.ts`: `formatMoney` gives `123,000.00` in both `ar` and `en`, 2 places half-up; `formatQty` up to 3 places without trailing zeros; no Eastern digits; one `Intl.NumberFormat` with Latin digits in `format.ts`; `pnpm lint:tokens` bans formatting elsewhere.
- [x] Currency label "KES" / "شلن" from translations, placement correct in each direction
  - Not checked in M13 (the per-company currency work is below).
  - *2026-12-18 M22 (D-191): `StatTile` takes a `unit` rendered as a `<bdi>` after the figure in both directions (`StatTile.test.tsx`, `Dashboard.test.tsx`: `shows the currency label after the value in Arabic`); the Dashboard's stock-value and in-transit tiles and each project value carry the company currency, and the Reports money column headers read `label (CUR)` with the currency in a `<bdi>`. Tests use a USD company so a hard-coded `KES` fails (`Dashboard.test.tsx`, `Reports.test.tsx`). No screenshot of placement was taken (M25).*
  - 2026-12-18 audit: PARTIAL: labels come from translations (`common:currency.*`: KES / شلن, EGP / جنيه and so on), joined through `{{currency}}` (`PriceEntry.tsx`, `MovementEntry.tsx`, `ItemCard.tsx`); `ItemCard.test.tsx` checks the company currency and the KES fallback. No test or screenshot checks placement in RTL.
- [x] Currency set per company (KES, EGP, TRY, USD) for markets beyond Kenya: labels such as «سعر الوحدة (شلن)» are built from the company currency, never a fixed "شلن"; the same in PDFs, Excel exports and import templates; no exchange-rate conversion inside a company *(added 2026-12-10, partner feedback)*
  - M8 evidence (`d8b0623`, `d8e08d8`, `50b5481`, D-073): `companies.currency` with a CHECK. Labels interpolate `{{currency}}`. The PDF header carries «العملة: …» and every Excel sheet a currency line. Import templates carry no currency word. No conversion; locked after the first movement (`CURRENCY_LOCKED`). Tests: `test/company.e2e-spec.ts`, `excel.renderer.test.ts`, browser `m8-partner-feedback.spec.ts` (d).
- [x] Company timezone selectable (Africa/Cairo, Europe/Istanbul, ...) for companies outside Kenya *(added 2026-12-10, partner feedback)*
  - Evidence: already in place before M8 (D-024). Company settings accept any IANA name, validated by `isValidTimeZone` (`packages/shared/src/schemas/m3a.ts`, test "updateCompanySchema refuses an unknown timezone"). The manual now names Africa/Cairo and Europe/Istanbul.
- [x] Dates via `Intl.DateTimeFormat`; Gregorian calendar in both languages
  - Evidence (audit-06): `packages/shared/src/time.ts`; M13 adds `Intl.DateTimeFormat` with `numberingSystem: 'latn'` in `components/relativeTime.ts`.
- [x] Timezone: all business dates stored and displayed in the company timezone (Africa/Nairobi default), never the browser's
  - Evidence (audit-06, `16484c2`): `packages/shared/src/time.ts`; the "last refreshed" time on `/sync` is shown in the company zone (`SyncIssues.test.tsx`, process zone UTC, company zone Nairobi). The platform console uses the browser's zone on purpose.

## Content
- [x] Item names show `nameAr` in Arabic UI with `nameEn` fallback, and vice versa
  - Evidence (audit-06): `apps/web/src/components/itemName.ts` (`displayName`).
- [x] API error codes translated on the client; no English error text from the server shown to users
  - Evidence (audit-06): `forCode` in `packages/shared/src/errors.ts` with `locales/{en,ar}/errors.json`; `docs/ERROR-CODES.md` has a staleness test (M12). M13 added no code.
- [x] Emails and notifications sent in the recipient's language
  - Evidence (audit-06): `apps/api/src/email/templates.ts` (`langOf`, from `users.locale`).
- [ ] Arabic copy written by a native speaker (business partner reviews), not machine-translated without review **[owner]**
  - M13 added Arabic copy written by an agent (install banner and guide, update-required, offline status, last refreshed, quota, the facts labels, six-form plurals). Native read owed (audit gap 28), and of the new PDFs.
- [ ] Domain terms consistent in Arabic across the app (glossary in `docs/glossary-ar-en.md`)
  - **Deferred (M13 close-out):** the glossary needs the partner. The two fixed terms are below.
  - 2026-12-18 audit: PARTIAL: `docs/glossary-ar-en.md` exists (M18) but is a draft by an agent with several terms still marked "Inconsistent: pick one"; the partner read is owed (D-029).
- [x] One term per concept, in the app and the manual: «المؤسسات» (not «المؤسسية») for the Enterprise plan; «قيد الشحن» (not «قيد النقل») for in-transit, including the stray «قيد النقل» in `locales/ar` *(added 2026-12-10, partner feedback)*
  - M8 evidence (`0dc90a4`): `apps/web/src/locales/locales.test.ts` "uses one Arabic term per concept" bans «المؤسسية» and «قيد النقل» in every `ar/*.json`. The API report labels were fixed too, and the manual was updated (Task 14). `check-labels` finds 0 missing.

## Typography
- [x] Arabic font (IBM Plex Sans Arabic or Noto Sans/Naskh Arabic) paired with the Latin font
  - Evidence: `apps/web/tailwind.config.ts` (IBM Plex Sans, then IBM Plex Sans Arabic); per-subset woff2 files precached (M12, D-098).
- [ ] Arabic text slightly larger and with more line height than Latin
  - **Deferred (M13 close-out):** `:lang(ar)` size and line height reflows every route under the 320 px and text-spacing axe suites, and is a visual call for the partner.
- [x] No letter-spacing or uppercase transforms on Arabic
  - Evidence (audit-06): no uppercase or tracking utilities apply to Arabic text.

## Exports
- [x] PDFs rendered right-to-left in Arabic with correct shaping (Chromium HTML to PDF)
  - Evidence so far (`d7d08af`): every report's template HTML is `<html lang="ar" dir="rtl">` in Arabic (`apps/api/test/report-samples.e2e-spec.ts`), rendered through Chromium. **No one has opened the Arabic PDFs** in `out/reports-samples/ar/`; shaping is a human read (owed).
  - *2026-12-18 close-out: opened and checked (agent, visually, rendered page images): `out/reports-samples/ar/stock-on-hand.pdf` and `invoice.pdf` (rendered 2026-12-15) lay out right to left (columns start at the right, labels right-aligned), and the Arabic is joined and shaped, lam-alef ligature included (المخزون الحالي، الإجمالي، تاريخ الإصدار); digits and codes stay left to right inside the cells. The renderer (Chromium HTML to PDF, `pdf.renderer.ts`) has not changed since; later template changes (issuer line, VAT line) are content. Found: the PDF text layer extracts some lam-alef pairs in reverse (copy-paste gives األدىن), a known Chromium PDF quirk that affects copying, not reading. A native reader still owes the language (06:77).*
- [ ] User-manual PDF: no broken or missing Arabic glyphs on the cover and table of contents (font embedding and RTL shaping checked on every page) *(added 2026-12-10, partner feedback)*
  - M8 evidence (Task 14): the defect was not reproduced. Pages 1–2 are clean in Chromium (pdfium) and Firefox (pdf.js). Every cover and TOC glyph comes from the embedded IBM Plex Sans Arabic, with no system fallback (Chromium `CSS.getPlatformFontsForNode`, now enforced by `render-manual.mjs`), and the fonts are embedded as CIDFontType2 subsets. Hardened with `font-synthesis: none` and no `opacity` on cover text. Still open: the partner to name the viewer or device that showed the problem.
- [x] Excel exports set sheet direction RTL for Arabic and use localized headers
  - Evidence (`d7d08af`): `report-samples.e2e-spec.ts` asserts `views[0].rightToLeft === true` on every Arabic sheet and that each header equals the result's column label, is in `reportLabels('ar').columns` and holds Arabic letters (English control: not RTL). Mutation: forcing `rtl = false` in `excel.renderer.ts` fails it. Headers, direction and the template attribute only; data cells and footers are not asserted.
- [x] Import templates bilingual (AR + EN headers)
  - Evidence (audit-06): the shared import templates (`packages/shared/src/imports/`, `templates.test.ts`) carry both languages' headers.

## Verify before done
- [x] Screenshot every screen in Arabic and English at 360px and 1440px
  - M12's `pnpm screens:capture` takes 272 screens (`out/evidence/m12-screens/`); the 360 px and 1440 px matrix was not rerun for M13's new screens (install banner, guide).
  - 2026-12-18 audit: PARTIAL: `e2e/capture-screens.ts` covers 360x800 and 1440x900 in both languages but is not in CI and was not rerun after M13; M21 owes 390 px screenshots, en and ar, of six screens (`docs/M21-CLOSEOUT.md`, "Your actions" 1).
  - *2026-12-20 M25 (D-196): stays open. `e2e/visual.spec.ts` compares seven key screens (landing, login, signup, dashboard, items, movement entry, item card) in en and ar on every pull request, at the `mobile` project's 412 px (Pixel 7) and the `chromium` project's desktop size; that is not every screen, nor 360 and 1440 px. Checklist 18's visual-regression line carries it.*
  - *2026-12-22 audit: To build (M). Scope: run `e2e/capture-screens.ts` (360x800 and 1440x900, en and ar, every route including the M22 to M26 screens) in a CI job that uploads the images as an artifact, and link one run here (`00-AUDIT-2026-12-22.md`).*
  - *2026-12-23 M28 (D-206): closed. The `screens` workflow (`.github/workflows/screens.yml`) pictures every screen per role at 360x800 and 1440x900 in both languages and uploads them as the artifact `screens`.*
- [x] Grep for physical direction utilities; report count (target zero)
  - Evidence: `pnpm lint:rtl` (`scripts/check-logical-css.mjs`) reports zero (audit-06 count 0; root lint exit 0 at `59c6f3e`).
- [x] Translation key parity check output
  - Evidence (`c5566d0`): `apps/web/src/locales/locales.test.ts` (web suite: 119 files, 1,541 tests at `59c6f3e`).
- [x] Generate one PDF and one Excel export per report in Arabic; attach
  - Evidence (`d7d08af`): `pnpm --filter @raseed/api reports:samples` writes 40 files, `out/reports-samples/{ar,en}/<report>.{pdf,xlsx}` (10 reports, git-ignored). Every sample has rows: the fixture seeds a return of each kind and the spec asserts at least one data row per report and language (`26ec834`, final review M3). The PDFs have not been read by a person.
- [x] Plural test: Arabic strings for 0, 1, 2, 3, 11, 100 items render correctly
  - Evidence (`c5566d0`): `locales.test.ts` `every plural key renders for 0, 1, 2, 3, 11 and 100 in Arabic with the right CLDR form` (every `_other` base in every namespace; mutation: deleting `ar/transfers.json` `list.lines_zero` fails it), and `checklist 06: count strings are plurals`.
