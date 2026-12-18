# M22 close-out: forms and actions

M22 finishes the form, feedback and asset lines that D-190 left to it: required fields in text, an error summary,
validation on blur for the long forms, a warning before leaving unsaved input, confirmations that say what happens,
skeletons, parallel reads, a shell that no longer shifts the page, an Arabic web app manifest, fonts by script, and the
currency label placed by direction. Web only.

- **Plan:** `docs/superpowers/plans/2026-12-18-m22-forms-and-actions.md`.
- **Rulings and the run log:** the SDD ledger (`.superpowers/sdd/2026-12-18-m22-forms-and-actions/progress.md`), with the
  task reports and reviews beside it.
- **Decision:** D-191 (new).
- **Branch:** `m22-forms-and-actions`, cut from master after M21.
- **Process:** subagent-driven, one fresh implementer and one fresh reviewer per task; fix rounds where a review found
  something (Tasks 1, 4, 5, 7, 11 and 15); a whole-branch final review and one final fix wave (below).

**Status:** built on the branch; the pull request and the `gate` check are the controller's. Not released.

## Release position

- **M22 adds no migration and changes no API route, schema, error code or `packages/shared` file.** No new dependency.
  Two error texts changed (`SESSION_REPLACED`, `SUBSCRIPTION_READ_ONLY`, en and ar), so `docs/ERROR-CODES.md` was
  regenerated; the codes are unchanged and `docs/API-CHANGELOG.md` is untouched.
- **The timed rollback drill** (`docs/runbooks/release-qa.md`) can therefore run on this release: web and API are
  compatible both ways.
- **Rollback safety:** rolling the web back loses the screens' new behaviour only; no data shape changed.
- **Initial JS size:** 191.52 KB gzip of the 200 KB budget (CI `check-bundle-size` at `f91507a5`; the budget was not
  raised; D-191 item 5).

## What M22 delivered, per task

| Task | What changed | Symbols and tests |
|---|---|---|
| 1 | `Field` and `SelectField` take `required` (text beside the label, `aria-required`) and `error`; `ErrorSummary`; `blurUpdate` and `useChangedFields`; `ConfirmDialog` gains `busy` and `confirmVariant` (Escape ignored while busy) | `components/ui/Field.tsx`, `SelectField.tsx`, `ErrorSummary.tsx`, `formValidation.ts`; `ConfirmDialog.test.tsx` (new), `ErrorSummary.test.tsx` |
| 2 | `ItemForm` and `Signup`: required marks, one parse for submit and blur, summary after a failed submit | `ItemForm.test.tsx`, `Signup.test.tsx`: `blur keeps a server error until the field changes`, `tabbing past an untouched field shows no error`, `blur on one name does not raise the names-pair error` |
| 3 | `TransferNew` and `MovementEntry`: required marks, linked select errors, blur validation (date, document number, note; quantity), `TransferNew` summary; `ItemPicker` gains `required` | `TransferNew.test.tsx`, `MovementEntry.test.tsx` (`M22 Task 3` tests) |
| 4 | Required marks on every other data-entry form; native `required` and the " *" label removed | `CustomFieldInputs.test.tsx` (`marks a required custom field in text, not with an asterisk`), `Login.test.tsx`, `AddUserForm.test.tsx`; `e2e/m4a-flow.spec.ts` |
| 5 | Data router; `useUnsavedChanges`, `UnsavedChangesGuard`, `suppressUnloadWarning`; wired into `ItemForm`, `TransferNew`, `MovementEntry`, `TransferDetail` | `pwa/unsavedChanges.test.tsx`; `App.test.tsx` (`asks before a nav link leaves a typed movement, through the real App and its data router`, and three crash tests) |
| 6 | Four confirmations that say what happens; the plan-line sentence; busy states (`SignOutButton`, list remove, Reactivate); the async audit (below) | `Users.test.tsx`, `Assets.test.tsx`, `ProjectLists.test.tsx`, `EditRequests.test.tsx`, `Plan.test.tsx`, `SignOutButton.test.tsx` |
| 7 | Parallel reads: item card, Plan, Users | `ItemCard.test.tsx` (`asks for the card once, before the item answers`), `Plan.test.tsx`, `Users.test.tsx` |
| 8 | `SESSION_REPLACED` and `SUBSCRIPTION_READ_ONLY` say the next step; compression pinned | `locales/{en,ar}/errors.json`, `docs/ERROR-CODES.md`, `security-headers.test.ts` (`Caddyfile: compression (checklist 03)`) |
| 9 | `SegmentedControl` `labelHidden` and `variant`; the Transfers direction filter is a segmented control with latest-answer-wins; the landing's pricing switch uses the toggle variant | `SegmentedControl.test.tsx`, `Transfers.test.tsx` |
| 10 | `TableSkeleton`; `LoadingStatus` is one status plus an `aria-hidden` skeleton | `LoadingStatus.test.tsx` |
| 11 | `StatTile` `unit` (a `<bdi>` after the figure); Dashboard tiles and Reports headers carry the company currency | `Dashboard.test.tsx` (`shows the currency label after the value in Arabic`, USD tests), `Reports.test.tsx`, `StatTile.test.tsx` |
| 12 | A balance index, built and then **reverted by ruling** (net zero; the offline directory is as before) | none; D-191 item 11 |
| 13 | Four Plex faces by `unicode-range`; four Arial-based fallback faces; fontsource imports removed | `apps/web/src/index.css`, `tailwind.config.ts`, `fonts.test.ts` |
| 14 | `public/manifest-ar.webmanifest`; `applyManifest` called from `applyDocumentDirection`; a Caddy revalidate line | `pwaConfig.test.ts` (`the Arabic manifest matches the English one except language fields`), `manifestLink.test.ts`, `security-headers.test.ts` |
| 15 | `useShellSettled` and `ShellSettleProvider`; `meSettled` in the subscription context; `alertStore.markSettled` and `isSettled`; legal-status settle; `RouteFocus` and the skip link wait while held. Fix round 1: `NeedsConnection` became a lazy chunk (initial JS was 200.05 KB gzip), and the `#two-step` scroll in `MfaSettings` waits for the shell | `components/shell/useShellSettled.test.tsx` (13 tests), `LegalStatus.test.tsx`, `MfaSettings.test.tsx` |
| 16 | Checklist notes, D-191, this file, the handover and release-qa entries | docs only |

