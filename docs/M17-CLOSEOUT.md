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

---

## Owner answers (2026-12-16)

An addendum written in M17b (branch `m17b-owner-rulings`, on top of the M17 branch). It answers the "Owed to you" list
above and supersedes the lines there about refunds, the banner, annual years, the GitHub history, the TIA gaps and
`pilot:reconcile`. Decisions: **D-159** (refunds) and **D-160** (the terms rule). The process was the same as M17: a
fresh implementer per task, a reviewer, and scoped re-reviews of fix rounds.

### Each answer and what was built

- **O1, cancels and refunds** (D-159; commits `047b433`, `3157ecc`, `8aef651`).
  - A cancel always runs to the end of the paid period (already built in M17). Subscribe 1 Nov, cancel 13 Nov: the
    plan still ends a month after 1 Nov.
  - Refunds are only for disputes (forgot to cancel before a renewal, wrong plan, the app not as promised) and for a
    customer who rejects new terms. Monthly: no refund, the plan ends at the end of the paid month. Annual: the
    unused whole months back (used 1.5 months, 10 months back).
  - Built: `billing:refund-unused` (`pnpm --filter @raseed/api billing:refund-unused`), the shared month counting
    (`packages/shared/src/refunds.ts`), the audit action `SUBSCRIPTION_REFUND_RECORDED`, the runbook
    `docs/runbooks/refunds.md`, and the copy in `billing:refundRule`, `billing:cancel.warning`, `legal:dialog.decline`,
    the Terms-change email and the draft Terms. The refund itself is paid by hand in the Paystack dashboard (R2).
  - The `billing:cancel.warning` wording ("except in a dispute or, on an annual plan, if you reject a change to our
    terms") was a controller copy call, not your text. It needs your read, en and ar (Arabic list, item 2).
- **O2, the banner after a manager declines and schedules a cancel.** It drops "please accept" and shows "ends on
  {date}; the new terms don't apply to you" with a link to Billing. Built in Task 3 of M17b (web, `76b3919`). Strings are in the
  Arabic list below. Task 3 also resolved the T7a and T7b release blockers (R5).
- **O3, a subscription runs on the old terms** (D-160; `18df308`, `2e5aea0`, `f8def0b`). The new terms apply from the
  first paid-period boundary at or after the later of `termsEffectiveFrom` and the end of what was paid before the
  notice, for both intervals. The notice email names that date. D-151's ruling 9 is superseded.
- **O4, GitHub history.** Recorded, not rewritten. GitHub is in the data inventory (`docs/privacy/data-inventory.md`),
  and the TIA's GitHub conclusion is "record".
- **O5, the transfer impact assessments.** The Cloudflare, Sentry and Better Stack facts are filled in from their public
  pages, with URLs and the read date 2026-12-16 (`docs/privacy/transfer-impact-assessments.md`,
  `docs/privacy/subprocessors.md`). They were read through an automated fetch, which returns an extraction and not a
  verbatim copy, so each is marked "re-check before relying". **Paystack's facts are not confirmed**: its pages
  refused automated fetches.
- **O6, `pilot:reconcile`.** Run on 2026-12-16, local only, against the workbooks in `docs/source` loaded into a
  local-only company in `raseed_dev`: **178 items compared, 0 differences, exit 0** ("RECONCILED: no differences").
  - 88 template rows were excluded by the loader's judgement (they are not in the workbook totals because they are not
    loaded).
  - Transfers (the inter-site register) are out of scope: the pilot load never imports them.
  - Output kept in `out/pilot-reconcile-2026-12-16.txt` (git-ignored).
  - The run applied three pending migrations to the local `raseed_dev` (no reset); nothing production.
- **O7, the Arabic text.** Listed below for your native read.
- **R5 (controller ruling).** The two Terms publish blockers from M17 (Task 7 minors a and b, the stale status after a
  user switch and the CANCELLED banner flash) are fixed in M17b with tests.

### Controller rulings and their cost if wrong

- **R1.** O3 applies to material changes for both intervals; a monthly company's date moves up to a month later; a
  renewal paid before the notice keeps the old terms to its end.
