# M2 close-out — corrections, edit requests, transfers

Written at the end of the M2 session so the next one can start from this file rather than from
the ledger. Branch `m2-corrections-transfers`, off `master` at the M1 merge `219a1be`; 33 commits
including the close-out and the fixes from the final whole-branch review.

The binding spec is still `HANDOVER.md`. Where this file disagrees with it, HANDOVER wins.

## State of the suites

All run once, in one chain, on `ebd66df` (the last of the final-review fixes; this file's update is docs only):
`pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm --filter @raseed/api test:e2e && pnpm test:e2e:guard && pnpm test:e2e:browser`.

| suite | count | command |
|---|---|---|
| shared | 73 across 8 files | `pnpm --filter @raseed/shared test` |
| api unit | 209 across 19 suites | `pnpm --filter @raseed/api test` |
| web | 433 across 35 files | `pnpm --filter @raseed/web test` |
| api e2e | 541 across 28 suites | `pnpm --filter @raseed/api test:e2e` |
| RTL gate | clean (`logical-css: ok`) | `pnpm lint:rtl` (inside `pnpm lint`) |
| database guard | 5 | `pnpm test:e2e:guard` |
| browser | 6 (the 4 from M0–M1, plus 2 in `e2e/m2-flow.spec.ts`) | `pnpm test:e2e:browser` |

`pnpm lint` (which includes `lint:rtl` and `lint:root`), `pnpm typecheck` and `pnpm build` are
clean. 1,267 tests, from ~1,016 at the end of M1.

**Never run `pnpm dev` or any API watcher.** It locks the Prisma engine DLL
(`query_engine-windows.dll.node`) and every later `prisma generate` fails with `EPERM`.
`pnpm test:e2e:browser` starting its own servers is fine: it builds and previews.

## What M2 delivered

- **Returns and adjustments.** Return from site (valued at the replayed cost of the issue it
  names, D-019) and return to supplier, both with the reason list and a required note for Other;
  stock adjustments in either direction, with a reason, for the stores manager.
- **Voids and corrections under the 24h window.** A void is a reversal row at the target's date;
  a correction is a void plus a replacement, judged together on the request's final ledgers
  (D-016, D-020). The creator acts directly inside 24h of the movement's first entry (ruling R7:
  a replacement keeps the original's `editWindowFrom`); the stores manager and
  management void any movement, and the stores manager corrects any movement.
- **Edit requests.** Past the window the creator files one; the stores manager approves or
  rejects it from `/edit-requests`; approval executes the same void and correct paths, both rows
  linked to the request (D-021).
- **Two-step transfers.** Dispatch (TRANSFER_OUT, goods in transit, `inTransitQty` beside the
  balance), receive per line with any shortfall final (D-022), cancel while in transit. The
  transfer-in is valued at the sender's cost, and a later revaluation of the sender propagates
  across ledgers (D-018). The list shows a red short badge carrying the server's discrepancy value.
- **Audit log reader** for management, with paging and filters (D-023).
- **Web.** The entry screen's Return, Adjustment and Transfer types and its correct and request
  modes; the item card's row actions (Void, Correct, Request change) and struck-through voided
  rows with their reason; the edit-requests queue; the transfer list, dispatch and receive
  screens; the audit log screen. Arabic and English throughout.
- **Browser e2e** (`e2e/m2-flow.spec.ts`), in Arabic against the built bundle, which is
  HANDOVER section 16's M2 "done when": storekeeper A receives 100 and dispatches 40, storekeeper B
  receives 35 and sees the short line highlighted, the stores manager's list shows the red
  `ناقص 250.00` badge, A's card holds 60 and B's 35 at A's 50.00; then A issues 10, the row is
  aged past 24h, A sees only Request change and asks for 8, the stores manager approves, and A's
  card shows the 10 struck through with the reason beside an 8 issue.

§17's checklist now carries **10 ticks**: M2 added "Inter-project transfers with in-transit
state", "Returns with reason" and "24h lock with manager approval", each with its residue stated
in HANDOVER itself. The discrepancy and pending-approval red alerts wait for M3's alerts engine,
and so does in-transit reporting beyond the list and the balance.

## Decisions added this milestone

`docs/DECISIONS.md` now runs D-001 to D-023. All six M2 entries are present:

- **D-018** transfer costs propagate across ledgers: a revaluation of the sender reaches the
  receiver's TRANSFER_IN and everything after it.
- **D-019** a return from site takes the replayed cost of the issue it names.
- **D-020** who may void or correct, and which rows cannot be (transfer rows, VOID rows, an issue
  with live returns). `movement-actions.ts` is the single statement of the table.
- **D-021** edit requests: only the creator files, only the stores manager decides, one pending per
  movement, and a failed approval stays PENDING. The approver is recorded as the creator of the
  rows an approval writes.
- **D-022** one receipt per transfer, a shortfall is final, and a project with goods in transit
  cannot be archived.
- **D-023** the audit log reader is MANAGEMENT only.

## Owed to you, not to the code

1. **[Closed in m3a-hardening (D-029): the Arabic copy is accepted as is; the review stays welcome.]** **A native Arabic speaker's review of every new M2 string.** 213 new keys in
   `apps/web/src/locales/ar/`:
   - `transfers.json`, all of it (84 keys, a new file);
   - `movements.json`, 69 keys: `entry.errors.{returnReason,returnNote,direction,reason,changeReason}`,
     `entry.{transfer,returnReason,returnReasonPlaceholder,returnReasons.*,returnNote,source.*,direction,directions.*,adjustmentReason}`,
     `entry.mode.*`, `card.{voidReason,viewTransfer,rowActions.*}`, `void.*`, `editRequests.*`;
   - `settings.json`, 44 keys under `audit.*` (27 of them `audit.actions.*`);
   - `errors.json`, the 12 new codes from `MOVEMENT_ALREADY_VOIDED` to
     `PROJECT_HAS_TRANSFERS_IN_TRANSIT`;
   - `common.json`, `nav.{transfers,editRequests,pendingCount,audit}`.

   Worth a specific look: "إلغاء" is used for a void (`card.rowActions.void`, `types.VOID`), a
   transfer cancel and an edit request withdrawn, which are three different acts; the audit log
   says "فئة" for a category where `errors.json` says "تصنيف", and "تعطيل مستخدم" where the users
   screen says "إيقاف"; "ناقص" alone as the PARTIALLY_RECEIVED status; and the `lines_*` plural
   forms in `transfers.json`. M1's review items are still open beside these.
2. **[Closed in m3a-hardening (D-029): D-021 stays as implemented.]** **D-021, "the approver executes": a client question.** The void and replacement rows an
   approval writes are recorded as created by the stores manager who approved, not the storekeeper
   who asked (the request links them). It is why the approver's back-date limit applies, but a
   report of "who entered this" will name the manager. Confirm that is what the client wants.
3. **[Closed in m3a-hardening (D-029): D-022 stays as implemented.]** **D-022, "a shortfall is final": a client question.** A short receipt cannot be topped up when
   the rest arrives; the fix is an ADJUSTMENT with a reason. Section 7.5 has no second receipt, but
   a site that routinely receives in two trucks will feel this.
4. **[Closed in m3a-hardening (D-029): R1 to R7 and the Task 2 migration-comment ruling are accepted.]** **The controller's rulings, for you to check.** They were made during execution and are recorded here in full, each with what it costs if it is wrong:
   - **R1:** insertMovement's skipBalanceGuard skips ONLY the pre-insert "current balance >= qty" compare; used by Task 5 correct (the void restores qty in the same request) — the final-state assertNoNewNegatives stays authoritative — cost if wrong: a correction refused that should pass, visible in Task 5 tests.
   - **R2:** a VOID row is inserted directly by CorrectionsService (not via insertMovement): no back-date check, no active-item check, direction = opposite of target; scope/writable/lock done by the void path itself — cost if wrong: duplicated insert code, small.
   - **R3:** MANAGEMENT gets void only (actionsFor correct=false, requestEdit=false); /movements/:id/correct roles = STOREKEEPER, STORES_MANAGER — spec 7.4 names MANAGEMENT for direct void only and M1 gives MANAGEMENT no movement-entry route — cost if wrong: management must void + ask the stores manager to re-enter.
   - **R4:** replace snapshot-before with delta reconstruction — assertNoNewNegatives({ keys, insertedIds, voidedIds }) recomputes each ledger; if its negativeAt is empty it passes (no new position possible); only otherwise it rebuilds the pre-write ledger in memory from the same rows (drop insertedIds, treat voidedIds as not voided) and replays for `before`. Exact because under the item lock the request's own inserts and void flips are the only changes; price/cost updates never change negatives. Healthy path = one replay, as M1. snapshotNegatives removed — the plan's "snapshot before writing" constraint is superseded by this ruling — cost if wrong: a delta a later caller forgets to report (e.g. a new void path) makes before==after, so a new negative could pass; mitigated by making voidedIds/insertedIds required params and a unit test per caller shape.
   - **R5:** drop the flat 100 cap; bound non-convergence per ledger — a ledger replayed more than (live transfer lines of that item + 1) times in one propagation means a cycle the time-ordering argument says cannot exist → INTERNAL. Convergence argument: cost flows forward in time and each round settles at least the earliest stale transfer hop, so no ledger needs more replays than the item has transfer lines + 1. Add a test with >= 60 A<->B alternations that propagates successfully; rewrite D-018's termination paragraph and the valuation comment accordingly (worst case quadratic in transfer lines per item; acceptable at pilot scale, revisit with M4 import volumes) — cost if wrong: a pathological history becomes slow rather than failing; detector still catches a true loop.
   - **R6:** add GET /transfers/destinations (@Roles STOREKEEPER, STORES_MANAGER) returning { id, name }[] of ACTIVE projects in the company excluding the caller's source when a fromProjectId query is given; the dispatch form uses it instead of GET /projects. Plan defect: §7.5 requires a storekeeper to address a transfer to another project, but no API exposed other projects to a scoped role. Discloses only id+name of active projects — the minimum §7.5 needs — cost if wrong: a storekeeper sees sibling project names (no stock data).
   - **R7:** Ruling R7: the 24h window runs from the ORIGINAL entry — add nullable movements."editWindowFrom" (additive migration; insert-only, in no UPDATE grant); a correction's replacement (direct or approved) gets editWindowFrom = replaced row's (editWindowFrom ?? createdAt); actionsFor measures from editWindowFrom ?? createdAt; D-020 amended. §4 forbids editing "a movement older than 24h without approval", and the movement's age is its first entry — cost if wrong: a storekeeper who corrects at hour 23 cannot correct the correction an hour later without approval.
   - **Task 2 ruling (migration comment):** migration.sql comment (L255-256, same RETURN_FROM_SITE claim) is left as applied — editing an applied migration changes its checksum on the dev/test DBs and needs a manual resolve for a comment-only gain — cost if wrong: a misleading SQL comment; DECISIONS D-019 is the authority
5. **[Closed in m3a-hardening (D-029): recorded as M7 launch requirements; still not code, so not done.]** **The deployment items carried from M1, all still open** (none of them code):
   - The throttle store is per-process, so the first horizontal scale-up multiplies every rate
     limit by the instance count (D-008).
   - `TRUST_PROXY` must equal the real hop count: `0` behind a proxy turns the login limit into a
     platform-wide lockout, and a value above it lets a forged `X-Forwarded-For` remove the
     throttle (D-007, D-008, `.env.example`).
   - A refused login leaves no trace, so "was this account attacked" is unanswerable; left open on
     purpose (write amplification from an unauthenticated endpoint).

## Known gaps in the record itself

- **Closed in m4a-fields-assets (D-037).** **A correction landing inside an already-negative stretch is always refused** (replacement rows
  count as new positions in `assertNoNewNegatives`) — unreachable in M2, which cannot produce
  negative ledgers; revisit for M4's import (§14).
- **A storekeeper's own movement dated exactly at the back-date limit can be voided but not
  corrected the next day** (`BACKDATE_NOT_ALLOWED` on the replacement), and request-edit is not
  offered inside the window — the remedy is a stores manager.
- **`returnable-issues` is N+1**: one returned-quantity read per candidate issue. Fine at pilot
  volumes, worth a single grouped query before M4's imports.
- **Closed in m3a-hardening (H-R3, H5 f9af428).** **The card's row actions ignored archived projects**: Void, Correct and Request change are
  offered on an archived project's rows, and the server's refusal is what the reader sees.
- **The M2 migration's comment says RETURN_FROM_SITE uses its stored `sourceUnitCost`.** The
  migration was left as applied rather than edited after the fact; D-019 (the replayed cost of the
  named issue) is authoritative.
- **Arabic copy is provisional** until the review in item 1 above. Accepted as is by D-029; the review no longer blocks anything.
- **`e2e/m2-flow.spec.ts` writes to the database twice through the admin connection**: it moves
  the company to PROFESSIONAL (BASIC allows one project; billing is M6) and ages the issue's
  `createdAt`. Both are guarded to the test database by name. Its two tests are serial and share
  one company, so the approval test is not runnable alone.

## What is deferred, and to where

The full list with reasons is the "Deferred to M3 and beyond" section of
`docs/superpowers/plans/2026-11-19-m2-corrections-transfers.md`. In short: the discrepancy,
pending-approval and "not received after N days" red alerts are M3's alerts engine, which reads
records M2 already stores; in-transit reporting beyond the list and the balance is M3's reports;
"approval for issues beyond plan" waits for M3's plan lines and will reuse the edit-request
machinery; a received transfer has no correction workflow by D-022. READ_ONLY enforcement on every
M2 mutation is M6's global guard, and offline replay of voids, corrections and transfers is M5.

## To resume

```bash
cd "D:/Projects/Inventory System"
git checkout m2-corrections-transfers   # if it was kept rather than merged
pnpm install
pnpm lint && pnpm typecheck && pnpm test     # expect the table above
```

The working notes, with every task brief, report and review round, are at
`.superpowers/sdd/2026-11-19-m2-corrections-transfers/`. That directory is git-ignored scratch,
so it is not part of the record: the rulings above are quoted in full here, and D-016 to D-023
carry the decisions.