### Required marks (Task 4)

A control is required when its schema refuses the blank value. Marked: `AssetDialogs` (assign quantity and date, return
date, asset name, unit price, total quantity), `AddUserForm` name, `PriceEntry` price, `VoidDialog` reason,
`MfaSettings` (current password, every code), `ChangePassword`, `CompanySettings` (timezone and the number fields),
`CustomFieldsSettings` (key on create, options for a SELECT), `Login`, `LoginMfaStep`, `ForgotPassword`,
`ResetPassword`, `Plan` AddLine (item, planned quantity), `ProjectLists` value, `Projects` name, `TransferDetail`
(receive quantities and date, cancel reason), `PlatformLogin`, `PlatformMfa`, `CompanyDetail` (payment, set-up fee,
country, resolve note). Left unmarked on purpose: email and phone (the schema wants one of them), category names,
custom-field labels and assign project or person (either one), every select that always holds a value, the edit-request
decision note, optional notes, serials and expected return, and `Plan`'s per-row quantity edit.

## Task 6's async-action audit

Command: `grep -rnE "onClick=\{\(\) => void|onSubmit=\{\(e[a-z]*\) => void" apps/web/src --include=*.tsx | grep -v test`
gave 95 sites. Loading means `Button loading`, `aria-busy` or a busy status; success means status text, navigation, a
close or a re-read; error means an alert, a field error or status text.

| Group | Sites | Loading | Success | Error |
|---|---|---|---|---|
| Form submits (28 forms: add user, category, price, void, asset dialogs, company detail, platform login, billing, change password, company settings, custom fields, forgot password, imports, item form, login, movement entry, plan, project lists, projects, reset password, signup, transfer detail, transfer new) | 28 | submit `Button loading` or `saving` | navigation, close, re-read or status text | field errors and an alert |
| Retry and re-read buttons (17 screens) | 17 | the region goes to its loading state | the list renders | the same alert returns |
| Load more (assets, catalog, invoices, edit requests, item card) | 5 | `loading` | rows appended | alert |
| Billing actions (checkout, renew, plan changes, quotes, undo cancel, cancel, export) | 11 | `loading={busy}` | quote card, redirect, status | alert |
| Row and section writes (user save, reactivate, deactivate, reset password and 2-step, asset, list remove, edit requests, plan delete, project archive, minimums, import commit and undo, MFA start, company detail, fake checkout, sync issues, request approval) | 22 | `loading`, `aria-busy` or `busy` on the dialog | re-read, close, status | alert |
| Downloads (import issues, template, item card PDF and XLSX) | 4 | `disabled` plus a "Downloading" status line | the file is saved | `useDownload` alert |
| Sync and connection (sync now, sync waiting, try again, verify email, login MFA) | 5 | `loading` | navigation or re-read | status text or alert |
| Pure local or instant (picker, install banner, copy buttons, language toggles) | 7 | none needed | status text or the UI change | copy failure text; a failed language chunk keeps the current language |
| `SignOutButton` | 1 | `loading` (fixed in M22) | navigation to login | `AuthProvider` notice |

