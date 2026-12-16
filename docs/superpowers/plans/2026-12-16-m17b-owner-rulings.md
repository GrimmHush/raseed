# M17b: the owner's answers to the M17 owed items

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** Build the owner's 2026-12-16 answers to the M17 close-out's "Owed to you". These clear the Terms
publish blockers in `docs/runbooks/release-qa.md` item 14.

**Base:** master `77f2c07` (M17 merged). **Branch:** `m17b-owner-rulings`. One PR. It is not merged without the
owner's word, and nothing is released.

## Owner answers (2026-12-16, binding)

- **O1. Cancels and refunds.** A cancel always runs to the end of the paid period (built in M17).
  - Refunds are only for disputes: a customer forgot to cancel before a renewal, chose the wrong plan, or the
    app did not work as promised.
  - Rejecting new terms is also a valid reason:
    - MONTHLY: no refund; the plan just ends at the end of the paid month.
    - ANNUAL: the unused *whole* months are refunded. Used for 1.5 months → 10 months back.
- **O2. The banner after a manager declines and schedules a cancel.** It drops "please accept". It shows "ends on
  {date}; the new terms don't apply to you" and a link to Billing.
- **O3. Ruling 9 (D-151) is reversed.** A subscription runs on the old terms. New terms apply to the new period.
- **O4. GitHub history:** recorded, not rewritten. GitHub goes into the data inventory.
- **O5. Transfer impact assessments:** the Cloudflare, Sentry, Paystack and Better Stack facts are filled in from
  their public pages.
- **O6.** `pilot:reconcile` is run against the workbooks in `docs/source`, local only.
- **O7.** The owner sends the Arabic text for a native read.

## Controller rulings (cost if wrong in brackets)

