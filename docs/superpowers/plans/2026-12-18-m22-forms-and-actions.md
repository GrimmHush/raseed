# M22: Forms and actions — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Load sdd-extras alongside. Steps use checkbox
> (`- [ ]`) syntax for tracking.

**Goal:** Close the agent-doable checklist lines D-190 assigns to M22: forms that say what is required, check on blur,
summarise errors and warn before losing input; reversible destructive actions that confirm and say what happens;
busy states; APG keyboard patterns; no request waterfalls on three screens; the currency label on every money figure;
fonts that load by `unicode-range` with metric-matched fallbacks; an Arabic manifest; skeletons; and a shell whose
banners no longer push the page down after the first paint.

**Architecture:** Web only (`apps/web`), plus copy in `locales/{en,ar}` and the generated `docs/ERROR-CODES.md`. No API
change, no migration, no new dependency. Shared pieces go into the design kit (`apps/web/src/components/ui/`, D-066)
first; screens then adopt them. One structural change: the app moves from `BrowserRouter` to a data router
(`createBrowserRouter` + `RouterProvider`) so `useBlocker` exists (Task 5); the route table (`appRoutes`, `useRoutes`)
is unchanged.

**Tech Stack:** React 18.3 + Vite 6 + TypeScript + Tailwind 3, react-router-dom 7.18.7, i18next (en/ar),
vite-plugin-pwa 0.21, Dexie, vitest 2 + Testing Library (jsdom), Playwright (CI only).

