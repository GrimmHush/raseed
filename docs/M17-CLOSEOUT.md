# M17 close-out: the M16 carry list

M17 builds what the M16 close-out listed under "M17": cancelling at the end of the paid period, the
dormant terms-change flow, the read-only export, the users and privacy fixes, the support CLI, and the
carried minors.

- **Plan:** `docs/superpowers/plans/2026-12-16-m17-carryover.md`. It holds owner decisions O1 to O4 and
  controller rulings M17-a to M17-s.
- **Decisions:** D-148 to D-158 in `docs/DECISIONS.md`.
- **Branch:** `m17-carryover`, from master `8ad08d9`.
- **Process:** subagent-driven. Every task had a fresh implementer and a fresh reviewer, plus a scoped
  re-review of each fix round. Then a whole-branch review on the most capable model, one fix wave, and a
  scoped re-review of that wave.

**Status:** built and reviewed, and **not merged**. The PR stays open until the owner says to merge, and
nothing is released.

## Release position

- **Production:** still runs M13.
- **Unreleased:** M14, M15 and M16 are merged. M17 adds one migration, `20261216100000_m17_carryover`,
  which is expand-only and stacks on the 13 unreleased ones:
  - two nullable columns;
  - one CHECK widened;
  - two `IF NOT EXISTS` indexes;
  - one sequence with its grant.
- **Release order:** see `docs/runbooks/release-qa.md`.
  - The `plans` `DROP COLUMN` stays a separate PR (M17-b).
  - New in M17: **deploy the API before the ops image**, because the cron now calls `terms-notice`.

## What M17 delivered

| Task | What | Decision |
|---|---|---|
| 0 | Handover, release-qa, M16 close-out correction | — |
| 1 | Migration: `subscriptions."cancelsAt"`, `users."termsAcceptedCapacity"`, `TERMS_CHANGE` kind, `import_jobs` indexes, `project_item_settings_version_seq` | — |
| 2 | Cancel at the end of the paid period, undo (`POST /billing/cancel/undo`), `CANCEL_SCHEDULED`, scheduled state on web and platform | D-148 |
| 3 | VAT line and refund rule on pricing, Billing, invoice PDF and receipt email | D-148 |
| 4 | One export for a READ_ONLY company (`exportAllowed`) | D-149 |
| 5 | `RENEWAL_PENDING`: no add-on or upgrade quote while a paid early renewal has not started | D-150 |
| 6 | Terms-change API (`GET /legal/status`, `POST /company/terms-acceptance`), `TERMS_NOT_PUBLISHED`, `terms-notice` job (on the cron) | D-151 |
| 7 | Terms banner, accept dialog and blocking mode (status read once per session) | D-152 |
| 8 | New user in the manager's language, `USER_DE_IDENTIFIED`, an email change ends sessions, post-commit mail fault is logged | D-153 |
| 9 | `tenant:correct-email` operator CLI | D-154 |
| 10 | De-identification clears the text the person wrote, plus `tenant:delete` fixes | D-155 |
| 11 | Item-minimum versions from a sequence (no A-B-A) | D-156 |
| 12 | `runInTenant({ retryOnDeadlock })` on five paths | D-157 |
| 13 | Import templates: dropdowns, a version cell, planned counts | D-158 |
| 14 | Report item links, windowing above 200 rows, 5,000-row PDF timing | D-158 |
| 15 | `pilot:reconcile` (local only) | D-158 |
| 16 | Code minors: valuation recompute, shutdown, sync log, ops limits, Sentry, seed guard | D-158 |
| 17 | Runbook, ops and test minors; restore `setval` for the version sequence | D-158 |
| 18 | D-148 to D-158, TIAs, API changelog, threat model, handover, checklist re-tick | — |

The **terms flow is dormant**. While `LEGAL_VERSIONS` is `null`:

- status answers `current: null`;
- accept answers 409;
- the job sends nothing;
- the web renders nothing.

## Rulings

Every ruling made during the build, in ledger order, with its cost if wrong. The plan's own rulings
(M17-a to M17-s) are in the plan, and the customer-facing ones are restated in D-148 to D-158.

1. **CANCEL_SCHEDULED is checked before RENEWAL_PENDING.**
   - Why: it is the truer reason.
   - Cost if wrong: none.
2. **Task 8 exports `isDeIdentified`, and the CLI and anonymise reuse it.**
   - Why: one definition of "de-identified" instead of three.
   - Cost if wrong: none.
3. **Perf timing is recorded locally when there is no CI perf job.**
   - Cost if wrong: the 2.4 s figure for a 5,000-row PDF is one laptop's measurement.