- **R2.** Refunds are paid by hand; a manual step for you.
- **R3.** Whole calendar months from each period's start, floor of the amount; costs the customer under 1 KES per period.
- **R4.** Reasons and `--execute` as in D-159; a dispute needing a partial refund is handled by hand.
- **I2 (surface to you).** Any annual objector gets the unused whole months back even while still on the old terms.
  Cost: refunds to a customer who is not yet bound by the new terms.
- **I1.** The notice email projects the date (the first boundary at or after the threshold); a company that lapses gets
  a later real date than the email said, and the status shows the true one.
- **c1.** A refund amount you set yourself has no in-app record (the CLI records computed amounts only); carried to M18.
- **c2, c3, c4, c5, c8, c3b (fix 1).** By-hand cases the runbook covers: a monthly forgot-to-cancel usually refunds
  nothing, mid-period upgrades and seats are not counted, a legacy period with no renewal row is refused "by hand",
  and a seat bought on a previous period's last day is not listed as "not included".
- **Task 3 (web).** `GET /legal/status` gains a required `cancelsAt`; the web and the API deploy together, so a
  version skew briefly hides the banner. The `legal.e2e` edit was first run in CI. The review found Billing did not
  re-read the terms status after cancel or undo; the fix round (`41010e9`) makes it re-read it, guarded by a
  generation counter against late writes. Accepted minors: a `/me` failure hides the banner, and the held date stays
  after `cancelsAt` passes until `/me` flips; cost: a banner missing or stale until reload, and the server still
  decides.
- The audit `at` is the database clock; the minor decoy and wording items are accepted at no cost. The full list is
  in D-159 and D-160.

### Final review rulings

- **I1, refunds after an early renewal (built).** `FORGOT_TO_CANCEL` and `WRONG_PLAN` now refund only the prepaid
  periods not yet started, in full, when there are any; the period in progress keeps its paid time to its end. With
  nothing prepaid they refund the unused whole months as before. `TERMS_OBJECTION` and `NOT_AS_PROMISED` are unchanged.
  The dry run says which rule it applied. Before the fix, a "forgot to cancel" after an early annual renewal also
  refunded the unstarted months of the year in progress and ended access early. Cost if wrong: a by-hand case if you
  want a different split. D-159 and `docs/runbooks/refunds.md`.
- **I2, a refunded objector who pays again early (accepted; please confirm).** An objector who is refunded and pays
  again before `termsEffectiveFrom` buys a period on the OLD terms. This is consistent with O3: a period that starts
  before the effective date runs on the old terms to its end, even if paid after the notice. Cost: an objector can pay
  for one more year on the old terms. The alternative binds periods paid after the notice at `termsEffectiveFrom`
  itself, which is the mid-period binding O3 rejected. D-160.
- **m3, the objector banner after the effective date (O2 as built; for your information).** A company that is past its
  effective date and has not accepted can decline and schedule a cancel. The banner then tells it the new terms do not
  apply, and it keeps using the app until its paid period ends (up to 11 months on an annual plan) without accepting.
  No code change. D-160.
- **m1.** A refund within about 48 h of the payment may raise one expected `RECORDED_NOT_PAID` reconcile alert; the
  refunds runbook says how to check it.

### Arabic strings for your native read (O7)

Each is also in the repository at the path shown.

1. `apps/web/src/locales/ar/billing.json` `refundRule`:
   «لا تُسترد المدفوعات عن المدة غير المستخدمة، إلا في حالة نزاع (نسيت الإلغاء قبل التجديد، أو اخترت الخطة الخطأ، أو لم يعمل التطبيق على النحو الموعود) أو إذا رفضت تغييرًا في شروطنا وأنت على خطة سنوية. ورسوم الإعداد غير قابلة للاسترداد متى اكتمل الإعداد.»