- **R1. O3 applies to material changes, for both intervals.**
  - A company's effective date is the first paid-period boundary at or after
    `max(termsEffectiveFrom, coveredBeforeNotice)`. With no boundary that late, it is that max.
  - `coveredBeforeNotice` is the latest `after.periodEndsAt` of the company's `SUBSCRIPTION_RENEWED` audit rows
    created before `termsNoticeFrom`, the same source the invoice PDF already uses for a payment's period. It is
    null when there are none.
  - Minor changes still take effect on `termsEffectiveFrom` (notice plus continued use).
  - [a monthly company's date moves up to a month later; a renewal paid before the notice keeps the old terms to its end]
- **R2. Refunds are paid by hand in the Paystack dashboard.** The app records them and ends access through a
  CLI, `billing:refund-unused`. Nothing calls a refund API. [a manual step for the owner]
- **R3. Counting unused whole months.**
  - Months count from each paid period's start, in calendar months. A month counts as used once it has
    started.
  - A paid period that has not started at all refunds in full.
  - Amount per period = `floor(invoice.amountKes × unusedMonths / monthsInPeriod)`, from the invoice its
    `SUBSCRIPTION_RENEWED` row names.
  - [rounding down costs the customer under 1 KES per period]
- **R4. `billing:refund-unused` reasons.**
  - Reasons: `TERMS_OBJECTION` and `FORGOT_TO_CANCEL`. `TERMS_OBJECTION` is refused for MONTHLY (O1).
  - `--execute` sets `periodEndsAt` and `cancelsAt` to the end of the last started month and drops the unstarted
    starts. Undo then cannot bring back refunded time.
  - It writes a `SUBSCRIPTION_REFUND_RECORDED` audit row with the reason, months and KES.
  - Without `--execute` it only prints.
  - Wrong-plan and not-as-promised disputes are handled case by case in the runbook (the amount is the owner's call).
  - [a dispute needing a partial refund is handled by hand]
- **R5. The Terms publish blockers from M17 (Task 7 minors a and b) are fixed here.** They are next to the O2
  change. [none]

## Global constraints

- **Terms stay dormant:** `LEGAL_VERSIONS` stays `null`.
- **Tests:** CI's suites are not run locally. Implementers run only the focused files they touch, plus root
  `pnpm lint` and `pnpm typecheck`.
- **Scripts build:** a CLI that ships in the image goes into `apps/api/tsconfig.scripts.json`, and
  `node_modules/.bin/tsc -p tsconfig.scripts.json --noEmit` (in `apps/api`) must pass. Only the image job
  compiles it.
- **Copy:** each copy change goes into en and ar together. The ar text is listed for the owner's native read.
- **Databases:** never reset, drop or truncate a database to get past a prompt. Never use a production URL.
- **Commits:** every commit stays green, with each test in the same commit as the code it covers. Commit trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

---

### Task 1: The terms take effect at the new period (O3, R1)

**Files:**
- `packages/shared/src/legal.ts` (`termsEffectiveAt`, `legalStatus`) and `legal.test.ts`
- `apps/api/src/legal/legal.service.ts`
- `apps/api/src/billing/billing-notices.service.ts` (the terms-notice facts)
- `test/legal.e2e-spec.ts` and `test/terms-notice.e2e-spec.ts`
- the doc comment on `termsChangeEmail`

- [ ] `termsEffectiveAt(versions, sub, coveredBeforeNotice: Date | null)`:
  - for a material change, apply R1 for every interval;
  - for a minor change, use `termsEffectiveFrom`.
- [ ] `legalStatus(versions, accepted, sub, now, coveredBeforeNotice)` passes it through.
- [ ] Add a shared API helper `coveredBeforeNotice(db, noticeFrom)`, reading tenant `audit_logs`
  `SUBSCRIPTION_RENEWED` rows with `createdAt < noticeFrom`. Use it in both callers.
- [ ] Unit tests, with exact dates:
  - **Monthly:** paid Nov 1 to Dec 1, notice Nov 10, effective Dec 10. The date is Jan 1 if renewed on Dec 1 after
    the notice, and Dec 10 if lapsed.
  - **Annual year prepaid before the notice:** a renewal paid Oct 1 for Jan 1 to the next Jan 1, notice Nov 10,
    effective Dec 10. The date is the following Jan 1, not Jan 1.
  - **The same renewal paid after the notice:** the date is Jan 1.
  - **Minor change:** the date is `termsEffectiveFrom`.
  - **No subscription rows before the notice:** the date is the first boundary at or after `termsEffectiveFrom`.
- [ ] e2e: the status `effectiveFrom` for a company whose renewal audit row predates the notice. The email's
  `effectiveOn` matches it.

### Task 2: The refund rules and `billing:refund-unused` (O1, R2–R4)

**Files:**
- new `packages/shared/src/refunds.ts` and `refunds.test.ts`
- new `apps/api/scripts/billing-refund-unused.ts`
- its e2e test, `test/cli-billing-refund-unused.e2e-spec.ts`
- the `apps/api/package.json` script
- `tsconfig.scripts.json`
- the audit action registry
- copy: `billing.refundRule` and `legal:dialog.decline` (en and ar), and `termsChangeEmail` (en and ar)
- `docs/legal/drafts/terms.en.md` (the change and refund paragraphs)
- new `docs/runbooks/refunds.md`

- [ ] `unusedWholeMonths(periodStart, periodEnd, at): { used: number; unused: number; total: number }`, in calendar
  months. Tests:
  - start Nov 1 annual, at Dec 16 → used 2, unused 10;
  - at Nov 1 exactly → used 1, unused 11;
  - at the period end → unused 0.
  - A period whose start is after `at` → unused = total.
- [ ] Copy (en; write the ar to match):
  - **`billing.refundRule`:** "Payments are not refunded for unused time, except in a dispute (you forgot to cancel
    before a renewal, chose the wrong plan, or the app did not work as promised) or when you reject a change to our
    terms on an annual plan. The setup fee is not refundable once setup is done."
  - **`legal:dialog.decline`, and the email's material sentence:** "If you do not accept, you can cancel. On a monthly
    plan your subscription ends at the end of the month you have paid for, with no refund. On an annual plan we
    refund the whole months you have not started; contact support."
- [ ] The CLI. Its tests cover:
  - a dry run printing the months and KES;
  - `TERMS_OBJECTION` refused for MONTHLY;
  - `--execute` setting the dates and the audit row;
  - a prepaid unstarted period refunded in full;
  - a second `--execute` refused (nothing unused).
- [ ] The runbook gives the steps:
  1. Check the reason.
  2. Do a dry run.
  3. Refund in Paystack.
  4. Run `--execute`.
  5. Tell the customer.
  6. Handle the wrong-plan and not-as-promised cases.

### Task 3: The objector banner and the two Task 7 publish blockers (O2, R5)

**Files:**
- `apps/web/src/components/TermsNotice.tsx` and its test
- `apps/web/src/components/shell/LegalStatus.tsx` and its test
- `legal.json` (en and ar)

- [ ] **Objector banner:** when a material version is not accepted and a cancel is scheduled, the banner reads
  `legal:banner.leaving`, "Your subscription ends on {{date}}. The new terms do not apply to you.", with a link to
  Billing (`legal:banner.billing`). Take the date from the subscription's `cancelsAt` the shell already holds; add
  it to `/legal/status` only if the web does not hold it.
- [ ] **Stale status after a user switch (T7a):** guard on the user id before storing the status. The test is a slow
  read for user A resolving after a switch to B.
- [ ] **CANCELLED banner flash (T7b):** show nothing until the subscription is known. The test covers a CANCELLED
  company's first render.

### Task 4: Docs

- [ ] **Decisions:**
  - D-159: O1 and R2 to R4, amending D-148's refund rule.
  - D-160: O3 and R1, reversing D-151's prepaid-year ruling. Amend D-151's text to point to it.
- [ ] **`release-qa.md` item 14:** the four blockers are resolved. What remains is counsel's text, setting
  `LEGAL_VERSIONS` and the `/legal` routes.
- [ ] **`docs/privacy/data-inventory.md`:** GitHub, holding the pilot Supervisor first names in history (O4,
  recorded, not rewritten).
- [ ] **TIA:**
  - fill the Cloudflare, Sentry, Paystack and Better Stack gaps from the controller's research file, with URLs and
    the read date;
  - the GitHub section's conclusion becomes "record".
- [ ] **`subprocessors.md`:** the same facts.
- [ ] **API-CHANGELOG:** the CLI, `effectiveFrom` semantics, and the status field if one was added.
- [ ] **`docs/M17-CLOSEOUT.md`:** an "Owner answers (2026-12-16)" addendum, with the reconcile result (O6) and the
  ar strings for O7.