**Spec:** `docs/DECISIONS.md` D-190 part 4, "M22, forms and actions" (and part 2's ruling on destructive actions: a
confirmation that says what happens, no reason; part 2's fonts ruling: `unicode-range`, both faces stay precached).
The checklist lines, quoted in each task's **Closes:** line, are in `docs/raseed-checklists/01-product-ux-and-app-design.md`,
`02-accessibility.md`, `03-frontend-performance.md`, `05-devices-browsers-and-pwa-install.md` and
`06-internationalization-and-rtl.md`. Binding rules: `HANDOVER.md` §12 (i18n/RTL), `docs/AGENT-HANDOVER.md` §4.

**Branch:** `m22-forms-and-actions` off `master`. `master` is protected (D-190 part 3): land by pull request; the
`gate` and `gitleaks` checks must pass.

## Premises re-checked against the code (2026-12-18)

- `react-router-dom` 7.18.7; `App.tsx` `App` renders `<BrowserRouter><Routes>` and `AppRoutes` uses `useRoutes(appRoutes)`.
  `useBlocker` calls `useDataRouterContext("useBlocker")`, which throws outside a data router (read in
  `react-router/dist/production/chunk-OCNYVWSN.mjs`). 66 test files render under `MemoryRouter`. Task 5's guard
  therefore renders its blocker only when a data router is present (see Task 5).
- `pwa/dirtyForm.ts` `useDirtyForm`/`useTypedForm` is a global count used by the update banner and the signed-out
  update (D-047, M21 Task 8). `VerifyEmail` and `ResetPassword` mark dirty with nothing typed, and `Login`/`Signup`
  mark dirty on any keystroke. The unsaved-changes guard is therefore **opt-in per form**, not driven by `hasDirtyForm()`.
- `Field` (`components/ui/Field.tsx`) has no `required` prop; `SelectField` has neither `required` nor `error`;
  `CustomFieldInputs` appends `' *'` to a required label. ItemForm puts the category error in `hint`; TransferNew
  renders select errors as loose `<p role="alert">` with no `aria-describedby`.
- `ConfirmDialog` (`components/ConfirmDialog.tsx`) exists (`title`, `body`, `confirm`, `onCancel`, `onConfirm`).
- Archive project (`routes/Projects.tsx` `ArchiveProject`) already says what happens (`settings:projects.archiveConfirm`).
  Delete plan line (`routes/Plan.tsx`, the row controls) shows only "Confirm delete" / "Cancel": its copy changes.
- `routes/Transfers.tsx`'s tabs filter one list (`direction`), so they become a `SegmentedControl`. `load` has no
  latest-wins ticket today.
- `AssetDetail` has no test file of its own; it is tested in `routes/Assets.test.tsx`.
- vite-plugin-pwa injects `<link rel="manifest" href="/manifest.webmanifest">` into the built `index.html` (checked in
  `apps/web/dist/index.html`). Caddy serves both manifests from the same `file_server`, so the second gets the same
  MIME type as the first.
- The fontsource per-subset files the app imports (`latin-400.css` and so on) carry no `unicode-range`; the ranges are
  in each package's `unicode.json` and `400.css`.
- `LoadingStatus` (`components/ui/LoadingStatus.tsx`) is the list loading status at 8 call sites; tests assert
  `getByRole('status')` has text `/^Loading$/` (`Catalog.test.tsx`, `Plan.test.tsx`).

## Global Constraints

- D-066 kit rules: `PageHeader`, `Card`, `StatTile`, `Badge` tones, `table.ts`, `Dialog`; token classes only (no hex,
  no raw palette classes for status/brand; neutral `slate-*` allowed); `rounded-card`, `rounded-control`.
- Logical CSS only (`pnpm lint:rtl`); no `[Npx]` arbitrary classes; numbers only through `format.ts` (`pnpm lint:tokens`).
- **Every string in `locales/en` and `locales/ar`**, Western digits; a plural key carries en `_one/_other` and ar
  `_zero/_one/_two/_few/_many/_other` (`locales/locales.test.ts` pins parity). Never build one sentence from two plurals.
- Error codes are append-only; this milestone adds none. Changing a code's **text** means `pnpm docs:errors` in the same
  commit (`docs/ERROR-CODES.md` is generated).
- No API, schema or `packages/shared` change. A task that finds it cannot stay web-only reports NEEDS_CONTEXT.
- No new dependency. Throwaway scripts live in the scratchpad, never in the repo.
- Accessible names stay stable: the "required" text sits **beside** the label, not inside it (Task 1), so existing
  `getByLabelText('…')` and Playwright exact-name selectors keep matching.
- Touch targets keep `min-h-11` (or `coarse:min-h-11`); one visible focus indicator; reduced motion respected
  (`motion-safe:` for any pulse).
- **Tests run in CI, not locally** (owner rule, `docs/OPERATIONS.md` §8). Locally only:
  `pnpm --filter @raseed/web exec vitest run <paths>` (focused jsdom unit tests; no database), root `pnpm lint`,
  root `pnpm typecheck`. Never run Playwright, the API suites, `pnpm dev` or a build server locally. E2E edits are
  allowed and are proven by CI's `gate`.
- Pre-commit gate for every task: the task's vitest paths, then root `pnpm lint` and root `pnpm typecheck`.
- Commit with `git add <paths> && git commit -m "..."`, then compare `git show --stat HEAD` with the task's file list.
  Each commit green (a test and its fixture land together). End the message with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Meta-guards these tasks can trip: `locales/locales.test.ts` (key parity, plural sets), `components/ui/contrast.test.ts`
  (new colour pairs), `components/ui/tokens.test.ts`, `pwa/pwaConfig.test.ts` (precache patterns, `src` scans for
  `min-h-screen`/`dvh`), `security-headers.test.ts` (Caddyfile lines), `skipLinkTarget.test.ts` (every route's
  `<main id="main">`), `scripts/check-sw.mjs` (in CI's build: every woff2 precached, a file per subset prefix),
  `scripts/check-bundle-size.mjs` (initial JS under 200 KB gzip), `App.test.tsx` (`OFFLINE_SCREENS` against the table).

## Review Focus

1. **The guard must never block the app's own navigations.** A form's post-save `navigate()`, `RequireAuth`'s
   `<Navigate to="/login">` when the session ends, and a reload the user already confirmed in `UpdateBanner` all pass
   without a prompt. Pinned in Task 5: `lets the form's own navigation after saving through`,
   `does not block when the session ends`, `a confirmed update reload raises no beforeunload prompt`.
2. **Blur validation must not destroy information.** A server error (`ITEM_CODE_TAKEN`, `DISPOSABLE_EMAIL`) stays until
   the user changes that field; tabbing through an untouched empty field shows nothing; the item-names pair error is
   raised only on submit. Pinned in Task 2: `blur keeps a server error until the field changes`,
   `tabbing past an untouched field shows no error`, `blur on one name does not raise the names-pair error`.
3. **Arabic / RTL.** Arrow keys in the new segmented controls follow visual order under `dir=rtl`; the currency label
   sits in a `<bdi>` after the figure in both directions; the Arabic manifest has `dir: rtl` and «رصيد». Pinned:
   Task 9 `arrow keys follow the visual order in Arabic`, Task 11 `shows the currency label after the value in Arabic`,
   Task 14 `the Arabic manifest matches the English one except language fields`.
4. **One request, not two.** The item card's prefetched read is handed to `CardBody` and used once; the provisional
   Plan/Users read for a project the list does not confirm never shows its error. Pinned in Task 7:
   `asks for the card once, before the item answers`, `a requested project the list does not hold shows no error`.
5. **The shell holds the page, not the banner.** On a cold load the content appears together with the banners
   (no shift), capped so a slow `/me` never hides the page, and never held offline or on later navigations. Pinned in
   Task 15: `holds the page until the first /me and alerts read settle`, `shows the page after the cap`,
   `does not hold offline`, `does not hold on the next navigation`.

---

### Task 1: Kit pieces for forms: required marks, select errors, error summary, blur helper

**Closes:** nothing alone (shared pieces for Tasks 2 to 5).

**Files:**
- Modify: `apps/web/src/components/ui/Field.tsx`, `apps/web/src/components/ui/SelectField.tsx`,
  `apps/web/src/components/ConfirmDialog.tsx`, `apps/web/src/locales/{en,ar}/common.json`
- Create: `apps/web/src/components/ui/ErrorSummary.tsx`, `apps/web/src/components/ui/formValidation.ts`
- Test: `apps/web/src/components/ui/Field.test.tsx`, `apps/web/src/components/ui/SelectField.test.tsx`,
  `apps/web/src/components/ui/ErrorSummary.test.tsx` (create), `apps/web/src/components/ui/formValidation.test.ts` (create)

**Interfaces:**
- Consumes: `Field` (`components/ui/Field.tsx`), `SelectField` (`components/ui/SelectField.tsx`), `Dialog`
  (`components/ui/Dialog.tsx`), `Button` `loading` (`components/ui/Button.tsx`).
- Produces:
  - `Field` gains `required?: boolean`. When set: the control gets `aria-required="true"` and `required` is NOT passed
    (forms are `noValidate`; native bubbles must not appear); a `<span id={`${id}-required`} className="text-xs
    text-ink-subtle">` with `common:form.required` ("(required)" / «(مطلوب)») renders on the label's line, outside
    the `<label>`, `aria-hidden="true"` (the control's `aria-required` carries it to screen readers). The label text,
    and so the accessible name, is unchanged.
  - `SelectField` gains `required?: boolean` (same rendering) and `error?: string` rendered as
    `<p id={`${id}-error`} className="text-xs font-medium text-danger-700">`, `aria-invalid` on the select, and
    `aria-describedby` = hint id then error id (the `Field` order).
  - `ErrorSummary({ id, errors, focusKey }: { id: string; errors: { fieldId: string; message: string }[]; focusKey:
    number })`: renders nothing when `errors` is empty; else `<div id={id} tabIndex={-1} aria-labelledby={`${id}-title`}
    className="rounded-card border border-danger-600 bg-danger-50 p-4">` with an `h2` from
    `common:form.errorSummary` (plural: "Fix {{count}} problem before saving" / "…problems…"; ar six forms) and a list of
    `<a href={`#${fieldId}`}>` links whose `onClick` calls `preventDefault()` and focuses
    `document.getElementById(fieldId)` (no history entry, so the router and Task 5's guard never see it). When
    `focusKey` changes and errors are non-empty, the summary itself takes focus (`useEffect` on `focusKey`).
  - `formValidation.ts`:
    - `blurUpdate<F extends string>(current: Partial<Record<F, string>>, field: F, fresh: Partial<Record<F, string>>):
      Partial<Record<F, string>>`: returns `current` with `field`'s entry replaced by `fresh[field]` (removed when
      absent). Other fields are untouched.
    - `useChangedFields<F extends string>(): { markChanged(field: F): void; takeChanged(field: F): boolean; clear(): void }`:
      `takeChanged` returns true once per change (it removes the field), so a blur validates only a field edited since
      its last check.
  - `ConfirmDialog` gains `busy?: boolean` (confirm `Button loading={busy}`, cancel disabled while busy) and
    `confirmVariant?: 'primary' | 'danger'` (default `primary`).

- [ ] **Step 1: Failing tests.**
  - `Field.test.tsx` `marks a required field in text beside the label, not in its name`:
    `expect(screen.getByRole('textbox', { name: 'Code' })).toHaveAttribute('aria-required', 'true')`;
    `expect(screen.getByText('(required)')).toBeInTheDocument()`; `expect(input).not.toHaveAttribute('required')`.
    Same in ar: `«(مطلوب)»` after `await setLocale('ar')`.
  - `SelectField.test.tsx` `shows and links an error`: `aria-invalid="true"`, `aria-describedby` contains
    `${id}-error`, text visible; `marks a required select`.
  - `ErrorSummary.test.tsx`: `renders nothing without errors`; `lists each error as a link that focuses its field`
    (click link → `document.activeElement` is the input; `window.location.hash` unchanged); `takes focus when focusKey
    changes`; `uses the Arabic plural for two problems` (ar `_two` text).
  - `formValidation.test.ts`: `blurUpdate replaces only the blurred field`, `removes the field when fresh has none`;
    `takeChanged is true once per change`.
  - `ConfirmDialog` busy: add to an existing dialog test or `ErrorSummary.test.tsx`'s sibling — implementer check for
    an existing `ConfirmDialog` test file (`grep -rl ConfirmDialog src --include=*.test.tsx`); otherwise create
    `components/ConfirmDialog.test.tsx` `disables cancel and shows the confirm busy while busy`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/ui/Field.test.tsx src/components/ui/SelectField.test.tsx src/components/ui/ErrorSummary.test.tsx src/components/ui/formValidation.test.ts` → FAIL (props and modules missing).
- [ ] **Step 3: Implement** as in Produces. Locale keys in `common.json`: `form.required`, `form.errorSummary_*`.
- [ ] **Step 4: Run** the same command → PASS; then root `pnpm lint`, root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/components/ui/Field.tsx apps/web/src/components/ui/SelectField.tsx apps/web/src/components/ui/ErrorSummary.tsx apps/web/src/components/ui/formValidation.ts apps/web/src/components/ConfirmDialog.tsx apps/web/src/components/ui/*.test.* apps/web/src/locales/en/common.json apps/web/src/locales/ar/common.json && git commit -m "feat(web): required marks, select errors, error summary and blur helper in the kit (M22 T1)"`
  (add `components/ConfirmDialog.test.tsx` if created).

### Task 2: ItemForm and Signup: required marks, validation on blur, error summary

**Closes:** none fully yet (01 "Inline validation on blur with specific, translated messages", 02 "Required fields
indicated in text" and 02 "Errors announced and linked via `aria-describedby`; error summary on submit for long forms"
close after Tasks 3 and 4).

**Files:**
- Modify: `apps/web/src/routes/ItemForm.tsx`, `apps/web/src/routes/Signup.tsx`
- Test: `apps/web/src/routes/ItemForm.test.tsx`, `apps/web/src/routes/Signup.test.tsx`

**Interfaces:**
- Consumes: Task 1's `Field required`, `SelectField required/error`, `ErrorSummary`, `blurUpdate`, `useChangedFields`;
  `itemFieldErrors`, `useErrorText().forIssues` (`auth/formErrors.ts`); `createItemSchema`/`updateItemSchema`,
  `signupSchema` (`@raseed/shared`, as the forms already import them).
- Produces: nothing new for other tasks.

Rules (both forms):
- **Blur:** a field is validated on blur only when `takeChanged(field)` is true. Validation runs the same parse the
  submit runs (`ItemEditor.onSubmit`'s `createItemSchema`/`updateItemSchema.safeParse` body; Signup's
  `signupSchema.safeParse` over `new FormData(event.currentTarget.form)`) and maps issues with the same mapper
  (`itemFieldErrors` / `forIssues`), so the message is the submit's message; the result goes through `blurUpdate` for
  the blurred field only. Extract each form's "build the parse input" into one local function used by both submit and
  blur, so they cannot drift.
- **Server errors survive:** `blurUpdate` runs only for a changed field, so an `ITEM_CODE_TAKEN` or `DISPOSABLE_EMAIL`
  error stays until the user edits that field.
- **Names pair (ItemForm):** a blur never sets `errors.names`; the pair message is raised only on submit, as today.
  A blur on a name clears `errors.names` only when that name is now non-empty.
- **Required:** ItemForm `item-code`, `item-unit` and `item-category` (implementer check: `createItemSchema` refuses a
  blank `categoryId`/`unit`; mark exactly the fields whose blank value the schema refuses; the names pair gets one
  hint, `catalog:form.namesHint`, unchanged, not two required marks). Signup `companyName`, `name`, `password`; `email`
  only if `signupSchema` requires it (implementer check: the form sends `email || undefined`).
- **Summary:** on a failed submit (client parse or server field errors), `ErrorSummary` renders at the top of the form
  with one link per shown error, in form order, `focusKey` = a submit counter. ItemForm's category error moves from
  `hint` to `SelectField error`. ItemForm's `formError` `<Alert>` stays for form-level messages.

- [ ] **Step 1: Failing tests.**
  - ItemForm: `marks code, category and unit as required`; `shows the code error on blur after typing an invalid code`
    (type into code, tab away → the same text as submit's); `tabbing past an untouched field shows no error`;
    `blur keeps a server error until the field changes` (mock `createItem` → 409 `ITEM_CODE_TAKEN`, blur code →
    error still there; type, blur → replaced by the client result); `blur on one name does not raise the names-pair
    error`; `a failed submit shows a summary that takes focus and links each field` (two errors → summary focused,
    two links, clicking the unit link focuses `#item-unit`); `ar render of the summary`.
  - Signup: `validates the email on blur with the submit's message`; `keeps a DISPOSABLE_EMAIL error until the email
    changes`; `a failed submit shows the summary and focuses it`; `marks the required fields`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/ItemForm.test.tsx src/routes/Signup.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the rules. `onBlur` on the `<form>` (React's `onBlur` bubbles), reading
  `event.target.id`/`name` to find the field; `onChange`/`onInput` calls `markChanged`.
- [ ] **Step 4: Run** → PASS; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/routes/ItemForm.tsx apps/web/src/routes/Signup.tsx apps/web/src/routes/ItemForm.test.tsx apps/web/src/routes/Signup.test.tsx && git commit -m "feat(web): item form and signup validate on blur and summarise errors (M22 T2)"`

### Task 3: TransferNew and MovementEntry: required marks, blur, summary

**Closes:** together with Tasks 2 and 4: 02 "Errors announced and linked via `aria-describedby`; error summary on submit
for long forms" (ItemForm, TransferNew, Signup all have the summary; select errors now linked).

**Files:**
- Modify: `apps/web/src/routes/TransferNew.tsx`, `apps/web/src/routes/MovementEntry.tsx`,
  `apps/web/src/components/movement-fields/{IssueFields,ReturnFields,AdjustmentFields}.tsx` (required marks only)
- Test: `apps/web/src/routes/TransferNew.test.tsx`, `apps/web/src/routes/MovementEntry.test.tsx`

**Interfaces:**
- Consumes: Task 1's pieces; `TransferNew`'s `toErrors`, `fieldError`, `dispatchTransferSchema` (same file); MovementEntry's
  existing focus-first-invalid behaviour (`on submit with errors focus moves to the first invalid field`).
- Produces: nothing new.

- [ ] **Step 1: Failing tests.**
  - TransferNew: `links the source and destination errors to their selects` (the loose `<p role="alert">`s become
    `SelectField error`; `aria-describedby` contains `transfer-to-error`); `validates the date on blur`;
    `a failed submit shows a summary linking fields and line quantities` (a line-qty error links to that line's qty
    input id; implementer check: read the line inputs' ids in the file and use them as `fieldId`);
    `marks source, destination and date as required`.
  - MovementEntry: `marks the quantity and the item as required` (no summary here: the form is short and already moves
    focus to the first invalid field; keep that test green); `validates the quantity on blur with the submit's message`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/TransferNew.test.tsx src/routes/MovementEntry.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** TransferNew: the select errors move into `SelectField error`; `ErrorSummary` at the top
  of the form after a failed submit; blur on date, doc no and note through the same `dispatchTransferSchema` parse
  and `toErrors` (lines validate on submit only, as today: a half-built line list would raise `lines` noise).
  MovementEntry: required marks on the quantity and item controls and on the fields the movement-field components
  require by schema (implementer check per component); blur on the quantity through the existing quantity check.
- [ ] **Step 4: Run** → PASS; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/routes/TransferNew.tsx apps/web/src/routes/MovementEntry.tsx apps/web/src/components/movement-fields apps/web/src/routes/TransferNew.test.tsx apps/web/src/routes/MovementEntry.test.tsx && git commit -m "feat(web): transfer and movement forms mark required fields, validate on blur, summarise (M22 T3)"`

### Task 4: Required marks on every other data-entry form

**Closes:** 02 "Required fields indicated in text" (after this task every data-entry form marks its required fields).
01 "Inline validation on blur with specific, translated messages": Tasks 2 and 3 cover the long forms; the short forms
below keep validating on submit. D-190 ticks a line only when the repo proves all of it, so this task's reviewer
decides: either accept "long forms" as the line's scope (the close-out note names the forms), or add blur to the short
forms here with the Task 2 rules.

**Files:**
- Modify (required marks; each control whose blank value the form's schema refuses): `components/AddUserForm.tsx`,
  `components/AssetDialogs.tsx`, `components/CategoryPanel.tsx`, `components/CustomFieldInputs.tsx` (replace
  `' *'` with `required`), `components/PriceEntry.tsx`, `components/VoidDialog.tsx`, `components/UserRow.tsx`,
  `components/MfaSettings.tsx`, `routes/ChangePassword.tsx`, `routes/CompanySettings.tsx`,
  `routes/CustomFieldsSettings.tsx`, `routes/Login.tsx`, `routes/LoginMfaStep.tsx`, `routes/ForgotPassword.tsx`,
  `routes/ResetPassword.tsx`, `routes/Plan.tsx` (`AddLine`), `routes/ProjectLists.tsx` (add form),
  `routes/Projects.tsx` (add form), `routes/TransferDetail.tsx` (receive), `routes/EditRequests.tsx` (decision note,
  if required), `platform/PlatformLogin.tsx`, `platform/PlatformMfa.tsx`, `platform/CompanyDetail.tsx` (all paths
  under `apps/web/src/`). Filters (AuditLog, Reports, Transfers, Catalog search, ItemCard, Imports) are not data entry
  and are left alone.
- Test: `apps/web/src/components/CustomFieldInputs.test.tsx`, `apps/web/src/routes/Login.test.tsx`,
  `apps/web/src/components/AddUserForm.test.tsx`; fix any test that asserted `' *'`.

**Interfaces:**
- Consumes: Task 1 `Field required` / `SelectField required`. Each form's schema (implementer check per form: read the
  schema it parses; a control is `required` exactly when the schema refuses its blank value).

- [ ] **Step 1: Failing tests:** `CustomFieldInputs.test.tsx` `marks a required custom field in text, not with an
  asterisk` (`queryByText(/\*/)` null; `(required)` present; `aria-required`); `Login.test.tsx` `marks both fields
  as required`; `AddUserForm.test.tsx` `marks the required fields`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/CustomFieldInputs.test.tsx src/routes/Login.test.tsx src/components/AddUserForm.test.tsx` → FAIL.
- [ ] **Step 3: Implement** across the file list. Re-grep before committing:
  `grep -rn "' \*'" apps/web/src --include=*.tsx` returns nothing.
- [ ] **Step 4: Run** the three files plus every touched file's own test file → PASS; root `pnpm lint`; root
  `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add <the files above and their tests> && git commit -m "feat(web): every data-entry form marks its required fields in text (M22 T4)"`

### Task 5: Unsaved-changes warning (data router, in-app blocker, tab close)

**Closes:** 01 "Unsaved changes warning before navigating away".

**Files:**
- Modify: `apps/web/src/App.tsx`, `apps/web/src/pwa/dirtyForm.ts`, `apps/web/src/pwa/updateStore.ts`,
  `apps/web/src/routes/MovementEntry.tsx`, `apps/web/src/routes/ItemForm.tsx`, `apps/web/src/routes/TransferNew.tsx`,
  `apps/web/src/routes/TransferDetail.tsx`, `apps/web/src/locales/{en,ar}/common.json`
- Create: `apps/web/src/pwa/unsavedChanges.tsx`
- Test: `apps/web/src/pwa/unsavedChanges.test.tsx` (create), `apps/web/src/routes/ItemForm.test.tsx`,
  `apps/web/src/App.test.tsx` (still green)

**Interfaces:**
- Consumes: `useDirtyForm` (`pwa/dirtyForm.ts`); `applyUpdate` (`pwa/updateStore.ts`); `useAuth().session`
  (`auth/AuthProvider.tsx`); `ConfirmDialog` (Task 1); `useBlocker`, `UNSAFE_DataRouterContext`,
  `createBrowserRouter`, `RouterProvider` from `react-router-dom` (implementer check: `react-router-dom` 7 re-exports
  `UNSAFE_DataRouterContext`; if not, import it from `react-router`, already a dependency through react-router-dom —
  do not add it to `package.json` without the dependency review).
- Produces (`pwa/unsavedChanges.tsx`):
  - `useUnsavedChanges(dirty: boolean): { allowLeave(): void; guard: ReactNode }`. Calls `useDirtyForm(dirty)` (the
    update banner keeps protecting the form); while `dirty && !allowed` and `session !== null`, adds a `beforeunload`
    listener that calls `event.preventDefault()` and sets `returnValue = ''`; `guard` is
    `<UnsavedChangesGuard when={dirty && !allowed && session !== null} />`, which the form renders once.
  - `UnsavedChangesGuard({ when })`: reads `useContext(UNSAFE_DataRouterContext)`; renders nothing without a data
    router (every `MemoryRouter` test stays as it is); with one, renders `BlockerPrompt`, which calls
    `useBlocker(({ currentLocation, nextLocation }) => whenRef.current && currentLocation.pathname !== nextLocation.pathname)`
    — a **ref read at call time**, because `allowLeave(); navigate()` run in one tick, before React commits the new
    `when` (the blocker function registered is the last committed one) — and,
    while `blocker.state === 'blocked'`, shows `ConfirmDialog` (`common:unsaved.title` "Leave this page?",
    `common:unsaved.body` "What you typed here has not been saved and will be lost.", confirm `common:unsaved.leave`
    "Leave without saving", `confirmVariant="danger"`); confirm → `blocker.proceed()`, cancel → `blocker.reset()`.
  - `allowLeave()` sets a ref and state so the next navigation and unload pass (called right before a form's own
    post-save `navigate()`).
  - `suppressUnloadWarning(): void` (module flag): `applyUpdate()` in `updateStore.ts` calls it before
    `updateSW(true)`, so a reload the user already confirmed in `UpdateBanner` raises no second prompt.
- `App.tsx`: `App` becomes `<RouterProvider router={router} />` with
  `const router = createBrowserRouter([{ path: '/platform/*', element: <RouteChunks><PlatformApp /></RouteChunks> },
  { path: '*', element: <TenantApp /> }])` created once at module level (or lazily in a `useState` initialiser if a
  test imports `App.tsx` without a DOM — implementer check `App.test.tsx`). `AppRoutes`, `appRoutes`, `OFFLINE_SCREENS`
  are unchanged. Keep `void navigate(...)` call sites (data-router `navigate` returns a promise).
  Both root routes get an `errorElement` that renders what a render crash shows today (implementer check: how a render
  error reaches the user and `observability/sentry.ts` now — `ChunkErrorBoundary` sits inside `RouteChunks`; a data
  router otherwise swallows errors into its default error screen). The data-router code joins the initial chunk
  (initial JS is 170 KB of the 200 KB budget, M12): CI's build runs `scripts/check-bundle-size.mjs`; record the new
  figure in the report.

Wired forms (opt-in; nothing else changes): MovementEntry (replace `useDirtyForm(qty !== '' && …)` with
`useUnsavedChanges(same condition)`), ItemForm (`dirty` = `values` differs from `initial` or custom values differ from
`initialCustom`; `allowLeave()` before `navigate('/items')`), TransferNew (any header field changed from its initial
value or any line with an item or quantity; `allowLeave()` before `navigate(`/transfers/${created.id}`)`),
TransferDetail receive (replace its `useDirtyForm` with `useUnsavedChanges`, same condition). Implementer check:
every post-save navigation in MovementEntry (record, correct and request modes) and TransferDetail calls
`allowLeave()` first, or the dirty condition is already false before it navigates. Signed-out forms
(`Login`, `Signup`, `ForgotPassword`, `ResetPassword`, `VerifyEmail`) are not wired.

- [ ] **Step 1: Failing tests** in `pwa/unsavedChanges.test.tsx`, each rendering a tiny form under
  `createMemoryRouter` + `RouterProvider` with an `AuthContext` stub (implementer check: how existing tests stub
  `useAuth`, e.g. `vi.spyOn(auth, 'useAuth')` in `Login.test.tsx`):
  - `asks before leaving a dirty form for another route` (click a `<Link>` → dialog with the title; Leave → new route).
  - `stays on the page when the user cancels`.
  - `does not ask when the form is clean`.
  - `lets the form's own navigation after saving through` (`allowLeave(); navigate('/x')` → no dialog).
  - `does not block when the session ends` (session → null, `<Navigate to="/login">` → arrives, no dialog).
  - `asks the browser before closing the tab while dirty` (`window.dispatchEvent(new Event('beforeunload',
    { cancelable: true }))` → `defaultPrevented` true; clean → false).
  - `a confirmed update reload raises no beforeunload prompt` (`suppressUnloadWarning()` → `defaultPrevented` false).
  - `renders no blocker outside a data router` (under `MemoryRouter`, dirty → no throw, no dialog).
  - Route tests run under `MemoryRouter`, where the guard renders nothing, so each wired form gets one test under
    `createMemoryRouter` + `RouterProvider`: `ItemForm.test.tsx`, `TransferNew.test.tsx`, `MovementEntry.test.tsx`,
    `TransferDetail.test.tsx` each `asks before leaving with unsaved input` (type, click a nav link → dialog) and
    `saves and moves on without asking` (save → next route, no dialog).
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/pwa/unsavedChanges.test.tsx src/routes/ItemForm.test.tsx src/routes/TransferNew.test.tsx src/routes/MovementEntry.test.tsx src/routes/TransferDetail.test.tsx src/App.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per Produces; locale keys `common:unsaved.*`.
- [ ] **Step 4: Run** the command plus `src/routes/MovementEntry.test.tsx src/routes/TransferNew.test.tsx src/routes/TransferDetail.test.tsx src/pwa/UpdateBanner.test.tsx src/pwa/dirtyForms.test.tsx` → PASS; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: E2E check (CI only):** in every `e2e/*.spec.ts`, find steps that type into a wired form (movement
  entry, item form, new transfer, transfer receive) and then leave without saving: a link or nav click, `page.goto`,
  `page.reload`, `goBack`. For an in-app navigation, accept the dialog (`getByRole('button', { name:
  common.unsaved.leave })`); for `goto`/`reload`, implementer check whether Playwright auto-dismisses `beforeunload`
  (it does unless a `dialog` handler is set — confirm in Playwright's docs) and handle it explicitly if not. Name every
  spec changed in the report.
- [ ] **Step 6: Commit** `git add apps/web/src/App.tsx apps/web/src/pwa/unsavedChanges.tsx apps/web/src/pwa/unsavedChanges.test.tsx apps/web/src/pwa/dirtyForm.ts apps/web/src/pwa/updateStore.ts apps/web/src/routes/MovementEntry.tsx apps/web/src/routes/ItemForm.tsx apps/web/src/routes/TransferNew.tsx apps/web/src/routes/TransferDetail.tsx apps/web/src/routes/ItemForm.test.tsx apps/web/src/locales/en/common.json apps/web/src/locales/ar/common.json && git commit -m "feat(web): warn before leaving a form with unsaved input (M22 T5)"` (plus any e2e file touched).

### Task 6: Confirmations that say what happens, and busy states

**Closes:** 01 "Every async action has loading, success, and error states" (ticked only if the Step 6 audit table shows
every async action covered; else a dated note). 01 "Destructive actions … say what will happen" stays **Amended
(D-190)**; its note records the four confirmations and the plan-line copy.

**Files:**
- Modify: `apps/web/src/components/UserRow.tsx`, `apps/web/src/routes/Users.tsx`, `apps/web/src/routes/AssetDetail.tsx`,
  `apps/web/src/routes/ProjectLists.tsx`, `apps/web/src/routes/EditRequests.tsx`, `apps/web/src/routes/Plan.tsx`
  (delete-line copy only), `apps/web/src/components/SignOutButton.tsx`,
  `apps/web/src/locales/{en,ar}/{settings,assets,movements,plan,common}.json` (whichever namespace each screen uses)
- Test: `apps/web/src/routes/Users.test.tsx`, `apps/web/src/routes/Assets.test.tsx`, `apps/web/src/routes/ProjectLists.test.tsx`,
  `apps/web/src/routes/EditRequests.test.tsx`, `apps/web/src/routes/Plan.test.tsx`, `apps/web/src/components/SignOutButton.test.tsx`

**Interfaces:**
- Consumes: `ConfirmDialog` with `busy`/`confirmVariant` (Task 1); `UserRow` props `onDeactivate`
  (`components/UserRow.tsx`); `Users.tsx` `act`; `AssetDetail` `setActive`; `ProjectLists` `onRemove`; `EditRequests`
  `OwnItem.cancel`; `api.deactivateUser`, `api.updateAsset`, `api.removeProjectListEntry`, `api.cancelEditRequest`.
- Produces: no new exports.

Copy (en; ar in the same commit, Western digits; names isolated with `<bdi>` or `isolateName` as the screens already do;
implementer check each consequence against the API before writing it):
- Deactivate user — title "Deactivate {{name}}?", body "They are signed out and cannot sign in until you reactivate
  them. Their records stay." (check: deactivation ends sessions, `ACCOUNT_INACTIVE` in `auth/AuthProvider.tsx`).
- Deactivate asset — "Deactivate {{name}}?", "It cannot be assigned until you reactivate it. It can still be returned,
  and its history stays." (from the `ASSET_INACTIVE` comment in `AssetDetail.tsx`). Reactivate needs no confirmation.
- Remove list entry — "Remove {{value}} from the {{list}} list?", "It is no longer offered for new entries. Movements
  already tagged with it keep it, and you can add it again." (check D-025 and `removeProjectListEntry` keep tags).
- Cancel own edit request — "Cancel this edit request?", "The movement stays as recorded. You can send a new request."
- Delete plan line — the inline confirm gains a sentence before its buttons: "Delete the planned {{qty}} for this
  line? Movements are not affected; you can add the line again." (`plan:deleteQuestion`), and the buttons keep their
  labels. Archive project copy is unchanged (already says what happens).

- [ ] **Step 1: Failing tests:** `Users.test.tsx` `asks before deactivating and says what happens` (click Deactivate
  → dialog text; `api.deactivateUser` not called until confirm; confirm → called once; busy while pending);
  `Assets.test.tsx` `asks before deactivating an asset`; `reactivates without asking`; `ProjectLists.test.tsx`
  `asks before removing a value and shows it busy` (confirm → button `aria-busy="true"` until the call resolves;
  a failure shows the error `Alert`); `EditRequests.test.tsx` `asks before cancelling own request`;
  `Plan.test.tsx` `the delete confirmation says what happens`; `SignOutButton.test.tsx` `is busy while signing out`
  (`logout` pending → `aria-busy="true"`, disabled; resolves → not busy) and `is busy while counting the queue`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/Users.test.tsx src/routes/Assets.test.tsx src/routes/ProjectLists.test.tsx src/routes/EditRequests.test.tsx src/routes/Plan.test.tsx src/components/SignOutButton.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Users: a `deactivating: User | null` state beside `resetting`; `UserRow`'s Deactivate
  calls a new prop `onAskDeactivate(user)` (UserRow stays presentational); the dialog's confirm runs the existing
  `act(target, () => api.deactivateUser(target.id))` with `busy`. AssetDetail: `confirmingDeactivate` state; confirm
  runs `setActive(false)`; `busy={toggling}`. ProjectLists: `removing: Entry | null` and `busy` state; the row's
  Remove opens the dialog; `onRemove` runs with `busy`, closes on success, keeps the dialog closed and shows the error
  on failure. EditRequests `OwnItem`: Cancel opens the dialog; confirm runs `cancel()`. SignOutButton: `busy` state
  around `countOutbox` and `logout` (`loading={busy}`; the accessible name stays "Log out", so e2e selectors hold).
- [ ] **Step 4: Run** → PASS; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add <files above> && git commit -m "feat(web): reversible destructive actions confirm and say what happens; busy states (M22 T6)"`
- [ ] **Step 6: Async-action audit (no code unless a gap is small).** List every async user action:
  `grep -rn "onClick={() => void\|onSubmit={(e[a-z]*) => void" apps/web/src --include=*.tsx | grep -v test`. For each,
  record in the task report: loading shown (`Button loading` / `aria-busy`), success shown (status text, navigation or
  re-read), error shown (`Alert`/field error). Fix any gap that is a one-line `loading` prop in this task (amend the
  commit list, new commit `fix(web): busy state for …`); list larger gaps for the close-out. The table goes into
  `docs/M22-CLOSEOUT.md` (Task 16).

### Task 7: No waterfalls on the item card, Users and Plan

**Closes:** 03 "No waterfalls: parallel requests for independent data" (the three screens the audit named; the close-out
note names them and says no other screen was found chaining an independent read — implementer check: grep for an
`await api.` followed by another `await api.` in one effect across `routes/`).

**Files:**
- Modify: `apps/web/src/routes/ItemCard.tsx`, `apps/web/src/routes/Users.tsx`, `apps/web/src/routes/Plan.tsx`
- Test: `apps/web/src/routes/ItemCard.test.tsx`, `apps/web/src/routes/Users.test.tsx`, `apps/web/src/routes/Plan.test.tsx`

**Interfaces:**
- Consumes: `ItemCard`'s load effect (`Promise.all([api.getItem(id), api.listProjects()])`) and `CardBody.load`
  (`api.itemCard(item.id, { projectId, from, to })`); `session.user.homeProjectId`, `COMPANY_WIDE_ROLES`; Users
  `loadProjects`/`loadUsers`; Plan's `listProjects` effect and `load`.
- Produces (ItemCard, file-local): `type CardPrefetch = { key: string; promise: Promise<ItemCardData> }`;
  `cardKey(itemId: string, scope: { projectId?: string; from?: string; to?: string }): string`
  (`${itemId}|${projectId ?? ''}|${from ?? ''}|${to ?? ''}`). `ItemCard` starts `api.itemCard` in the same effect as
  `getItem`/`listProjects` when the initial scope is known without the project list: from the URL's `projectId`,
  `from`, `to`, else `''` for a company-wide role, else `session.user.homeProjectId` for a scoped role (implementer
  check: for a scoped role `listProjects()` returns only the home project, so `projects[0].id === homeProjectId`; if not,
  prefetch only from the URL). The promise gets a no-op `.catch` (no unhandled rejection) and is passed to `CardBody`
  as `prefetch?: CardPrefetch`. `CardBody.load` uses `prefetch.promise` once when `cardKey(...)` of its first request
  equals `prefetch.key` (a ref marks it used); any other scope (a URL project the list does not offer) reads afresh.

Users and Plan: seed the selection before the list arrives.
- Plan: `useState(() => requestedProjectId ?? homeProjectId ?? '')` so `planVsActual` starts at once. When the list
  arrives and does not hold the seeded id (and the user has not chosen), fall back by today's rules; the stale read's
  answer and error are discarded by the existing `latest` ticket. A provisional read's **error** is shown only once the
  list confirms the id (keep the error with the project id it belongs to and render it only when
  `projects?.some(p => p.id === errorProjectId)`, or when the error is the list's own).
- Users: same pattern with `homeProjectId`, falling back to today's rule (`active.find(home) ?? active[0] ?? all[0]`).
  Implementer check first: company-wide users (the only ones on this route) carry a `homeProjectId` in practice
  (`Users.test.tsx`'s manager fixture has `null`). If they never do, there is no seed to use: leave Users unchanged
  and report it (the users list needs the project id the list chooses; that dependency is real, not a waterfall).

- [ ] **Step 1: Failing tests:** ItemCard `asks for the card once, before the item answers` (hold `getItem` and
  `listProjects` unresolved with deferred promises; assert `api.itemCard` was called once with the scope; resolve
  them; assert still exactly one call and the balance renders); `reads afresh when the URL project is not offered`
  (`?projectId=other` not in the list → two calls, the second with the role's default, no error shown);
  Plan `asks for the plan before the project list answers` (deferred `listProjects`; `planVsActual('home')` called);
  `a requested project the list does not hold shows no error` (`?projectId=x` rejected 403, list without `x` → no
  `Alert`, falls back to home); Users (only if the check above holds) `asks for users before the project list answers`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/ItemCard.test.tsx src/routes/Plan.test.tsx src/routes/Users.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** → PASS; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/routes/ItemCard.tsx apps/web/src/routes/Plan.tsx apps/web/src/routes/Users.tsx apps/web/src/routes/ItemCard.test.tsx apps/web/src/routes/Plan.test.tsx apps/web/src/routes/Users.test.tsx && git commit -m "perf(web): start the item card, plan and users reads in parallel (M22 T7)"`

### Task 8: Messages that name the next step; compression evidence

**Closes:** 01 "Session replaced (`SESSION_REPLACED`), read-only (`SUBSCRIPTION_READ_ONLY`), seat and plan limit errors
each have a dedicated, friendly screen or message with the next step" (ticked if Step 1's review finds every one of the
four with a next step after this task). 03 "Responses compressed (gzip/brotli) and only include needed fields":
**compression half proven; the line stays open** with a dated note ("only include needed fields" is an API review,
not in M22's scope).

**Files:**
- Modify: `apps/web/src/locales/{en,ar}/errors.json`, `docs/ERROR-CODES.md` (generated), `apps/web/security-headers.test.ts`
- Test: `apps/web/src/routes/Login.test.tsx`, `apps/web/src/routes/ChangePassword.test.tsx`,
  `apps/web/src/routes/HomeGate.test.tsx` (substring match; stays green), `apps/web/security-headers.test.ts`

**Interfaces:**
- Consumes: `SESSION_REPLACED`, `SUBSCRIPTION_READ_ONLY`, `SEAT_LIMIT`, `PLAN_PROJECT_LIMIT` texts in
  `locales/{en,ar}/errors.json`; `pnpm docs:errors` (`scripts/error-code-table.mjs`); the Caddyfile site block
  (`apps/web/Caddyfile`, `encode zstd gzip`) and `openBlocksAt` in `security-headers.test.ts`.

Texts:
- `SESSION_REPLACED` en "This account was opened on another device. Sign in again to use it here."; ar
  «تم فتح هذا الحساب على جهاز آخر. سجّل الدخول مرة أخرى لاستخدامه هنا.»
- `SUBSCRIPTION_READ_ONLY` en "Your subscription has expired. You can view data but not change it. A manager can renew
  it under Billing."; ar «انتهى اشتراكك. يمكنك عرض البيانات دون تعديلها. يمكن للمدير تجديده من صفحة الفوترة.»
  (implementer check: the ar Billing nav label in `common.json` and use its exact word).
- `SEAT_LIMIT` and `PLAN_PROJECT_LIMIT` already name a next step: unchanged.

- [ ] **Step 1: Review and failing tests.** Update `Login.test.tsx`'s `it.each` row and `ChangePassword.test.tsx`'s exact
  Arabic `getByText` to the new texts (they now FAIL against the old JSON). Grep for the old read-only text in tests and
  e2e: `grep -rn "You can view data but not change it" apps/web/src e2e` and update exact matches. Add to
  `security-headers.test.ts` `describe('Caddyfile: compression (checklist 03)')`:
  `it('encodes zstd and gzip at the site level, so /api/* responses are compressed too')`: the line
  `encode zstd gzip` sits directly inside the site block (`openBlocksAt(caddyfile, index)` names only the site block)
  and its index is before `handle_path /api/*`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/routes/Login.test.tsx src/routes/ChangePassword.test.tsx security-headers.test.ts` → the two route tests FAIL, the Caddy test PASSES at once (it documents existing config: say so in the report).
- [ ] **Step 3: Implement** the JSON texts; run `pnpm docs:errors`.
- [ ] **Step 4: Run** the command plus `src/routes/HomeGate.test.tsx src/locales/locales.test.ts` → PASS; `pnpm docs:errors:test`; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/locales/en/errors.json apps/web/src/locales/ar/errors.json docs/ERROR-CODES.md apps/web/security-headers.test.ts apps/web/src/routes/Login.test.tsx apps/web/src/routes/ChangePassword.test.tsx && git commit -m "fix(web): session-replaced and read-only messages name the next step; pin site-level compression (M22 T8)"`

### Task 9: APG keyboard patterns: Transfers direction and the pricing interval

**Closes:** 02 "Menus, tabs, and segmented controls follow ARIA Authoring Practices patterns" (with the movement-type
`SegmentedControl` already APG; implementer check: grep `role="tab"\|role="menu"\|aria-pressed` across
`apps/web/src` for any other tab, menu or toggle and list them in the report — fix in this task if found).

**Files:**
- Modify: `apps/web/src/components/ui/SegmentedControl.tsx`, `apps/web/src/routes/Transfers.tsx`,
  `apps/web/src/routes/landing/LandingPricing.tsx`
- Test: `apps/web/src/components/ui/SegmentedControl.test.tsx`, `apps/web/src/routes/Transfers.test.tsx`,
  `apps/web/src/routes/landing/LandingPricing.test.tsx`

**Interfaces:**
- Consumes: `SegmentedControl({ name, value, onChange, options, label })` (`components/ui/SegmentedControl.tsx`).
- Produces: `SegmentedControl` gains `labelHidden?: boolean` (the label `<p>` gets `sr-only`; `aria-labelledby` unchanged)
  and `variant?: 'choice' | 'toggle'` (default `choice` = today's classes; `toggle` = LandingPricing's current container
  `mx-auto flex w-fit rounded-control border border-slate-200 bg-white p-1` and option classes, checked
  `bg-brand-700 text-white`, unchecked `text-ink-muted hover:bg-slate-100`).

- [ ] **Step 1: Failing tests:** `SegmentedControl.test.tsx` `hides the label visually but keeps the group named`;
  `the toggle variant keeps roving tabindex`. `Transfers.test.tsx`: replace the `role="tab"` assertions with
  `getByRole('radiogroup', { name: 'Transfer direction' })` and `getAllByRole('radio')`; add `arrow keys change the
  direction and reload the list` (ArrowRight from Incoming → Outgoing checked and focused, `listTransfers` called with
  `direction: 'outgoing'`), `arrow keys follow the visual order in Arabic`, `a slow answer for the previous direction
  does not replace the current list` (deferred first call resolved after the second). `LandingPricing.test.tsx`
  `arrow keys switch monthly and annual` and `Home and End jump to the ends`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/ui/SegmentedControl.test.tsx src/routes/Transfers.test.tsx src/routes/landing/LandingPricing.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Transfers: the tablist becomes `<SegmentedControl name="transfer-direction"
  label={t('transfers:tabs.label')} labelHidden value={tab} onChange={(v) => setTab(v as Tab)} options={tabs.map(...)} />`;
  `load` gets a latest-wins ticket (`useRef` counter, as `Plan.tsx` `latest`), so an answer for a previous direction is
  dropped. `?tab=incoming` still selects Incoming. LandingPricing: the hand-built radiogroup becomes
  `<SegmentedControl variant="toggle" labelHidden … />` with the same `pricing.intervalLabel` name.
- [ ] **Step 4: Run** → PASS; root `pnpm lint`; root `pnpm typecheck`. The landing is in the initial chunk: CI's build
  runs `check-bundle-size.mjs`; note the delta is one small component.
- [ ] **Step 5: Commit** `git add apps/web/src/components/ui/SegmentedControl.tsx apps/web/src/components/ui/SegmentedControl.test.tsx apps/web/src/routes/Transfers.tsx apps/web/src/routes/Transfers.test.tsx apps/web/src/routes/landing/LandingPricing.tsx apps/web/src/routes/landing/LandingPricing.test.tsx && git commit -m "feat(web): transfers direction and pricing interval follow the APG radio pattern (M22 T9)"`

### Task 10: Skeletons for list loads

**Closes:** 01 "Skeletons for page loads; spinners only for short actions".

**Files:**
- Create: `apps/web/src/components/ui/TableSkeleton.tsx`
- Modify: `apps/web/src/components/ui/LoadingStatus.tsx`
- Test: `apps/web/src/components/ui/LoadingStatus.test.tsx` (create), `apps/web/src/routes/Catalog.test.tsx`,
  `apps/web/src/routes/Plan.test.tsx` (stay green)

**Interfaces:**
- Consumes: `LoadingStatus()` at its 8 call sites (`Alerts`, `Assets`, `Catalog`, `ItemCard` ×2, `Plan`, `Transfers`,
  `Users`); `PageSkeleton` styling (`motion-safe:animate-pulse`, `bg-slate-200`, `rounded-control`).
- Produces: `TableSkeleton({ rows = 5 }: { rows?: number })`: `aria-hidden` blocks, one header bar and `rows` row bars,
  `motion-safe:animate-pulse`. `LoadingStatus({ rows }: { rows?: number })` renders
  `<div role="status"><span className="sr-only">{t('loading')}</span><TableSkeleton rows={rows} /></div>`: one status,
  text exactly "Loading" (so `/^Loading$/` assertions hold), the skeleton visible. Call sites unchanged; the pages keep
  `Page busy`.

- [ ] **Step 1: Failing test** `LoadingStatus.test.tsx`: `shows a skeleton and says Loading once`
  (`getByRole('status')` text `/^Loading$/`; a `[data-testid="table-skeleton"]` with `aria-hidden="true"` and 5 rows);
  `pulses only when motion is allowed` (class `motion-safe:animate-pulse`); ar text «جارٍ التحميل».
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/ui/LoadingStatus.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it plus `src/routes/Catalog.test.tsx src/routes/Plan.test.tsx src/routes/Alerts.test.tsx src/routes/Assets.test.tsx src/routes/Transfers.test.tsx src/routes/Users.test.tsx src/routes/ItemCard.test.tsx` → PASS; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/components/ui/TableSkeleton.tsx apps/web/src/components/ui/LoadingStatus.tsx apps/web/src/components/ui/LoadingStatus.test.tsx && git commit -m "feat(web): list screens show a table skeleton while their first page loads (M22 T10)"`

### Task 11: Currency label on dashboard money and report money columns

**Closes:** 06 "Currency label "KES" / "شلن" from translations, placement correct in each direction" (with `ItemCard`'s
`Figure`, the entry screens' labels and the new RTL tests).

**Files:**
- Modify: `apps/web/src/components/ui/StatTile.tsx`, `apps/web/src/routes/Dashboard.tsx`, `apps/web/src/routes/Reports.tsx`
- Test: `apps/web/src/components/ui/StatTile.test.tsx`, `apps/web/src/routes/Dashboard.test.tsx`, `apps/web/src/routes/Reports.test.tsx`

**Interfaces:**
- Consumes: `useCompanyCurrency()` (`auth/AuthProvider.tsx`), `common:currency.*` (`locales/{en,ar}/common.json`),
  the `Figure` pattern in `routes/ItemCard.tsx` (`<bdi className="ms-1 text-sm font-semibold text-ink-muted">`),
  `Reports.tsx` `isNumeric`, the table header map and the totals row.
- Produces: `StatTile` gains `unit?: string`, rendered after the value inside the value line as
  `<bdi data-testid="stat-unit" className="ms-1 text-sm font-semibold text-ink-muted">{unit}</bdi>`.

- [ ] **Step 1: Failing tests:** `StatTile.test.tsx` `renders a unit after the value`; `Dashboard.test.tsx`
  `shows the currency label on the stock value and in-transit tiles and on each project value` and
  `shows the currency label after the value in Arabic` (ar, company currency KES → «شلن» in a `<bdi>` that follows the
  value element in DOM order); `Reports.test.tsx` `money column headers carry the company currency` (a `money` column's
  `<th>` contains the server label then `<bdi>(KES)</bdi>`; a `qty` column's does not) and the same in ar with «(شلن)».
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/ui/StatTile.test.tsx src/routes/Dashboard.test.tsx src/routes/Reports.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Dashboard: `unit={t(`common:currency.${currency}`)}` on `stockValue` and `inTransit`
  tiles; the value-by-project amount gets the same trailing `<bdi>`. Reports: a `money` column header renders
  `{c.label} <bdi className="text-ink-muted">({currencyLabel})</bdi>` (the parentheses inside the `<bdi>`, so they
  mirror with the word); cells stay bare figures; the on-screen table only (PDF and Excel already carry a currency
  line, D-073).
- [ ] **Step 4: Run** → PASS; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/components/ui/StatTile.tsx apps/web/src/components/ui/StatTile.test.tsx apps/web/src/routes/Dashboard.tsx apps/web/src/routes/Dashboard.test.tsx apps/web/src/routes/Reports.tsx apps/web/src/routes/Reports.test.tsx && git commit -m "feat(web): money on the dashboard and in report tables carries the company currency (M22 T11)"`

### Task 12: An index for cached balances

**Closes:** none fully. 03 "Indexed lookups for item search and balances" gets a dated note: balances use a keyed
lookup built once per snapshot; item search stays a scan over memoised folded keys (`offline/search.ts`), so the line
stays open (D-190's definition). The close-out lists it for an owner ruling.

**Files:**
- Create: `apps/web/src/offline/balanceIndex.ts`, `apps/web/src/offline/balanceIndex.test.ts`
- Modify: `apps/web/src/offline/reference.ts` (`cachedBalance`), `apps/web/src/offline/session.ts` (`clearSessionData`)

**Interfaces:**
- Consumes: `CachedReference` (`offline/reference.ts`: `userId`, `asOf`, `data.balances[{ projectId, itemId, qty }]`),
  `dec` (`@raseed/shared`); `clearSessionData` calls `clearSearchMemo()` today (`offline/session.ts`).
- Produces (`balanceIndex.ts`, no imports from `session.ts` or `reference.ts`, so no import cycle):
  `balanceQty(reference: Pick<CachedReference, 'userId' | 'asOf' | 'data'>, projectId: string, itemId: string): string | undefined`
  — keeps one `Map<string, string>` keyed `${projectId}|${itemId}` with the snapshot key `${userId}|${asOf}` it was
  built for; rebuilds only when that key changes (the snapshot is read afresh from IndexedDB each time, so object
  identity cannot be the key, as `search.ts` explains). Implementer check: nothing writes `data.balances` without a new
  `asOf` (`refreshReference` replaces the whole row; `markReferenceStaleInTransaction` changes only `fetchedAt`), and no
  test fixture reuses one `asOf` for different balances; if either fails, key on content
  (`balances.length` plus a cheap hash) as `search.ts` keys on content. `clearBalanceIndex(): void`. `cachedBalance` becomes
  `const qty = balanceQty(reference, projectId, itemId); return qty === undefined ? '0' : dec(qty).toString();`.

- [ ] **Step 1: Failing tests** `balanceIndex.test.ts`: `finds a balance by project and item`; `keeps two projects
  apart for the same item`; `answers undefined for a missing key` (and `cachedBalance` gives `'0'`); `builds the index
  once per snapshot` (spy: call twice with equal `userId|asOf` but new array objects → the `Map` is built once, e.g.
  expose a `buildCount()` for tests or spy on a module-level builder); `rebuilds for a new snapshot`;
  `clearBalanceIndex forgets the snapshot`.
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/offline/balanceIndex.test.ts` → FAIL.
- [ ] **Step 3: Implement**; `clearSessionData` also calls `clearBalanceIndex()`.
- [ ] **Step 4: Run** it plus `src/offline/session.test.ts src/offline/sync.test.ts src/routes/MovementEntry.offline.test.tsx` → PASS; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/offline/balanceIndex.ts apps/web/src/offline/balanceIndex.test.ts apps/web/src/offline/reference.ts apps/web/src/offline/session.ts && git commit -m "perf(web): cached balances looked up by key, built once per snapshot (M22 T12)"`

### Task 13: Fonts: `unicode-range` faces and metric-matched fallbacks

**Closes:** 03 "Fonts self-hosted, subset; Arabic font loaded only when Arabic is active or present" (per D-190's fonts
ruling). 03 "`font-display: swap` with metric-matched fallbacks": **stays open** with a dated note unless the
platforms check out: Android has no `Arial` (the fallback there is unadjusted `system-ui`), Safari may lack the override
descriptors, and the Arabic `size-adjust` is approximate. The close-out offers it to the owner as an Amended ruling
("matched where `Arial` exists").

**Files:**
- Modify: `apps/web/src/index.css`, `apps/web/tailwind.config.ts`
- Test: `apps/web/src/fonts.test.ts` (create; `// @vitest-environment node`, like `src/focusOutline.test.ts`),
  `apps/web/src/components/ui/tokens.test.ts` (if it pins `fontFamily.sans`)

**Interfaces:**
- Consumes: the four woff2 files `@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-{400,600}-normal.woff2` and
  `@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-{400,600}-normal.woff2`; the ranges in each
  package's `unicode.json` (`latin`, `arabic`); `scripts/check-sw.mjs` (every built woff2 precached; one file per subset
  prefix) and `pwaOptions.workbox.globPatterns` (woff2 precached) — both unchanged, so both faces stay precached
  (D-190).
- Produces, in `index.css` (replacing the four `@import '@fontsource/…'` lines, before `@tailwind base`):
  - Four `@font-face` rules: family `'IBM Plex Sans'` (weights 400, 600) with `src: url('@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2') format('woff2')`
    and the `latin` range `U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD`;
    family `'IBM Plex Sans Arabic'` (400, 600) with the `arabic` range copied verbatim from
    `ibm-plex-sans-arabic/unicode.json`. All `font-style: normal; font-display: swap`. No woff fallback (the browser
    floor, D-102, reads woff2). Implementer check: that Vite resolves a bare package path in a CSS `url()` (read Vite's CSS `url()`
    resolution docs); if not, use the path relative to `index.css` (`../node_modules/@fontsource/...`). Builds run in
    CI, not locally: CI's build proves it (`check-sw.mjs` fails when a subset's woff2 is missing from `dist/assets`).
  - Four fallback faces, each limited to its script with the same `unicode-range` as its family:

    | family | weight | src | size-adjust | ascent-override | descent-override | line-gap-override |
    |---|---|---|---|---|---|---|
    | `'IBM Plex Sans Fallback'` | 400 | `local('Arial'), local('ArialMT')` | 101.04% | 101.44% | 27.22% | 0% |
    | `'IBM Plex Sans Fallback'` | 600 | `local('Arial Bold'), local('Arial-BoldMT')` | 97.48% | 105.15% | 28.21% | 0% |
    | `'IBM Plex Sans Arabic Fallback'` | 400 | `local('Arial'), local('ArialMT')` | 115.84% | 93.66% | 35.82% | 0% |
    | `'IBM Plex Sans Arabic Fallback'` | 600 | `local('Arial Bold'), local('Arial-BoldMT')` | 122.22% | 88.77% | 33.95% | 0% |

    How the values were found (2026-12-18, while writing this plan; a throwaway script, not kept): it read the
    fontsource `.woff` twins of the four files (zlib tables; `head.unitsPerEm` 1000, `hhea` ascender/descender/lineGap
    Latin 1025/-275/0 and Arabic 1085/-415/0, equal to the OS/2 typo metrics with USE_TYPO_METRICS set) and Windows'
    `arial.ttf`/`arialbd.ttf` (2048 upm, 1854/-434/67). `size-adjust` = Plex's mean advance ÷ Arial's mean advance over a
    sample string (Latin: a pangram plus digits and app words; Arabic: app words); each override = Plex metric ÷
    (unitsPerEm × size-adjust), as next/font computes them. Arial ships Arabic glyphs on Windows and macOS, so one local
    face serves both scripts, with per-script values. The **Arabic `size-adjust` is approximate**: the script measured
    isolated-form advances from `cmap`, not shaped, joined text; the vertical overrides are exact. Values come from this
    machine's Arial (Windows); macOS's Arial has the same metrics tables (implementer check not needed for the tables,
    but note it). Safari: implementer check on MDN whether Safari supports `ascent-override`/`descent-override`/
    `line-gap-override` (it supports `size-adjust` from 17); where it does not, the fallback is only size-matched there.
  - `tailwind.config.ts` `fontFamily.sans`: `['"IBM Plex Sans"', '"IBM Plex Sans Arabic"', '"IBM Plex Sans Fallback"',
    '"IBM Plex Sans Arabic Fallback"', 'system-ui', 'sans-serif']`.

- [ ] **Step 1: Failing test** `src/fonts.test.ts` (reads `index.css` source with `readFileSync`, parses with
  `postcss.parse`): `declares the four Plex faces with font-display swap and a unicode-range` (each `@font-face` for
  `IBM Plex Sans`/`IBM Plex Sans Arabic` has `font-display: swap` and the exact range from the package's
  `unicode.json`, read in the test from `node_modules/@fontsource/*/unicode.json`, so a fontsource bump that changes a
  range fails here); `imports no fontsource stylesheet`; `limits each fallback face to its script` (the fallback faces'
  `unicode-range` equals their family's); `the fallback faces carry the metric overrides` (each of the four has
  `size-adjust`, `ascent-override`, `descent-override`, `line-gap-override`); `the sans stack puts the fallbacks
  before system-ui` (import `tailwind.config`).
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/fonts.test.ts src/focusOutline.test.ts src/components/ui/tokens.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; root `pnpm lint` (`lint:rtl` scans CSS; `font-display`/overrides are not physical
  properties); root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/src/index.css apps/web/tailwind.config.ts apps/web/src/fonts.test.ts && git commit -m "perf(web): font faces by unicode-range with metric-matched Arial fallbacks (M22 T13)"` (plus `tokens.test.ts` if touched).

### Task 14: An Arabic manifest, swapped with the language

**Closes:** 05 "Web app manifest: name, short_name ("Raseed" / "رصيد"), icons (192, 512, maskable), `start_url`,
`display: standalone`, `theme_color`, `background_color`, `lang`, `dir`".

**Files:**
- Create: `apps/web/public/manifest-ar.webmanifest`, `apps/web/src/pwa/manifestLink.test.ts`
- Modify: `apps/web/src/i18n/index.ts` (`applyDocumentDirection`), `apps/web/Caddyfile` (`@revalidate`),
  `apps/web/src/pwa/pwaConfig.test.ts`, `apps/web/vite.config.ts` (comment only: "English only" no longer true)
- Test: `apps/web/src/pwa/pwaConfig.test.ts`, `apps/web/src/pwa/manifestLink.test.ts`, `apps/web/src/i18n/i18n.test.ts`
  (stays green), `apps/web/security-headers.test.ts` (stays green)

**Interfaces:**
- Consumes: `pwaOptions.manifest` (`vite.config.ts`); `applyDocumentDirection(locale)` (`i18n/index.ts`), called by
  `initI18n` (every load and reload) and `setLocale` (every switch); `common:app.name` «رصيد», `common:app.tagline`
  «إدارة المخازن والمشاريع»; Arabic shortcut names from `common.json` `nav.movements` «تسجيل حركة» and
  `transfers.json` (implementer check for an "Incoming transfers" phrase; else compose from `transfers:title` and
  `transfers:tabs.incoming` and get it right in Arabic grammar); the injected `<link rel="manifest"
  href="/manifest.webmanifest">` and `<meta name="apple-mobile-web-app-title" content="Raseed">` (`index.html`).
- Produces:
  - `public/manifest-ar.webmanifest`: the English manifest's fields with `name: "رصيد"`, `short_name: "رصيد"`,
    `description: "إدارة المخازن والمشاريع"`, `lang: "ar"`, `dir: "rtl"`, Arabic shortcut names; **same** `id: "/"`,
    `start_url`, `display`, colours, icons and shortcut URLs (one app identity).
  - In `i18n/index.ts`: `export const MANIFEST_HREF: Record<LocaleValue, string> = { en: '/manifest.webmanifest', ar: '/manifest-ar.webmanifest' }`
    and `applyManifest(locale: LocaleValue): void` (sets the `href` of `link[rel="manifest"]` when present, and the
    `apple-mobile-web-app-title` meta to `Raseed`/«رصيد»), called from `applyDocumentDirection`.
  - Caddyfile: `/manifest-ar.webmanifest` joins the `@revalidate path` list.
  - Precache: the file is under `public/` and matches `globPatterns` (`webmanifest`), so Workbox precaches it with no
    config change.

- [ ] **Step 1: Failing tests.** `pwaConfig.test.ts` `the Arabic manifest matches the English one except language
  fields` (read `public/manifest-ar.webmanifest` with `readFileSync`; `omit(name, short_name, description, lang, dir,
  shortcuts[].name)` deep-equals the same omission of `pwaOptions.manifest`; `short_name === 'رصيد'`, `lang 'ar'`,
  `dir 'rtl'`, `id '/'`); `precaches the Arabic manifest` (globPatterns includes `webmanifest` and the file is under
  `public/`). `manifestLink.test.ts`: `points the manifest link at the Arabic manifest in Arabic and back`
  (a `<link rel="manifest">` in `document.head`; `applyDocumentDirection('ar')` → href ends `/manifest-ar.webmanifest`;
  `'en'` → `/manifest.webmanifest`); `does nothing without a manifest link` (dev server); `swaps the iOS title`.
  `security-headers.test.ts` (or `pwaConfig.test.ts`): `revalidates both manifests` (the `@revalidate` line lists both).
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/pwa/pwaConfig.test.ts src/pwa/manifestLink.test.ts security-headers.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it plus `src/i18n/i18n.test.ts src/i18n/i18n.lazy.test.ts` → PASS; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add apps/web/public/manifest-ar.webmanifest apps/web/src/i18n/index.ts apps/web/Caddyfile apps/web/vite.config.ts apps/web/src/pwa/pwaConfig.test.ts apps/web/src/pwa/manifestLink.test.ts apps/web/security-headers.test.ts && git commit -m "feat(web): an Arabic web app manifest, linked while the UI is Arabic (M22 T14)"`

Known limit (for D-191): an app already installed keeps the name the OS recorded at install; Chrome's manifest update
check may or may not follow a changed manifest URL (implementer check in Chrome's docs; record what it does). A
reinstall shows the language in use at install time.

### Task 15: The banner stack no longer shifts the page

**Closes:** none yet. 03 "CLS under 0.1" gets a dated note: the cause named in M12 is removed (test below); the line is
ticked only after the M25 Lighthouse run measures the dashboard under 0.1.

**Files:**
- Create: `apps/web/src/components/shell/useShellSettled.ts`, `apps/web/src/components/shell/useShellSettled.test.tsx`
- Modify: `apps/web/src/App.tsx` (`TenantApp` mounts `ShellSettleProvider`), `apps/web/src/auth/SubscriptionProvider.tsx`, `apps/web/src/auth/alertStore.ts`,
  `apps/web/src/components/AlertBanner.tsx`, `apps/web/src/components/shell/AppShell.tsx`,
  `apps/web/src/components/shell/LegalStatus.tsx` (only if its first read can mount `TermsNotice`)
- Test: `apps/web/src/components/shell/AppShell.test.tsx`, `apps/web/src/components/AlertBanner.test.tsx`,
  `apps/web/src/components/SubscriptionBanner.test.tsx`, `apps/web/src/components/VerificationBanner.test.tsx` (stay green)

**Approach (chosen after reading the code; recorded in D-191).** The banners that arrive late are driven by `/me`
(`SubscriptionProvider`: `SubscriptionBanner`, `VerificationBanner`, `MfaNudgeBanner`) and by the alerts read
(`AlertBanner` → `auth/alertStore`), and on a manager's account possibly `LegalStatus` (`TermsNotice`). Both stores live
above `AppShell` (in `TenantApp`) and survive navigations, so the shift happens on the **first** signed-in load of a
page view only — exactly what Lighthouse measures on a cold load. Reserving space from cached state would not help a cold
load, and reserving fixed space would waste it on every screen. So: on the first load, the shell renders the header at
once and holds the **content area** (banners plus the route's `<main>`) hidden until the first `/me` and first alerts
read have settled — answered or failed — capped at `SHELL_SETTLE_CAP_MS = 800` (controller ruling: 800, not 1500, to limit the LCP cost; M25 measures both), and never offline. The route's content
is **mounted** while hidden (`hidden` on its wrapper), so its own reads start in parallel; banners and content then
appear in the same frame, which is not a layout shift (content appearing is not a shift; content moving is). While held,
the shell shows `LoadingStatus` (Task 10) in the content area. Urgent banners are never hidden once the hold ends.
LCP cost: on a cold load the main content paints at `max(dashboard data, /me, /alerts)` instead of `dashboard data`;
the three reads run in parallel from the same moment, so the added delay is the gap between them, at most 800 ms. The
M25 Lighthouse run measures both CLS and LCP; if LCP worsens, D-191 says so.

**Interfaces:**
- Consumes: `SubscriptionProvider.refetch` (`auth/SubscriptionProvider.tsx`), `useSubscription()`
  (`auth/useSubscription.ts`, implementer check of the hook's file), `useAuth().offline`, `alertStore`
  (`readKnown`/`writeKnown`/`ownerKey`), `AlertBanner`'s failed-read path (`setFailed(true)`), `RouteFocus`
  (`components/RouteFocus.tsx`) and the skip link's `#main` target (must not focus a hidden element — implementer check:
  `RouteFocus` focuses after route change; when the content is hidden, defer that focus until it shows).
- Produces:
  - `SubscriptionProvider` context gains `meSettled: boolean`: false until the first `refetch` for the current user
    resolves or throws; true when offline or with no user.
  - `alertStore` gains `markSettled(forOwner: string): void` and `isSettled(forOwner: string | null): boolean`
    (`writeKnown` marks settled; `AlertBanner` calls `markSettled` on a failed read; `clearKnown` clears it).
  - `ShellSettleProvider` (mounted in `App.tsx` `TenantApp`, inside `HomeProjectProvider`) and
    `useShellSettled(): boolean` (`components/shell/useShellSettled.ts`). **Without the provider the hook returns true**
    (no hold), and `meSettled` defaults to true outside `SubscriptionProvider`: route tests render the real `AppShell`
    (no test mocks it) and must not start waiting. With the provider: true when `offline`, or
    `meSettled && isSettled(owner)` (plus LegalStatus's first read if it can mount a banner), or the cap elapsed since
    the hook first mounted for this owner; once true for an owner it stays true (module-level `settledFor` owner key), so
    later navigations never hold.
  - `AppShell`: `const settled = useShellSettled();` wraps the banners and `{children}` in
    `<div hidden={!settled}>`; renders `{!settled && <LoadingStatus />}` in their place. The wrapper carries **no
    display utility** (`flex`, `contents`, `block` override `[hidden]` while jsdom's attribute test still passes); the
    content column is `flex flex-col` today, so implementer check that the wrapper keeps the layout (`min-w-0
    flex-1`-style classes only on an inner element, or `display: contents` applied only when shown).

- [ ] **Step 1: Failing tests** (`useShellSettled.test.tsx` with fake timers, and `AppShell.test.tsx`):
  `does not hold without the provider` (plain `AppShell` render: content visible at once);
  `holds the page until the first /me and alerts read settle` (inside `ShellSettleProvider`; both pending → content wrapper `hidden`, a status says
  Loading; resolve `/me` → still hidden; resolve alerts → shown with the banner already in place); `a failed read
  settles too`; `shows the page after the cap` (advance 800 ms); `does not hold offline`; `does not hold on the next
  navigation` (unmount and remount the shell for the same owner → not hidden on first render); `a new user is held
  again` (different owner key); `the route's content mounts while held` (its fetch spy was called while hidden).
- [ ] **Step 2: Run** `pnpm --filter @raseed/web exec vitest run src/components/shell/useShellSettled.test.tsx src/components/shell/AppShell.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it plus `src/components/AlertBanner.test.tsx src/components/SubscriptionBanner.test.tsx src/components/VerificationBanner.test.tsx src/components/MfaNudgeBanner.test.tsx src/components/RouteFocus.test.tsx src/components/shell/skipLinkTarget.test.ts src/routes/Dashboard.test.tsx` → PASS; root `pnpm lint`; root `pnpm typecheck`.
- [ ] **Step 5: E2E check (CI only):** specs that assert a banner or `#main` immediately after sign-in already wait with
  `expect(...).toBeVisible()`; no change expected. If CI shows a spec reading content during the hold, wait on the
  content, never on a timeout.
- [ ] **Step 6: Commit** `git add apps/web/src/components/shell/useShellSettled.ts apps/web/src/components/shell/useShellSettled.test.tsx apps/web/src/components/shell/AppShell.tsx apps/web/src/components/shell/AppShell.test.tsx apps/web/src/auth/SubscriptionProvider.tsx apps/web/src/auth/alertStore.ts apps/web/src/components/AlertBanner.tsx apps/web/src/App.tsx && git commit -m "perf(web): the shell shows banners and content together on the first load (M22 T15)"` (plus `LegalStatus.tsx` if touched).

### Task 16: Checklist notes and close-out

**Closes:** records every line above.

**Files:**
- Modify: `docs/raseed-checklists/01-product-ux-and-app-design.md`, `02-accessibility.md`, `03-frontend-performance.md`,
  `05-devices-browsers-and-pwa-install.md`, `06-internationalization-and-rtl.md`, `docs/DECISIONS.md` (D-191 at the
  top), `docs/AGENT-HANDOVER.md` §1 (M22 merged, not released), `docs/runbooks/release-qa.md` (M22 checks)
- Create: `docs/M22-CLOSEOUT.md`

- [ ] **Step 1: Checklist lines.** For each line, a dated note `*2026-12-NN M22: …*` citing file, symbol and test name
  (no SHAs needed; symbols, per CLAUDE.md). Tick only what the repo proves whole (D-190 part 1):

  | Line | Expected outcome |
  |---|---|
  | 01 Inline validation on blur | Tick if Task 4's reviewer accepted long-forms-only; else note naming the forms. Note: ItemForm's per-field text is the generic `VALIDATION_FAILED` message (`itemFieldErrors`), as on submit |
  | 01 Unsaved changes warning | Tick (Task 5) |
  | 01 Every async action has loading, success, and error states | Tick only if Task 6's audit table has no gap |
  | 01 Skeletons for page loads | Tick (Task 10) |
  | 01 Destructive actions | Stays open, `Amended (D-190)`; note lists the four confirmations and the plan-line copy |
  | 01 Session replaced, read-only, seat and plan limit | Tick if Task 8's review covered all four |
  | 02 Menus, tabs, and segmented controls | Tick (Task 9) if its grep found no other pattern |
  | 02 Required fields indicated in text | Tick (Tasks 1 to 4) |
  | 02 Errors announced … error summary | Tick (Tasks 1 to 3) |
  | 03 CLS under 0.1 | Open; note: cause removed (Task 15), measurement in M25 |
  | 03 No waterfalls | Tick (Task 7) with the grep result; note Users if it was a no-op |
  | 03 Responses compressed … only needed fields | Open; note: compression pinned (Task 8), fields not reviewed |
  | 03 Fonts self-hosted, subset; Arabic … | Tick (Task 13, D-190 fonts ruling) |
  | 03 `font-display: swap` with metric-matched fallbacks | Open with the Android/Safari/approximate-Arabic note (Task 13); offered as Amended |
  | 03 Indexed lookups for item search and balances | Open; note: balances keyed (Task 12), search scans |
  | 05 Web app manifest | Tick (Task 14) |
  | 06 Currency label | Tick (Task 11) |

- [ ] **Step 2: D-191** (only for the non-obvious choices): the data-router switch and the opt-in guard (why not
  `hasDirtyForm()`); the shell hold for CLS (why not cached reservation; the cap; the LCP cost); the static Arabic
  manifest swapped in `applyDocumentDirection` (same `id`, the installed-name limit); fallback metrics measured against
  Arial (Android unadjusted). Also, for the owner to rule on (surfaced in the close-out, not decided here): whether item
  search as a memoised scan satisfies 03 "Indexed lookups".
- [ ] **Step 3: `docs/M22-CLOSEOUT.md`:** what each task delivered (symbols, tests), Task 6's audit table, every
  implementer-check answer, the lines left open and why, the e2e specs touched, and that M22 has no API change and no
  migration (the rollback drill can run on its release).
- [ ] **Step 4:** root `pnpm lint` (docs are linted for banned phrases by `lint:root`, implementer check), root
  `pnpm typecheck`.
- [ ] **Step 5: Commit** `git add docs/raseed-checklists docs/DECISIONS.md docs/M22-CLOSEOUT.md docs/AGENT-HANDOVER.md docs/runbooks/release-qa.md && git commit -m "docs(m22): checklist notes, D-191, close-out"`
- [ ] **Step 6:** push the branch and open the PR to `master`; read the `gate` check (CI runs the full web, API and
  Playwright suites). Fix forward on the branch until green.

## Seams for the final review

| Producer | Consumer | What crosses |
|---|---|---|
| T1 `Field`/`SelectField required`, `error` | T2, T3, T4 | `aria-required`, `${id}-error` ids linked by `aria-describedby` |
| T1 `ErrorSummary` | T2, T3 | `fieldId` must equal the control's real `id` |
| T1 `blurUpdate`, `useChangedFields` | T2, T3 | blur validates only changed fields; server errors kept |
| T1 `ConfirmDialog busy/confirmVariant` | T5, T6 | busy disables cancel |
| T5 `useUnsavedChanges.allowLeave` | T2/T3 forms' post-save `navigate` | called before every own navigation |
| T5 `suppressUnloadWarning` | `pwa/updateStore.ts` `applyUpdate` | confirmed reload passes |
| T10 `LoadingStatus` | T15 `AppShell` hold | one status, text "Loading" |
| T15 `meSettled`, `alertStore.isSettled` | `useShellSettled` | first settle per owner; never offline |
| T14 `applyManifest` | `initI18n`, `setLocale` (via `applyDocumentDirection`) | the manifest href per locale |