2. `apps/web/src/locales/ar/billing.json` `cancel.warning`:
   «تنتهي خطتك في {{date}}. يبقى لك الوصول الكامل حتى ذلك الحين، وبعدها يصبح التطبيق للقراءة فقط. لا يُسترد مقابل المدة غير المستخدمة، إلا في حالة نزاع أو، في الخطة السنوية، إذا رفضت تغييرًا في شروطنا. يمكنك الدفع مجددًا في أي وقت لإعادة التفعيل.»
3. `apps/web/src/locales/ar/legal.json` `dialog.decline`:
   «إذا لم توافق، يمكنك الإلغاء. في الخطة الشهرية ينتهي اشتراكك بنهاية الشهر الذي دفعت مقابله، دون استرداد. وفي الخطة السنوية نردّ لك مقابل الأشهر الكاملة التي لم تبدأ؛ تواصل مع الدعم.»
4. `apps/api/src/email/templates.ts` `termsChangeEmail`, the material sentence:
   «إذا لم تقبلها، يمكنك إلغاء الاشتراك. في الخطة الشهرية ينتهي اشتراكك بنهاية الشهر الذي دفعت مقابله، دون استرداد. وفي الخطة السنوية نردّ إليك مقابل الأشهر الكاملة التي لم تبدأ؛ تواصل مع الدعم.»
5. `termsChangeEmail`, the period-start sentence (the {D} date is wrapped left-to-right):
   «ذلك التاريخ هو بداية أول فترة فوترة لشركتك تبدأ في {D} أو بعده ولم يُدفع مقابلها قبل هذا الإشعار.»
6. The audit label `SUBSCRIPTION_REFUND_RECORDED` (`apps/api/src/reports/report-labels.ts` and
   `apps/web/src/locales/ar/settings.json`): «تسجيل استرداد مبلغ»
7. `apps/web/src/locales/ar/legal.json` `banner.leaving` (en: "Your subscription ends on {{date}}. The new terms do
   not apply to you."): «ينتهي اشتراكك في {{date}}. لا تنطبق الشروط الجديدة عليك.»
8. `apps/web/src/locales/ar/legal.json` `banner.billing` (en: "Go to billing"): «الانتقال إلى الفوترة»

### M17b gates

- **CI on PR #36:** run 49825782475 at `76f72f2` passed all five jobs (lint, typecheck and unit; API e2e against
  Postgres; browser e2e; production build; production images), and gitleaks passed at the same commit.
- **The first run (49823250135, at `c50ee26`) failed one API e2e test.** In `test/legal.e2e-spec.ts:194`, an exact
  equality on `GET /legal/status` did not include the `cancelsAt` field that Task 3 added. Task 3 edited that file
  but did not run it locally.
  - `76f72f2` adds the field to the assertion. The file then passes 17 of 17 locally.
  - That one test is red at commits `76b3919` to `c50ee26`. The history was pushed and was not rewritten.
- **`tsc -p tsconfig.scripts.json --noEmit`** passed at the final review. It is the image build's scripts program,
  which includes `billing:refund-unused`.

### Still owed

- **Paystack's facts.** Read its Kenya merchant privacy policy, terms and BCRs in a browser (they refused automated
  fetches), and record the date, the retention figures and the transfer mechanism in the TIA and `subprocessors.md`.
  If Paystack states no retention period, ask it in writing.
- **Sentry's DPA.** It is not automatic; accept it in the account's Legal & Compliance settings and record the date.
- **Better Stack.** Monitor and heartbeat retention is not public; ask support if it matters. Re-check the recorded
  Cloudflare, Sentry and Better Stack facts against the live pages before relying on them.
- **GitHub's data protection terms** for the account (the history is kept, O4).
- **Counsel's Terms text** (Terms, Privacy Policy, DPA), the `/legal` routes and links, and then **setting
  `LEGAL_VERSIONS`** (still `null`; terms stay dormant). `docs/runbooks/release-qa.md` item 14 lists what is left.
- **Your Arabic read** of the strings above, the decision on I2 under "Controller rulings", and confirming the final
  review's I2 (a refunded objector who pays again early stays on the old terms) and m3 (the banner after the effective
  date).
- **The merge.** The M17b branch is not merged and nothing is released until you say so.
