# M3a close-out — company timezone, project lists, plans, assets, alerts

Written at the end of the M3a session so the next one can start from this file rather than from
the ledger. Branch `m3a-plans-assets-alerts`, off `master` at the M2 merge `9b28439`; 34 commits
including the browser e2e, the final review's fix wave (rulings M3a-R10 to M3a-R14) and this
close-out. M3 was split in two: M3a is the data and the
screens below, M3b is the dashboard, the reports and their PDF and Excel exports.

The binding spec is still `HANDOVER.md`. Where this file disagrees with it, HANDOVER wins.

## State of the suites

All run on `861e371` (the last code commit of the final review's fix wave; this file is docs only), step by step rather than in
one chain to keep memory bounded, each step green before the next: `pnpm lint`, `pnpm typecheck`,
`pnpm build`, `pnpm --filter @raseed/shared test`, `pnpm --filter @raseed/api test`,
`pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1`, `pnpm --filter @raseed/api test:e2e`,
`pnpm test:e2e:guard`, `pnpm test:e2e:browser`. The chain form,
`pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm --filter @raseed/api test:e2e && pnpm test:e2e:guard && pnpm test:e2e:browser`,
runs the same suites.

| suite | count | command |
|---|---|---|
| shared | 92 across 10 files | `pnpm --filter @raseed/shared test` |
| api unit | 219 across 20 suites | `pnpm --filter @raseed/api test` |
| web | 529 across 40 files | `pnpm --filter @raseed/web test` |
| api e2e | 642 across 34 suites | `pnpm --filter @raseed/api test:e2e` |
| RTL gate | clean (`logical-css: ok`) | `pnpm lint:rtl` (inside `pnpm lint`) |
| database guard | 5 | `pnpm test:e2e:guard` |
| browser | 7 (the 6 from M0–M2, plus 1 in `e2e/m3a-flow.spec.ts`) | `pnpm test:e2e:browser` |

`pnpm lint` (which includes `lint:rtl` and `lint:root`), `pnpm typecheck` and `pnpm build` are
clean. 1,494 tests, from 1,267 at the end of M2. The api e2e ran at 23:02 UTC, inside the
21:00–24:00 UTC window where the back-date boundary test used to fail before ruling M3a-R9 moved
its boundary into company days.

**Never run `pnpm dev` or any API watcher.** It locks the Prisma engine DLL
(`query_engine-windows.dll.node`) and every later `prisma generate` fails with `EPERM`.
`pnpm test:e2e:browser` starting its own servers is fine: it builds and previews.

## What M3a delivered

- **One clock (D-024).** Every day the server computes (back-date limits, the card's date window,
  alert boundaries, plan and asset dates) is a day in `Company.timezone`, and every day the web
  shows is the same day. The company settings screen sets the timezone, the back-date limit, the
  expiry-alert days and the transfer-overdue days. D-017's two clocks are superseded.
- **Project lists (D-025).** A project's BLOCK, FLOOR and ELEMENT lists, kept by the stores
  manager at `/settings/projects/:projectId/lists`. While a list is empty the issue takes free
  text, as in M1; once it has entries the server accepts only listed values, matched ignoring case
  and stored in the list's spelling, and the entry screen offers them as a select.
- **Plans and the over-plan approval (D-026).** Plan lines per project (item, block?, element?,
  planned quantity), kept by the stores manager on `/plan`, which every role reads: planned, issued,
  returned, actual, remaining and % used from the server, an overrun row in red. With the project's
  `requireApprovalOverPlan` (a toggle on the projects screen, beside `storekeeperCanEnterPrices`),
  a storekeeper's issue past a line is refused `PLAN_APPROVAL_REQUIRED`, and so is her direct
  correction of an issue past it; plan matching ignores the case of block and element;
  the entry screen offers "Request approval", which files an `ISSUE` edit request, and the stores
  manager's approval on `/edit-requests` creates the issue as the approver.
- **Expiry and minimums.** Items can track expiry, and a receipt then carries its expiry date
  (kept through corrections and edit requests). An item's minimum quantity can be overridden per
  project.
- **Assets (D-028).** `/assets` and `/assets/:id`: total, assigned out, lost, available, unit price,
  value, return condition counts, serial numbers and the full assignment history; the stores
  manager creates, edits, assigns (to a project and/or a person) and returns with a condition.
  Whole numbers, whole-assignment returns, LOST never back to available.
- **Alerts (D-027).** Derived on every read, never stored: minimum quantity, expiry soon and
  expired, plan reached and exceeded, transfer overdue and short, price pending, edit requests
  pending (stores manager only). An expiry alert clears once later receipts of the item cover
  the project's balance (FIFO, ruling M3a-R11). A plan alert opens the plan of its own project.
  The red strip in the header of every signed-in screen counts
  them (ruling M3a-R8) and leads to `/alerts`, grouped by type.
- **Web.** Every new screen and field in Arabic and English, logical CSS only.
- **Browser e2e** (`e2e/m3a-flow.spec.ts`), in Arabic against the built bundle: the stores manager
  adds Block A to the project's list and plans 10 bars for it; the project is set to require
  approval beyond plan; the storekeeper's issue of 8 to "block a" is stored and read back by the
  card as "Block A"; her second issue of 5 is refused on the entry screen, which names the line
  (planned 10, issued so far 8, this issue 5), and she requests approval; the stores manager
  approves it, the plan row reads 13 against 10 in red with the overrun badge, the red strip says
  one alert and leads to the PLAN_EXCEEDED group naming the item; then the manager creates an
  asset of 5, assigns 2 to the project, returns 1 as LOST, and the asset shows 3 available,
  1 assigned and 1 lost.

§17's checklist now carries **12 ticks**: M3a added "Tools and assets with price, qty, available,
history" and "Red alerts: min qty, expiry, planned qty fully issued, general", each with its residue
stated in HANDOVER itself (no asset deactivation yet; the subscription banners are M6's; nothing is
sent by email or push). Ruling M3a-R12 gave §8.13's "projects (incl. `storekeeperCanEnterPrices`)"
settings its screen: both per-project settings, `storekeeperCanEnterPrices` and
`requireApprovalOverPlan`, are toggles on the projects screen for MANAGEMENT and the stores manager. "Reports: ... plan vs actual" stays open for M3b: the plan screen exists,
the report and its exports do not. M1's residue on the entry screen's block/floor/element pickers
is closed.

## Decisions added this milestone

`docs/DECISIONS.md` now runs D-001 to D-028. All five M3a entries are present:

- **D-024** every server-computed day is a day in the company's timezone; supersedes D-017.
- **D-025** project lists constrain issues once they exist: free text while a list is empty,
  listed values only (matched ignoring case, stored in the list's spelling) once it has entries.
  Apartment stays free text.
- **D-026** plan matching (a line matches on each field it sets, ignoring case; a return counts
  through the issue it names) and the over-plan approval: a storekeeper held by
  `requireApprovalOverPlan` files an `ISSUE` edit request, and the stores manager's approval creates
  the issue as the approver. The check runs after the insert, so stock and back-date refusals come
  first, and also holds a storekeeper's direct correction of an issue. Amended by rulings
  M3a-R10, M3a-R13 and M3a-R14.
- **D-027** alert rules: the nine types, their exact conditions, who sees which, and that alerts are
  derived on read with no acknowledge state. Archived projects raise no stock, expiry, plan or
  price alerts (ruling M3a-R5). Expiry follows the FIFO rule of ruling M3a-R11.
- **D-028** assets: whole-number quantities, company-wide stock, whole-assignment returns, and LOST
  never back to available.

## Owed to you, not to the code

1. **[Closed in m3a-hardening (D-029): the Arabic copy is accepted as is; the review stays welcome.]** **A native Arabic speaker's review of every new M3a string.** 197 new keys in
   `apps/web/src/locales/ar/`:
   - `plan.json`, all of it (27 keys, a new file);
   - `assets.json`, all of it (65 keys, a new file);
   - `alerts.json`, all of it (30 keys, a new file), including the six `banner_*` plural forms;
   - `movements.json`, 17 keys: `entry.{expiry,expiryHint}`, `entry.errors.expiry`, `entry.tags.*`,
     `entry.overPlan.*`, `editRequests.{kindIssue,reasonLabel,itemUnavailable,projectLabel}`;
   - `settings.json`, 36 keys: `company.*` (the new company settings screen),
     `projects.{manageLists,manageListsLabel,settingsLabel,requireApprovalOverPlan,storekeeperCanEnterPrices}`, `lists.*`, and 11 new `audit.actions.*`
     (`COMPANY_UPDATED` to `ASSET_RETURNED`);
   - `catalog.json`, 10 keys: `form.{tracksExpiry,tracksExpiryHint}`, `form.projectMins.*`;
   - `errors.json`, the 8 new codes from `INVALID_TIMEZONE` to `ASSET_QTY_BELOW_ASSIGNED`;
   - `common.json`, `nav.{plan,alerts,assets,company}`.

   Worth a specific look: "تجاوز الخطة" is both the plan row's overrun badge (`plan.overrun`) and the
   PLAN_EXCEEDED alert type, which is right only if the client reads them as one thing; "المخطط"
   labels a plan alert's planned quantity (`alerts.planned`) as on the plan screen, while other
   alerts keep "الحد الأدنى"; "فئة" is used for an asset's category where
   `errors.json` says "تصنيف" for an item's; and "مفقود" serves both as the LOST condition and the
   lost column. M1's and M2's review items are still open beside these.
2. **[Closed in m3a-hardening (D-029) and H-R1, 033cf8f: D-026 stays as implemented, refined so a correction is held only when it raises an over-plan line.]** **D-026, the over-plan approval: a client question.** Only a storekeeper is held; the stores
   manager's own issues past plan go through unasked (they are the approvers), and an approved
   issue is recorded as created by the manager, as D-021 does for approved corrections. New issues
   are checked, and so is a storekeeper's direct correction of an issue (ruling M3a-R10); an
   approved CORRECT request is not (the approver's act). Stock, project-list and back-date checks
   on an approved ISSUE request apply at the approver's role, as D-026 states (D-021): a stores
   manager's approval may land a back-dated issue beyond the storekeeper's limit. Several ISSUE
   requests may be pending at once, each judged at its own approval. The setting is per project and
   off by default; MANAGEMENT and the stores manager set it on the projects screen (ruling M3a-R12).
   Plan lines match issues ignoring the case of block and element (ruling M3a-R14). Confirm all of
   this with the client.
3. **[Closed in m3a-hardening (D-029): the thresholds stay as built; H-R2, 8b56136, since changed the zero minimum so it raises no alert.]** **D-027, the alert rules: a client question.** The thresholds chosen are: minimum quantity
   alerts at or below the minimum (so a minimum of 0 alerts at a zero balance); expiry within
   `expiryAlertDays` (default 30) while some of the receipt may still be on hand, read FIFO: the
   project's balance exceeds the receipts of the item entered after it in the ledger order (ruling
   M3a-R11; lots are not modelled, so a site that does not issue oldest-first can see the alert
   drop while old stock is still there); a transfer is overdue
   `transferOverdueDays` (default 3) after dispatch; a short receipt alerts for 30 days (a
   constant, not a setting); edit requests pending go to the stores manager only; a scoped role sees
   its home project only. Nothing is acknowledged or snoozed: an alert ends only when its cause
   does. Confirm each with the client. Caveat (D-027): the transfer-overdue timing rule is still
   open (a transfer is overdue from the start of its overdue day; whether that is right is not settled).
4. **[Closed in m3a-hardening (D-029): M3a-R1 to M3a-R14 are accepted; M3a-R10 is refined by H-R1, 033cf8f.]** **The controller's rulings, for you to check.** They were made during execution and are recorded
   here in full, each with what it costs if it is wrong:
   - **Ruling M3a-R1:** the itemCardQuerySchema from/to change moves from Task 1 to Task 2, where the API and web card switch together — the shared schema is consumed by the web card and changing it alone breaks the app between tasks — cost if wrong: none beyond a moved hunk.
   - **Ruling M3a-R2:** EditRequestKind.ISSUE is added to the shared enum in Task 2 together with the Prisma enum value (enums-mirror test stays green); the createEditRequestSchema ISSUE branch moves to Task 4, where ISSUE requests are implemented — cost if wrong: none beyond moved hunks.
   - **Ruling M3a-R3:** Task 2 owns the One timezone rule end to end — fix round 1 converts every web instant->day display to dayInZone(x, session.company.timezone) and fixes the entry max bound (Minor 1, introduced here); D-024's deferral paragraph removed — the constraint is branch-wide and no later task owns these screens — cost if wrong: a slightly larger Task 2.
   - **Ruling M3a-R4:** Task 4 also makes apps/web/src/routes/EditRequests.tsx null-safe for ISSUE requests (movement: null) with a minimal render + test, because ISSUE rows become creatable via the API in Task 4 and the queue would crash until Task 10 — full ISSUE UI stays Task 10 — cost if wrong: a few lines Task 10 reshapes.
   - **Ruling M3a-R5:** alerts exclude ARCHIVED projects for MIN_QTY, EXPIRY_SOON/EXPIRED, PLAN_REACHED/EXCEEDED, PRICE_PENDING; TRANSFER_* stay (informational/time-boxed, archive is blocked while in transit) — §5 read-only archives and D-027 "disappears when its cause does" — cost if wrong: an archived project's stale stock goes unflagged (it cannot be acted on anyway).
   - **Ruling M3a-R6:** the TRANSFER_SHORT window "today−30 .. today" (31 company days inclusive) is accepted as "within the last 30 days" — cost if wrong: one extra day of an informational alert.
   - **Ruling M3a-R7:** Task 11 fix round adds an asset create/edit form (STORES_MANAGER) — §8.8 "Assets: list, assign, return, history" plus §7.7's fields are unusable if assets can only be created through the raw API; plan Task 11 omitted it (plan defect) — cost if wrong: one extra form.
   - **Ruling M3a-R8:** the banner counts alerts (one per alert, = server `counts`), not summed quantities; EDIT_REQUESTS_PENDING stays one alert whose row shows N — matches the server contract and avoids client arithmetic — cost if wrong: a manager with only pending requests sees "1 alert" until they open the page.
   - **Ruling M3a-R9:** the clock-dependent movements e2e is fixed in Task 13's fix round (compute the boundary with zonedDayBounds(addDays(dayInZone(now,tz),-7),tz).start and pin both sides) — Task 2's D-024 change made it time-of-day dependent; owner by proximity is the closing task — cost if wrong: none.
   - **Ruling M3a-R10:** a STOREKEEPER's direct correction of an ISSUE runs assertWithinPlan on the replacement (original already voided, so excluded); approvals (ctx.editRequestId) and STORES_MANAGER skip it — D-026's "new issues only" left a two-step bypass of the very rule — cost if wrong: a storekeeper's legitimate correction upward needs approval like a new issue would.
   - **Ruling M3a-R11:** EXPIRY_SOON/EXPIRED fire only while the project balance exceeds the summed qty of live receipts of that item dated after the expiring receipt (FIFO approximation of "some of this receipt may still be on hand") — an alert that can never clear gets ignored (same reasoning as R5); lots are not modelled — cost if wrong: a non-FIFO site could see an expiry alert drop while old stock is physically still there.
   - **Ruling M3a-R12:** the projects screen gets toggles for requireApprovalOverPlan and storekeeperCanEnterPrices (MANAGEMENT and STORES_MANAGER, §4) — both settings had no UI, making D-026 and §4's price exception unreachable without the raw API — cost if wrong: two checkboxes.
   - **Ruling M3a-R13:** the over-plan check moves after insertMovement (still under the item lock, counting the new row), so back-date and stock refusals come first — removes the over-plan+short-stock and back-date surprises — cost if wrong: none (same lock, same verdict).
   - **Ruling M3a-R14:** plan matching compares block/element case-insensitively (lower() in SQL and the pure matcher) — with empty lists, issues keep free-text spellings — cost if wrong: "Block A" and "block a" count as one block, which is the intent of D-025.
5. **[Closed in m3a-hardening (D-029): recorded as M7 launch requirements; still not code, so not done.]** **The deployment items carried from M1 and M2, all still open** (none of them code):
   - The throttle store is per-process, so the first horizontal scale-up multiplies every rate
     limit by the instance count (D-008).
   - `TRUST_PROXY` must equal the real hop count: `0` behind a proxy turns the login limit into a
     platform-wide lockout, and a value above it lets a forged `X-Forwarded-For` remove the
     throttle (D-007, D-008, `.env.example`).
   - A refused login leaves no trace, so "was this account attacked" is unanswerable; left open on
     purpose (write amplification from an unauthenticated endpoint).

## Known gaps in the record itself

- **Closed in m3a-hardening (H2, 5fc3aa6; unique index on the lower-cased block and element).** **Plan lines were unique on their exact spelling** (`plan_lines_unique` compares block and
  element as stored), while matching ignores case (ruling M3a-R14). With a project's lists empty, a
  line for "Block A" and another for "block a" can both exist, and each counts the same issues.
- **Closed in m3a-hardening (H4, 8b56136).** **`startOfDay` (inside `zonedDayBounds`, `packages/shared/src/time.ts`) is wrong for zones whose DST gap falls at local midnight** (Asia/Beirut,
  America/Havana): the day's first instant does not exist there, and the result is not clamped so
  that `dayInZone(start) === day`. No pilot zone is affected (Africa/Nairobi has no DST).
- **`instantFor` sends a past day as noon UTC**, which is the right company day only for zones from
  UTC−11 to UTC+11 (documented in D-024). Zones beyond (Pacific/Kiritimati, Pacific/Tongatapu)
  would land a back-dated entry on the neighbouring day.
- **Partly closed in m3a-hardening (H4, 8b56136: `parseDay`, `addDays` and every shared day schema now refuse impossible days; `isValidTimeZone` still accepts non-canonical names, open).** **`parseDay` accepted impossible days** (2026-02-30) and `addDays` rolls them over (the API's
  day inputs, an asset's `expectedReturn` included, go through the real-date `calendarDay` schema);
  `isValidTimeZone` accepts non-canonical names (`utc`, `+03:00`) and stores them as given.
- **Every other open session keeps the old timezone until its next refresh** after the company
  changes it; the settings screen updates only the session that saved it.
- **Closed in m3a-hardening (H2, 5fc3aa6; blank values are stored as null).** **A cleared asset category or notes was stored as `""`, not null** on edit. The display is the same.
- **Closed in m3a-hardening for the notes (H2 5fc3aa6: a separate `returnNotes` column; H4 3515c4b: the app's UPDATE on `notes` revoked). `returnedAt >= issuedAt` is still not checked.** **An asset return's notes overwrote the assignment's issue notes**: one `notes` column holds
  whichever was written last. Nor is `returnedAt >= issuedAt` checked.
- **Closed in m3a-hardening (H2 5fc3aa6 API; H5 f9af428 screen).** **An asset could not be deactivated**: `Asset.active` exists and nothing sets or reads it.
- **Closed in m3a-hardening (H5, f9af428).** **The item card showed no block, floor or element column**: the tags are on the card's rows (the
  browser e2e reads the canonical "Block A" from the card's response) and in the correct and
  request-change forms, not in the table.
- **The edit-request queue fetches each ISSUE request's item separately** (N reads); fine at
  pilot volumes.
- **Closed in m3a-hardening for the zero minimum (H-R2, H4 8b56136); the transfer-overdue timing is unchanged and open.** **The minimum-quantity alert fired at a zero balance when the minimum is 0** ("at or below"),
  and a transfer is overdue from the start of its overdue day rather than after it.
- **Closed in m3a-hardening (H5, f9af428).** **The apartment tag carried over between consecutive issues** on the entry screen (the other tags
  are lists and reset).
- **Arabic copy is provisional** until the review in item 1 above. Accepted as is by D-029; the review no longer blocks anything.
- **`e2e/m3a-flow.spec.ts` does three steps through the API rather than a screen**:
  `requireApprovalOverPlan` is set with `PATCH /projects/:id` (the projects screen's toggle,
  ruling M3a-R12, came after it and is covered by the web tests);
  the first issue is posted with the lower-case "block a" (the entry screen offers the list's
  values as a select, so it cannot send another spelling); and the stored "Block A" is read from
  the card screen's own `GET /items/:id/card` response (the card table has no tag column). It
  needs no admin database connection:
  one project fits BASIC and nothing is aged. Its single test is serial with its own company.

## Hardening (m3a-hardening, closing the gaps above before M3b)

Eight commits on `m3a-hardening` off `master` at the M3a merge, code last at `f9af428`: H1 D-029
(`008fe36`), H2 asset lifecycle and case-insensitive plan lines (`5fc3aa6`), H3 R10 refined
(`033cf8f`, `51260e4`), H4 strict days, DST-gap day starts, zero minimum and the notes revoke
(`8b56136`, `3515c4b`), H5 card tags, archived actions and the asset screen (`f9af428`), H6 this
file. The full gate ran step by step, each step green, first on `f9af428` and again after the final-review fixes (H-R4, H-R5, assignment notes; counts below are from that rerun):

| suite | count | command |
|---|---|---|
| lint, typecheck, build | clean (`logical-css: ok`) | `pnpm lint`, `pnpm typecheck`, `pnpm build` |
| shared | 98 across 10 files | `pnpm --filter @raseed/shared test` |
| api unit | 222 across 20 suites | `pnpm --filter @raseed/api test` |
| web | 542 across 40 files | `pnpm --filter @raseed/web test -- --maxWorkers=2 --minWorkers=1` |
| api e2e | 661 across 34 suites | `pnpm --filter @raseed/api test:e2e` |
| database guard | 5 | `pnpm test:e2e:guard` |
| browser | 7 | `pnpm test:e2e:browser` |

1,535 tests, from 1,494 at the end of M3a. The rulings, quoted in full from
`docs/superpowers/plans/2026-11-20-m3a-hardening.md`:

- **H-R1: R10 refined.** A storekeeper's direct correction of an ISSUE is refused for the plan only when it **raises** the actual of a line that ends over plan. A correction that lowers or keeps a line's actual, or only changes tags or date, is allowed, unless it moves quantity onto another line that ends over plan (amended in 51260e4, D-026). On a `PLAN_APPROVAL_REQUIRED` refusal in correct mode, the web offers "Request approval". That files a CORRECT edit request, which the API accepts at any age (D-021).
- **H-R2: zero minimum.** A minimum of 0 means "no minimum alert". MIN_QTY fires only when the effective minimum is above 0 and the balance is at or below it.
- **H-R3: archived projects in item-card actions.** `actionsFor` returns no actions for a row whose project is ARCHIVED. The service already refuses those writes, so the card now stops offering them.
- **H-R4:** calendarDay accepts years 1000–9998 only (422 otherwise) — the day helpers' string compare and addDays need 4-digit years with headroom — cost if wrong: a user cannot type a date beyond 9998.
- **H-R5:** H-R3 extends to the card's price control (hidden on archived projects; setPrice already refuses) and edit-request filing refuses PROJECT_ARCHIVED (assertWritable at submit) — offering an action the server must refuse is the H-R3 defect — cost if wrong: none.

Still open, by design: a correction inside an already-negative stretch (M4 import); the N reads in
returnable-issues and the edit-request queue (fine at pilot scale); other open sessions keep the
old timezone until refresh; `instantFor` beyond UTC+-11 (D-024). Also still open and not in this
pass: `isValidTimeZone` accepts non-canonical names, `returnedAt >= issuedAt` is not checked, and
a transfer is overdue from the start of its overdue day. Two M2 gaps are also still open in
`docs/M2-CLOSEOUT.md`: the back-date-limit correction gap (a storekeeper's movement dated exactly
at the limit can be voided but not corrected the next day) and the M2 migration comment that
misdescribes RETURN_FROM_SITE.

## What is deferred, and to where

The full list with reasons is the "Deferred to M3b and beyond" section of
`docs/superpowers/plans/2026-11-19-m3a-plans-assets-alerts.md`. In short: the dashboard tiles and
charts (§8.3), the reports of §8.10 (stock on hand, fast and slow movers, valuation, consumption by
project, block and element, plan vs actual, transfers, returns, audit log), PDF (Chromium, Arabic
RTL) and Excel for each, and the item card's PDF export are M3b; `FieldDefinition` (§9) and hiding
built-in optional fields per company go with M3b's custom-fields work; the subscription grace and
read-only banners (§7.8) are M6's, where the subscription state machine lives, and the banner is
built to take another type; alert notifications by email or push have no spec line, and nothing in
M3a sends anything.

## To resume

```bash
cd "D:/Projects/Inventory System"
git checkout m3a-plans-assets-alerts   # if it was kept rather than merged
pnpm install
pnpm lint && pnpm typecheck && pnpm test     # expect the table above
```

The working notes, with every task brief, report and review round, are at
`.superpowers/sdd/2026-11-19-m3a-plans-assets-alerts/`. That directory is git-ignored scratch,
so it is not part of the record: the rulings above are quoted in full here, and D-024 to D-028
carry the decisions.
