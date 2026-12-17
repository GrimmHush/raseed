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

> **Superseded in part by M17c (2026-12-17), see the addendum at the end:** the terms flow below (the accept
> dialog, `mustAccept`, `LEGAL_VERSIONS`, `POST /company/terms-acceptance`, `TERMS_NOT_PUBLISHED`) and the refund CLI
> `billing:refund-unused` no longer exist. They are kept as history. D-161 and D-162 hold the current rules.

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
- **O6, `pilot:reconcile`.** Run on 2026-12-16, local only, against the workbooks in `docs/source` (since M18, D-163: kept
  locally and git-ignored, no longer in the repository) loaded into a local-only company in `raseed_dev`: **178 items compared, 0 differences, exit 0** ("RECONCILED: no differences").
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

## M17c (2026-12-17): terms by continued use, and refunds as payment rows

Built on the same branch and PR as M17b (`m17b-owner-rulings`, PR #36), as controller ruling C1 said, from the owner's
second-round answers of 2026-12-16 (T1 to T8, P2, P5, P9). M17, M17b and M17c are **one release**, with the web and the
API deployed together. Decisions: **D-161** (terms by continued use; supersedes the acceptance and timing parts of
D-151, D-152 and D-160; amends D-134) and **D-162** (refunds as payment rows; amends D-159). Runbooks:
`docs/runbooks/legal-publish.md` (new), `refunds.md`, `release-qa.md` item 14.

### What was built

| Task | What | Commits |
|---|---|---|
| 1 | Migration `20261216120000_m17c_terms_refunds`: `terms_versions`, `terms_acceptances`, `terms_banner_states`, `terms_email_sends`, `payment_refunds`; terms versions from the database; the `legal:publish` CLI; the signup acceptance row | `c6e3933`, `6cd4c78`, `f398279` |
| 1 fix | Migrations `120500` and `120600` (composite FK on the notice, the `auth_bootstrap` check, the refund trigger lock, publish rules, material-pending); `GET /legal/terms/current/meta`; stored dates printed | `2797b6d` |
| 2 | Removed the accept dialog, `mustAccept`, `POST /company/terms-acceptance`, `TERMS_NOT_PUBLISHED` and M17b's period logic; reshaped `GET /legal/status`; continued-use acceptance; the reworked `terms-notice` job; `POST /webhooks/resend` | `d3c0f4b`, `526a551`, `efeaa77`, `0f38357`, `7bb3454`, `e347c8e` |
| 2 fix | Per-manager sends with retries (migration `120700`), an atomic webhook rank rule, no acceptance row while leaving (Q1) | `f9680f6`, `fce76f1`, `b179e7d`, `0a12e42` |
| 3 | The managers' banner, banner seen and dismiss routes, the public `/terms` pages and version list, a Markdown renderer, signup wired to the published version | `e5f6b17` (squashed) |
| 3 fix | Past-tense banner, no cancel line while a cancel is scheduled, Terms links, `safeHref`, one signup at a time | `a264d8d` |
| 4 | `billing:refund` (one payment, capped, a separate end-access choice); the Paystack check matches a reversed payment refunded in full; the billing export `refunds`; the platform "Refunded" column; the price notice's expected-renewal wording | `2f9c934`, `385cc92`, `5771e9d`, `8c92353`, `b970568` |
| 4 fix | `--end-access month-end`; unused-month refunds (TERMS_CHANGE, the default of the period in progress) take only month-end or now; the prepaid payment first; unapplied payments get no period; add-ons listed; strict flags; the payment's own period must be annual for TERMS_CHANGE; migration `20261217120000_m17c_refund_month_end` | `7b8da01` |
| 4 fix 2 | the two-run T8 flow with no cancel scheduled (step 1 `period-end` records it; `now`/`month-end` refused on a prepaid run in full while a year is in progress); an overpaid prepaid period dropped at the default; two payments of one invoice that both look applied refused | `9aee84a` |
| 5 | Docs (D-161, D-162, runbooks, privacy inventory, API changelog, this addendum); `privacy:anonymise-user` clears the acceptance IP and `privacy:user-export` carries the acceptance, banner and send rows; `docs/ERROR-CODES.md` regenerated (it was stale after `TERMS_NOT_PUBLISHED` was removed) | see `git log` |
| final fix | The submit button's disabled colour holds 4.5:1 through its transition (CI a11y signup); `GET /legal/status` and the banner POSTs read the version on the request's own connection, signup reads no bodies (I1); the terms-email window is at least 14 days from `publishedAt` (I2); runbook fixes (I3, I4, minors) | `affd257`, `d55e409`, `c92d119`, `61a571e`, `def98e9`, `6f5006e` |

Task 4's review led to two fix rounds (the "4 fix" and "4 fix 2" rows).

**Migrations (all expand-only):** `20261216120000_m17c_terms_refunds`, `20261216120500_m17c_fixes`,
`20261216120600_m17c_material_pending`, `20261216120700_m17c_send_attempts`, `20261217120000_m17c_refund_month_end`. The old `users.terms*` columns stay,
unused (still written at signup); dropping them is a later contract migration.

### Owner confirmations of 2026-12-16

- **The banner is for managers only** (as the M17 banner was; the email goes to managers by T3).
- **Prices stay separate:** a price change keeps the price rows, its 30-day email and each company's first renewal on
  or after the price date; terms versions cover wording only.
- **Annual objectors get the unused months back.** Rulings 3, 4, 6 and 7 of the owner's first set stand.

### Rulings and their cost if wrong

The full list, with Task-by-Task numbering, is under "Rulings and their cost if wrong" in **D-161** and **D-162**. In
short:

| Ruling | Cost if wrong |
|---|---|
| C1: same branch and PR | one larger PR |
| C3: publish by the `legal:publish` CLI; no row means dormant | the owner publishes from a shell, not a console screen |
| C4: delivery status needs `RESEND_WEBHOOK_SECRET` | without it only the send result is logged |
| C5: the acceptance row and its IP are kept; de-identification clears the IP | an IP kept for proof is personal data (in the data inventory) |
| C7: old `users.terms*` columns stay | none |
| Privacy version is the terms version | a separate privacy version needs a column later |
| Signup accepts the latest published version | none |
| Version label `YYYY-MM-DD[.N]` | none |
| No version before the latest pending one; no minor while a material one is pending | a typo fix during a pending material change waits or is published as material |
| The owner role bypasses the publish triggers; the meta read is cached 60 s | an owner-role mistake is unchecked; a new version shows on signup up to a minute late (the 422 re-asks) |
| Terms emails per manager until `effectiveAt`, or 14 days after `publishedAt` if later (final review I2: a version in effect at once is still emailed); a FAILED one retried at most 3 times an hour apart; a retried PENDING email may duplicate | up to 3 extra emails to a flaky address; one duplicate at worst; a manager reached after `effectiveAt` reads "take effect on {date}" with the day past (copy owed to owner and counsel) |
| Companies that signed up on the version get no notice | none |
| Extra email copy (the refund rule, the continued-use sentence) | a copy change; owed to owner and counsel |
| Signup still writes the old `users.terms*` and the `TERMS_ACCEPTED` audit row | none |
| `email_id` is the key to the send | if not, delivery status never matches: check one real event |
| A delivery event before the send row holds its id is dropped | a status missing for milliseconds' worth of events |
| **No `CONTINUED_USE` row while a cancel is scheduled or CANCELLED (Q1)** | a scheduled-cancel customer who later undoes it is recorded at their next request after the undo. **Surface to the owner.** |
| Banner POSTs allowed while READ_ONLY | none |
| Signup waits at most 5 s for the terms read | a 5 s wait on a hung read |
| The server picks the banner version | a dismissal around a publish lands on the newer version |
| Past-tense banner after `effectiveAt` (the controller's wording) | owed to the owner |
| `GET /legal/terms` has no cache header | none |
| The signed-out `/terms` page uses the default zone | a date can read a day off near midnight |
| **Refund c1: a cancel recorded after `effectiveAt` is refused for `TERMS_CHANGE`** | the customer needs a by-hand refund. **Owed to the owner** (below) |
| Refund C1 (fix round; supersedes c2): unused-month refunds take only `month-end` or `now`; `now` loses the rest of the month | refunding months while keeping access needs a custom goodwill amount under another reason |
| Refund I1: the prepaid payment is refunded before the period in progress | a fixed order (runbook) |
| Refund M3: the default nets out every earlier refund, goodwill ones included | paying both needs a custom amount |
| Refund N1: the prepaid year is refunded with `period-end`, then the year in progress with `month-end` | a fixed order (runbook) |
| **Refund N4: the C1 guarantee covers the default amount only; a smaller custom amount is goodwill and keeps access** | nearly all the unused months can be refunded with access kept. **The owner should know** |
| Refund N5, N6 deferred: the add-on list shows refunded or unapplied add-ons; an undo after `month-end` gives 5 grace days | a misleading listing line; up to 5 days of refunded time |
| **Refund M5: a reversal refunded in full on record is matched, chargeback or not** | money out twice unseen by the check (48 h window). **Owed to the owner:** one test-mode partial refund to confirm Paystack keeps it a `success` at its amount |
| **Refund c3: `TERMS_CHANGE` has no lower bound** | a customer who cancelled before the version was published also qualifies |
| Refund c4, c5, c7: by-hand amount and a second `--payment` run documented; M17b's period checks dropped (the add-on list and the month-end cut came back in the fix round) | a manual step; add-ons are refunded by naming the payment |
| The default is computed from the invoice | off for an invoice paid by several payments: use a custom amount |
| The reconcile sees the 48-hour window only | a refund of an older payment is neither matched nor reported |
| Migration `120700` edited after its local apply | a local checksum warning only |

### Arabic strings for the owner's native read

Every string below was written or touched in M17c. The T7 banner is the owner's own wording; the rest is the
implementers' and needs a native read. Dates sit in left-to-right spans in the emails.

**Terms banner and pages (`apps/web/src/locales/ar/legal.json`)**
- `banner.leaving` (T7, the owner's, verbatim): «ينتهي اشتراكك في {{date}}. إذا جددت، تسري عليك الشروط المعمول بها وقتها.»
- `banner.billing` (unchanged): «الانتقال إلى الفوترة»
- `termsBanner.message`: «ستتغير شروطنا في {{date}}. {{link}}. إذا لم توافق، يمكنك إلغاء اشتراكك قبل {{date}}.»
- `termsBanner.messageNoCancel` (while a cancel is scheduled): «ستتغير شروطنا في {{date}}. {{link}}.»
- `termsBanner.changed` (the past-tense banner, English by the controller: "Our terms changed on {{date}}. {{link}}."): «تغيّرت شروطنا في {{date}}. {{link}}.»
- `termsBanner.seeChanges`: «اطّلع على ما تغيّر»
- `termsBanner.dismiss`: «إخفاء»
- `terms.title`: «شروط الخدمة»
- `terms.version`: «الإصدار {{version}}»
- `terms.inEffectFrom`: «سارية اعتبارًا من {{date}}»
- `terms.takesEffectOn`: «تسري اعتبارًا من {{date}}»
- `terms.summary`: «ما الذي تغيّر»
- `terms.versions`: «جميع الإصدارات»
- `terms.listEffective`: «نافذة من {{date}}»
- `terms.none`: «لم تُنشر أي شروط بعد.»
- `terms.notFound`: «لا يوجد إصدار {{version}} من الشروط.»
- `terms.error`: «تعذّر تحميل الشروط.»

**Signup, landing and navigation**
- `auth.json` `signup.readTerms`: «اقرأ الشروط»
- `auth.json` `signup.termsLoading`: «جارٍ تحميل الشروط…»
- `landing.json` `footer.terms`: «الشروط»
- `common.json` `nav.terms`: «الشروط»

**The terms-change email (`apps/api/src/email/templates.ts`, `termsChangeEmail`)**
- Subject (unchanged): «رصيد يحدّث شروط الخدمة»
- «نحدّث شروط الخدمة الخاصة برصيد. تسري الشروط المحدّثة اعتبارًا من {date}.»
- «ما الذي يتغير: {summaryAr}»
- «اقرأ الشروط المحدّثة: {link}»
- Material changes only: «إذا لم توافق، يمكنك إلغاء اشتراكك قبل {date}. في الخطة الشهرية ينتهي اشتراكك بنهاية الفترة التي دفعت مقابلها، دون استرداد. وفي الخطة السنوية نردّ إليك مقابل الأشهر الكاملة التي لم تستخدمها؛ تواصل مع الدعم.»
- «استمرارك في استخدام رصيد بعد ذلك اليوم يعني قبولك للشروط المحدّثة.»

**The price notice (`templates.ts`, P2)**
- «يسري السعر الجديد من أول تجديد لاشتراكك في {date} أو بعده. ومن المتوقع أن يكون ذلك بالنسبة لك في {renewal}. يعرض التطبيق دائمًا تاريخك الدقيق.»

**Platform console**
- `platform.json` `audit.actions.TERMS_VERSION_PUBLISHED`: «نشر إصدار من الشروط»
- `platform.json` `detail.col.refunded`: «المُسترد»

**Removed Arabic** (nothing to read): `errors.json` `TERMS_NOT_PUBLISHED`; `legal.json` `banner.message`,
`banner.messageDue`, `banner.review` and every `dialog.*` key.

### Owed by the owner (or counsel)

- **The past-tense banner wording.** After `effectiveAt` the banner reads "Our terms changed on {date}. See what's
  changed." (the controller's words), in Arabic as above. Confirm or replace.
- **The Arabic read** of every string above.
- **The email copy beyond the owner's one sentence:** the refund rule (monthly: no refund; annual: the unused whole
  months, contact support) and "If you keep using Raseed after that day, you accept the updated terms." For owner and
  counsel.
- **`RESEND_WEBHOOK_SECRET`** on Railway `api`, the Resend endpoint `https://raseedstock.com/api/webhooks/resend` and
  its events, and the one-real-event check that `email_id` equals the send id (`docs/runbooks/legal-publish.md`). Until
  then terms emails log only their send result.
- **The cancel-date attestation question.** A customer who asked to cancel before `effectiveAt` and was recorded after
  it is refused `TERMS_CHANGE`. May an operator attest the date with a flag (`billing:refund`), or is a by-hand refund
  with another reason enough? Also confirm there is no lower bound (a cancel before the version was published counts).
- **Q1:** a customer with a scheduled cancel gets no acceptance row; if they undo it, they are recorded at their next
  request. Confirm that is acceptable as proof.
- **Paystack's facts** (its Kenya merchant privacy policy, terms and BCRs: record the date, retention and transfer
  mechanism in the TIA and `subprocessors.md`; ask Paystack in writing if it states no retention period).
- **The Sentry DPA:** accept it in the account's Legal & Compliance settings and record the date.
- **Better Stack and GitHub** terms, as listed under "Still owed" in the M17b section above.
- **Counsel's Terms, Privacy Policy and DPA text**, and the owner's Arabic Terms text. Then publish with
  `legal:publish`. `docs/legal/drafts/terms.en.md` section 2 and question 13 of `docs/legal/counsel-brief.md` now describe
  continued use; counsel should read both.
- **The merge.** PR #36 is not merged and nothing is released until the owner says so.

### Gates and checks (Task 5)

- `privacy:anonymise-user` clears `terms_acceptances.ip` (the rows stay); `privacy:user-export` carries
  `termsAcceptances`, `termsBannerStates` and `termsEmailSends`. Both are pinned in `test/privacy-cli.e2e-spec.ts` (11
  tests; the two new ones fail with the code reverted).
- `node scripts/error-code-table.mjs` regenerated `docs/ERROR-CODES.md`; CI's staleness check would have failed on the
  removed `TERMS_NOT_PUBLISHED` row.