Gaps fixed in M22: `SignOutButton` (no busy), the list-remove button (no busy), `UserRow` Reactivate (`disabled` only).
Gaps left, so checklist 01 "Every async action has loading, success, and error states" stays open with a dated note:

- The language toggle (shell and platform) has no busy state while its chunk loads.
- Download buttons use `disabled` plus a status line, not `aria-busy` on the button.
- Retry buttons rely on the region's loading state, not their own busy.
- The audit read the call sites; it did not drive each flow.

## Implementer checks, answered

- **Task 5, `UNSAFE_DataRouterContext`:** re-exported by `react-router-dom` 7.18.7, imported from there; `package.json`
  unchanged. The router is made in a `useState` initialiser so `App.test.tsx` can set the URL first. A render error
  under a data router never reached Sentry (the router's boundary only logs); `RethrowRouteError` on both root routes
  restores the old path, pinned with a control test.
- **Task 5, post-save navigations:** `ItemForm` and `TransferNew` call `allowLeave()` before navigating; `MovementEntry`
  create, queued, correct and request modes have no navigation (the form is clean through `!confirmation`, `!queued`,
  `!done`); Edit and retry calls `allowLeave()` before `navigate('/sync')`; `TransferDetail` never navigates.
  `RequireAuth` and `RequireRole` redirects replace the form, so its blocker unmounts first.
- **Task 6, consequences against the code:** deactivating a user frees the seat and keeps the row and history; the
  session ends at their next request (`ACCOUNT_INACTIVE`). A deactivated asset refuses assign but still returns and
  reads (`ASSET_INACTIVE`). Removing a list value never touches movements. Cancelling an edit request leaves the movement
  alone. Deleting a plan line leaves movements alone.
- **Task 7, Users:** every user has a home project (D-015; `createUserSchema` makes it mandatory), so Users was
  changed. A user with `homeProjectId: null` still waits for the list.
- **Task 7, other screens:** a grep for `await api.` followed by another `await api.` across `routes/` finds none.
- **Task 8:** all four codes name the next step; `SEAT_LIMIT` and `PLAN_PROJECT_LIMIT` already did. No e2e matched the
  old texts (they read `arrErrors.SESSION_REPLACED` from the JSON).
- **Task 9:** only `Transfers.tsx` used `role="tab"`; no `role="menu"` or `aria-pressed` anywhere in `apps/web/src` or
  `e2e/`; no e2e selected the direction by tab.
- **Task 11:** the Reports header currency uses the report's language when its bundle is loaded; `ensureLocale` loads
  every namespace together, so a mixed-language header cannot happen. No e2e used an exact columnheader name on reports.
- **Task 12:** the snapshot key `userId|asOf` alone failed (fixtures and the server give only millisecond `asOf`), so the
  key added the row count and a hash; then the index itself was reverted (D-191 item 11).
- **Task 13:** `url()` paths are relative to `node_modules/@fontsource/...` because a bare path could not be proven
  without a build; CI's build and `scripts/check-sw.mjs` prove it. Fallback metrics were measured on Windows Arial.
- **Task 14:** the Arabic "Incoming transfers" phrase came verbatim from `offline.json`; precache needed no config
  change (`webmanifest` is already in `globPatterns`, `public/` is copied to `dist`). Chrome's update behaviour for a
  changed manifest URL is unverified.
- **Task 15:** offline never holds; a failed or hung read settles by 800 ms; later navigations never hold; the guard is
  unaffected (nothing unmounts). No e2e has a fixed-timeout assertion right after sign-in; two absence assertions on
  `verification-banner` were already racy and are unchanged.

## Lines touched, and why some stay open

Ticked (`[x]` with a dated M22 note): 01 unsaved changes warning, skeletons for page loads, session replaced /
read-only / seat / plan limit; 02 menus, tabs and segmented controls, required fields indicated in text; 03 fonts
self-hosted and subset (by `unicode-range`); 05 web app manifest; 06 currency label.

Unticked at the final review (ticked by Task 16, not proven; D-191 item 13), each owed to M23:

- **01 inline validation on blur with specific, translated messages:** blur validation is on the four long forms, but
  `ItemForm`'s per-field text is the generic `VALIDATION_FAILED`. Owed: specific per-field messages for `ItemForm`.
- **02 errors linked and a summary on submit for long forms:** `MovementEntry` is a long form with no `ErrorSummary`
  (it keeps focus-first-invalid). Owed: an `ErrorSummary` on `MovementEntry`.
- **03 no waterfalls:** `TransferNew` mounts `DispatchForm` after `listProjects()` and only then reads
  `transferDestinations(fromId)`, even when the storekeeper's source is known. Owed: that read in parallel.

Open with a dated note:

- **01 every async action has loading, success and error:** the three gaps above.
- **01 destructive actions:** `Amended (D-190)`; the four confirmations and the plan-line sentence are built.
- **03 CLS under 0.1:** the cause is removed (the shell hold), the figure is measured in M25's Lighthouse run.
- **03 responses compressed and only the needed fields:** compression is pinned; the fields half was not reviewed.
- **03 `font-display: swap` with metric-matched fallbacks:** offered as Amended, "matched where Arial exists".
- **03 indexed lookups for item search and balances:** for the owner's ruling (D-191 item 11).

## E2E specs touched

Only `e2e/m4a-flow.spec.ts` (the custom-field label no longer carries an asterisk: `getByLabel(GATE_LABEL_AR,
{ exact: true })`). Unproven locally; CI's `gate` runs it. Specs that may need a look if `gate` is red: any that clicks
Deactivate user, Remove list value, Cancel request or Confirm delete (each now asks first), and
`m5-offline.spec.ts` (Reports offline reload expects exactly one load; the new `NeedsConnection` chunk is preloaded and
precached). CI's first run found `m5-offline.spec.ts` red on the chunk-reload flag (`raseed.chunkReload`): the lazy
`NeedsConnection` cleared it. Fixed in code, not in the spec: it loads with `clearsFlag: false` (D-191 item 12).

## Deferred (not blocking)

Minors the task reviews found (**deferred at task review**), triaged at the final review. **Fixed in the final wave:**

- **Blur shift (T3, I1):** a blur caused by clicking the submit button no longer changes an error, so the click is not
  lost to a layout shift (`blurIntoSubmit`, D-191 item 14). Known limit: Safari on macOS gives a null `relatedTarget`
  (it does not focus a clicked button), so there the blur still runs and the shift can still lose that click.
- **Errors (T8):** `SUBSCRIPTION_READ_ONLY` says Management («الإدارة») can renew it under Billing; `docs/ERROR-CODES.md`
  regenerated.
- **Update reload (M1):** `UpdateBanner`'s required reload with no waiting worker now calls `suppressUnloadWarning()`, so
  the confirmed reload raises no second prompt (`UpdateBanner.test.tsx`).
- **Confirmations (T6):** the edit-request dialog dismisses with "Keep request"; the list-remove text says removing the
  last value lets issues take free text again (D-025).
- **Parallel reads (T7):** `ItemCard.test.tsx`'s vacuous `expect(mock).toBeDefined()` now asserts the one card request.
- **Headers (T14):** the manifests `describe` sits above the D-122 doc comment again.
- **Options error link (M4):** the `CustomFieldsSettings` options textarea's error is in its `aria-describedby`.
- **HomeGate (C1):** three `HomeGate.test.tsx` tests (`shows the dashboard to a signed-in user`, `management and the
  stores manager keep the dashboard`) failed in CI, not because of Task 15: Task 11 added `useCompanyCurrency()` to the
  Dashboard, which reads the real provider the tests' `useAuth` spy does not reach. The test now pins the currency, as
  `Dashboard.test.tsx` does.

**Deferred to M23** (found at the final review):

- **`TransferNew`'s summary (M5):** every line's item error uses the field id `movement-item`, so the ids collide (React
  key collision) and every link goes to the first picker; and `ADD_LINE_ID` may name a disabled button.

**Left, per the final review triage** (test-quality nits, development-only behaviour, or cosmetic, with no effect a user
would meet; or already owed to a later check):

- **Field (T1):** `cloneElement` sets `aria-required` to undefined, overriding a child's own; `SelectField` always wraps
  its label in a flex div while `Field` keeps a bare label; `ErrorSummary` focuses on a remount when `focusKey` is above
  zero. No form passes its own `aria-required` to a child, and no summary remounts after a submit.
- **Item form and sign-up (T2):** two parallel field maps in `ItemForm` (`FIELD_OF_ID_BY_KEY`, `FIELD_OF_ID`); custom-field
  server errors are not in the summary (they show under their field); tests use `findAllByText(...).length > 0`.
- **Movement and transfer forms (T3):** the quantity blur clears the quantity error when the date is empty (the submit
  still refuses); the approval-reason and change-reason marks are untested.
- **Required marks (T4):** no tests for empty-submit messages on the Login and password forms; marks untested on the
  platform, MFA, Plan, TransferDetail and CompanySettings forms (the shared `Field` behaviour is tested).
- **Leave guard (T5):** `ItemForm`'s per-project minimums are not dirty; `MovementEntry` ignores block, floor and element
  tags in dirty; StrictMode in development builds a second router (development only); a reload taking over 10 s brings
  back the tab-close prompt (harmless).
- **Parallel reads (T7):** the Plan test asserts `!includes('4444')`, looser than before; the item card prefetch fires
  even if `getItem` 404s (one discarded request).
- **Segmented controls (T9):** the Transfers slow-answer test waits a fixed 30 ms; an import-order nit; the direction
  control is now pills, not underlined tabs (the owner looks at it in release QA).
- **Skeletons (T10):** the item card's page-level `LoadingStatus` shape; `TableSkeleton` carries its own frame, which
  would double inside a `Card` (no `Card` holds one today).
- **Currency (T11):** the Dashboard project row repeats `StatTile`'s unit markup and reuses its test id.
- **Fonts (T13):** `fonts.test.ts` could `statSync` each `url()` path; CI's build already proves them.
- **Headers (T14):** the `pwaConfig.test.ts` precache test is weak; `scripts/check-sw.mjs` checks the built precache.
- **Shell hold (T15):** the phone header's project chip can still pop in (M25 Lighthouse); `RouteFocus` waits 3 s while
  the hold is capped at 800 ms, which can matter on a slow sign-in; `LiveAnnouncer` speaks during the hold.
- **Later bundle headroom:** `LoginMfaStep` and `MfaParts` (about 5 KB of source gzip) are still in the first load through
  `Login`; they are the next candidates to split.

## Gates

- **CI is the gate** (the owner's rule): the full web, API and Playwright suites run on the pull request. This file is
  written before that run; the controller adds its result.
- **CI result:** _to be filled by the controller._
- **Local per task:** focused vitest, root `pnpm lint` and root `pnpm typecheck`, as each task report records.
- **Not run locally:** Playwright, the API suites, a production build. The `url()` paths, the bundle size and the
  precache check are proven by CI's build (`check-bundle-size`, `check-sw.mjs`).

## Owed to you

### 1. Decisions

1. **Does a memoised scan satisfy "Indexed lookups for item search and balances" (checklist 03)?** D-191 item 11. The
   recommendation is yes for now, and to Amend the line as D-190 does for the caches until a measured slowness needs an
   index.
2. **Offer the metric-matched fonts line as Amended** ("matched where Arial exists"; D-191 item 7).
3. Two rulings worth a glance, both reversible: the shell hold's 800 ms cap, and blur validation limited to the long
   forms (D-191 items 2 and 4).
4. **Three lines unticked rather than built in M22** (D-191 item 13), each owed to M23: specific blur messages on
   `ItemForm` (01), an error summary on `MovementEntry` (02), and `TransferNew`'s destinations read in parallel (03).
   With them, M23 owes `TransferNew`'s summary ids (Deferred, above).

### 2. Your actions

The release checks are in `docs/runbooks/release-qa.md` "M22 checks": an installed Arabic app's name, a cold-load
Lighthouse run for CLS, the Arabic font behaviour on an Android phone, and the Arabic copy read.

## Release notes (M22)

### What users see

- Required fields say "(required)" next to the label, and the item, sign-up and transfer forms list every problem in a
  summary at the top.
- Item, sign-up, transfer and movement forms check a field when you leave it.
- Leaving a form with unsaved input asks first.
- Deactivating a user or an asset, removing a list value and cancelling your own edit request ask first and say what
  happens.
- Lists show a skeleton while loading; the item card, plan and users screens load faster.
- The signed-in page appears together with its banners instead of shifting.
- Arabic users get an Arabic app name «رصيد» and manifest; Arabic text loads its own font only when needed.
- Currency labels sit after the figure in both directions.

### Operator steps

- None: no migration, no variable, no service.