4. **Undo after `cancelsAt` answers 403 `SUBSCRIPTION_READ_ONLY`.**
   - Why: the company is CANCELLED by then.
   - Cost if wrong: a client sees a read-only refusal, not `CANCEL_NOT_SCHEDULED`.
5. **The Billing "Cancelled" row shows only when the effective status is CANCELLED.**
   - Cost if wrong: none.
6. **A paid trial conversion is not a pending renewal.**
   - The guard is `periodStartsAt > now && earlierPeriodStarts` non-empty.
   - Cost if wrong: a converted trial's upgrade is prorated as before.
7. **Legacy ACTIVE rows with a null `periodStartsAt` escape the guard.**
   - Cost if wrong: such a row's early renewal prorates as before. Production has no paying tenants.
8. **An annual company's terms take effect at the first paid-period boundary on or after `termsEffectiveFrom`.**
   - This replaces `max(...)`, which moved a year later with every early renewal.
   - Cost if wrong: a customer with an unusual history gets an earlier date.
9. **An annual year prepaid before the notice is still bound at that year's start. [owner]**
   - Cost if wrong: the material change applies at the start of a year the customer paid under the old
     terms, not a year later.
10. **`terms-notice` is on the cron now.**
    - Cost if wrong: one no-op job call per cron run.
11. **`mustAccept` is false for CANCELLED. The banner is hidden for CANCELLED. A scheduled cancel keeps
    the informational banner.**
    - Cost if wrong: none.
12. **The blocking dialog steps aside on `/settings/billing`.**
    - Why: a manager must be able to reach Billing to cancel.
    - Cost if wrong: a blocked manager can use Billing without accepting.
13. **Implementers that run database e2e never overlap.**
    - Why: two overlapped once and the shared `raseed_test` broke runs.
    - Cost if wrong: slower builds.
14. **Rows reused before M17 are refused too (`USER_DE_IDENTIFIED`).**
    - Cost if wrong: a manager makes a new user instead.
15. **`termsAcceptedCapacity` is kept on erasure.**
    - Why: it is a role title, and the `TERMS_ACCEPTED` audit row is the proof.
    - Cost if wrong: a job title survives erasure.
16. **A proposed body's `returnNote` and text custom fields are cleared on erasure (O4).**
    - Cost if wrong: none.
17. **Text on approval-written movements belongs to the requester.**
    - It is matched through `editRequestId`.
    - Cost if wrong: none known.
18. **Text on import-written movements is never cleared; it is counted.**
    - Why: it is company spreadsheet data.
    - Cost if wrong: a note someone typed into a spreadsheet survives their erasure.
19. **Routes that take the company lock inside the interceptor's transaction are not retried on a
    deadlock (D-157). M18 carry.**
    - Cost if wrong: a rare 500 under contention.
20. **Import dropdowns go on the enum columns and on ITEMS unit and category.**
    - Why: no template has a role column.
    - Cost if wrong: none.
21. **Planned counts are 0 with "skip all" while a file has errors, and the block is hidden.**
    - Why: the commit is all-or-nothing.
    - Cost if wrong: none.
22. **`pilot:reconcile` values the workbook through the loader's own pipeline, one ledger at a time.**
    - Cost if wrong: false differences, until it is run on the real workbooks.
23. **O2 (`@babel/types` dedupe) goes to M18 as its own PR, because it moves 46 lockfile entries.**
    - Cost if wrong: one duplicate dependency remains.
24. **A forced generic plan misses the partial index (A1). Accepted and pinned in a test.**
    - Cost if wrong: a slower query only under `plan_cache_mode=force_generic_plan`.
25. **D-158 is one collective entry for Tasks 13 to 17. Checklist 13 line 6 stays open.**
    - Cost if wrong: none.
26. **The Terms refund and objector copy blocks publishing `LEGAL_VERSIONS`, not this merge. [owner]**
    - Cost if wrong: none while the flow is dormant.
27. **`export.introReadOnly` does not say "pay again".**
    - Why: the READ_ONLY card already shows Pay.
    - Cost if wrong: none.

## Final review and fix wave

The whole-branch review covered `8ad08d9..80e83f7`, 45 commits, and traced 13 seams. It found nothing
Critical and no Important code defect. Its two Important findings:

1. **CI had never run on the branch.** That is the gate below.
2. **The Terms decline copy contradicts Billing on refunds.** It is now a publish blocker in
   `release-qa.md` item 14.

The fix wave is `2c82da7..81405e1`, 10 commits, and its scoped re-review was clean:

- **M1:** no Reset password on a de-identified row.
- **M2:** the old-address notice is sent first, and each send runs on its own. The first failure is
  re-thrown after both sends have been tried.
- **M3:** the raw UPDATE names `companyId`.
- **M4:** the export serve's compare-and-set needs a standing request. A renewal in between answers
  `EXPORT_NOT_REQUESTED`.
- **M5:** a `retryOnDeadlock` that is NaN or below 1 means no retry.
- **M6:** D-157 names the project extra-seats edit.
- **M7:** the immediate-cancel warning and the export intro say that paying again reactivates.
- **Important 2 and M9:** release-qa has the publish blockers and the deploy order.

## Gates

- **CI** on PR #35 is the gate, per the owner's rule that CI's suites are never run locally.
  - Run 49765077055 at `f0fb07e`: lint, typecheck and unit tests, API e2e against Postgres, browser e2e,
    the production build and the production images all passed. gitleaks (run 49765077016) passed.
  - The first run, at `513881f`, failed the production images job. `build:scripts` hit TS2339 on
    `req.requestId`: since Task 9 (`5bc5d34`), `tenant:correct-email` reaches `TenantSessionCheck` through
    `AuthService`, but `tsconfig.scripts.json` never included the global `Request` augmentation in
    `request-id.middleware.ts`.
  - `f0fb07e` adds that file to the scripts build. `tsc -p tsconfig.scripts.json --noEmit` fails without
    it and passes with it.
  - **The image does not build at commits `5bc5d34` to `513881f`.** That history is pushed and was not
    rewritten. No reviewer ran the scripts build, because only the image job runs it.
- **Run locally during the build (focused files only):**
  - each task's touched unit, e2e and web files;
  - root `pnpm lint` and `pnpm typecheck`;
  - `bash scripts/ops-job-test.sh`, which CI does not run. It passed at `8f56a28`, and the later fix
    commits did not touch ops.
- **Every commit green:** two red intermediate commits in Task 7 were squashed into `fe02b10`. Reviews
  confirmed that the other test and fixture changes land in the same commit as the code they test.

## Carried to M18 (not blocking)

**Billing and payments**

- `PRICE_CHANGE` notices still reach a company with a scheduled cancel.
- A renewal clears `cancelsAt` but not `cancelledAt`.
- The web restates `exportAllowed`. Move it to shared.

**Deadlock retry**

- Retry for the interceptor-held lock routes (D-157 list).

**De-identification and the operator CLI**

- `importJobIds` vs `importMovements` attribution wording.
- The CLI says "emails NOT sent" when only the new-address send failed.

**Reports**

- Windowed reports: `aria-rowcount`, a scroll re-render throttle, and drift on very tall rows. Browser
  print sees only the rendered rows; exports are unaffected.

**Tests**

- ar assertions for the PDF note and the refund rule.
- The transition table's pay-renewal column is test-local.
- No browser assertion that the locale toggle persists.
- The mail-fault test does not check the log.
- The in-loop sync abort is untested.
- The seed-guard order is untested.

**Ops and docs**

- The shutdown budget wording.
- The `formatPartial` header.
- A Sentry `kind` tag.
- Same-day tie order in replay (random uuid on both sides).

**From the plan**

- O2 dedupe, A1 partial index (if seen), screenshots (11o), the D-142 deferrals, checklists 19 to 24.

## Owed to you

**Before setting `LEGAL_VERSIONS`** (`release-qa.md` item 14)

- **Refunds:** rule whether objectors get the unused part refunded. The dialog and email say yes;
  Billing says no.
- **Banner:** rule the banner for a manager who declined and scheduled a cancel.
- **Annual years:** confirm ruling 9, that a year prepaid before the notice is bound at its start.

**Privacy and legal**

- **GitHub history:** it still holds the pilot customer's real Supervisor first names (D-135 pseudonymised
  HEAD only). Choose a history rewrite, or record GitHub's terms. Whether to tell the pilot customer is
  for counsel. See `docs/privacy/transfer-impact-assessments.md`.
- **TIA gaps:** Cloudflare's and Sentry's DPAs and transfer mechanisms (with dates), and Paystack's and
  Better Stack's retention periods (M17-p).

**Before relying on `pilot:reconcile`**

- Run `pnpm --filter @raseed/api pilot:reconcile` against the real original workbooks and a local load.

**Native Arabic read (D-029)**

- `RENEWAL_PENDING`;
- all of `ar/legal.json` and the terms-change email;
- `USER_DE_IDENTIFIED`, `TERMS_NOT_PUBLISHED`;
- the import version message and planned labels;
- the VAT line and the refund rule;
- `cancel.warningNow` and `export.intro`.

**Still open from M16**

- Incorporation, ODPC registration, the mailbox move, and the M16 release itself.

**The merge**

- The M17 PR is open. Merge only on your word. Merging does not release anything.
