# M27: the owner's answers of 2026-12-22, implementation plan

**Goal:** Record the owner's answers to D-197's open items and build the three emails the owner asked for: a
planned-maintenance email, an invite email with a set-password link, and a payment-failed email. Put the support
WhatsApp number and hours in the app.

**Architecture:** No new table. The two new company-wide emails ride the existing email sent-log, `billing_notices`,
as two new kinds (`MAINTENANCE`, `PAYMENT_FAILED`), reserved by the billing sweep (every 6 hours) and delivered by
`BillingNoticesService.deliver` after the reserving transaction commits. The invite is a `password_reset_tokens` row
with a 72-hour expiry, created in the `POST /users` transaction and mailed through `AfterCommitEffect`; it is spent by
the existing `POST /auth/reset-password`. The WhatsApp number becomes the web default (the build variable still
overrides it).

**Tech stack:** NestJS, Prisma (one hand-written migration), zod 4, React, i18next, Vitest, Jest. No new dependency.

**Spec:** the owner's answers below; D-197 (M26) and its open items; `docs/AGENT-HANDOVER.md` §4 and §5.

## The owner's answers (2026-12-22)

1. The setup service costs **KES 20,000, or the USD equivalent**.
2. Releases and planned maintenance happen **any time between 19:00 and 07:00 Africa/Nairobi**.
3. The native Arabic read of the M26 help articles, tips, banner and welcome email is **done and passed**.
4. Reversed and added: a **maintenance email** and an in-app notification; an **invite email** when an owner creates a
   user with an email, whose link lets the user create or change their password; a **failed-payment email**. Plan
   ruling 7 of M26 (a window still counts against availability) stands.
5. Support: WhatsApp **+254 795 029 950**, hours **08:00 to 17:00 Africa/Nairobi**.

## Plan rulings (the agent's, under D-190's delegation; each reversible by the owner)

1. **The setup allowance** (the owner gave the price, not the time): two walkthrough sessions, three hours in all; one
   data import from one workbook; two rounds of corrections to the imported data; all within 30 days of payment.
   More is quoted separately. The USD price is KES 20,000 at the day's rate on the invoice date, rounded up to the
   dollar. *For the owner to confirm.*
2. **The quiet window is a rule for people, not code.** The API does not refuse a window outside 19:00 to 07:00
   Nairobi: an emergency may need daytime. The runbooks state it (16:00 to 04:00 UTC).
3. **No new job, no new table.** The maintenance and payment-failed emails are reserved by `billing-sweep`, which the
   cron already calls every 6 hours, in `billing_notices` (two new kinds in its CHECK). No cron or ops script change.
4. **Maintenance recipients: every active user with an email address**, verified or not, each in their own language.
   The banner reaches every signed-in user; the email reaches the same people where an address exists. A manager
   typed the address, as billing emails go to managers unverified.
5. **One maintenance email per company per announced window**, keyed by the start and end instants. A changed end
   is a new window and is mailed again. It is reserved only while the window has not started: a window announced with
   less notice than the next sweep may get no email (the runbook asks for 48 hours). A recipient whose send failed is
   not retried when another recipient of the company was reached (the billing notices' rule).
6. **The in-app notification is the banner M26 built.** The app has no notification list or inbox to add it to.
7. **The invite is a set-password link: a `password_reset_tokens` row valid 72 hours, single use**, created only when
   the new user has an email and an email provider is configured. It goes to `/reset-password?token=…&invite=1`; the
   page then reads "Set your password". The same `POST /auth/reset-password` spends it. No token purpose column.
8. **`POST /users` still returns `temporaryPassword`** (additive: installed web clients read it). It gains `invited`.
   The new web shows the invite and keeps the temporary password behind a button, for a user who cannot reach their
   mail; the creator never types a password. A user without an email is created exactly as before.
9. **No new audit action.** `USER_CREATED` gains `invited: true|false` in `after`; the link's use is audited as any
   reset link (`USER_PASSWORD_CHANGED`, `via: 'RESET_LINK'`).
10. **No invite resend route and no new rate limit.** Creating users is MANAGEMENT-only and bounded by seats; an
    expired invite is replaced by "Forgot password?" or the manager's "Reset password". A forgot-password request,
    a manager's reset, a password change, a deactivation and an email change void the invite, as they void any link.
11. **The invite link does not mark the address verified**, as a reset link does not.
12. **Payment-failed emails go to every active MANAGEMENT user with an email** (the billing recipients), once per
    attempt (`billing_notices` key = the attempt id).
13. **No email for a refusal shown at once** (`payment_attempt_outcomes.source = 'INITIATE'`): the user who pressed Pay
    read it on screen. Every other failed outcome is mailed.
14. **The sweep learns failures nobody watched.** It reads Paystack's transaction list for the last 48 hours once per
    call (as `paystack-reconcile` does) and records a FAILED outcome (`source = 'VERIFY'`, the provider's own answer)
    for an attempt with none, at least 1 hour old, on an OPEN invoice, whose reference the list shows as failed or
    abandoned. A list that cannot be read is logged and the sweep goes on.
15. **Mailed only while it still matters:** the attempt is its invoice's newest, the invoice is still OPEN, and the
    outcome is less than 3 days old. A failure followed by a successful retry before the sweep gets no email.
16. **WhatsApp and hours are a web default.** `SUPPORT_WHATSAPP = '254795029950'` is used when `VITE_SUPPORT_WHATSAPP`
    is unset; a set, valid variable still wins. The number shows grouped as `+254 795 029 950`, with Western digits in
    both languages; the hours line reads "08:00 to 17:00, Nairobi time". The owner gave no days of the week.
17. **The Arabic read is recorded as the owner reported it**, with no reader's name.

## Global constraints

As in the M26 plan: tests run in CI; locally only `pnpm lint`, `pnpm typecheck` and focused unit files that need no
database. No `migrate dev`, no non-local database, no `railway`. The migration is expand-only with its `-- Rollback:`
line. Every string in both languages. Error codes and audit actions: none added.

## Tasks

### Task 1: the migration and the notice kinds

**Files:** `apps/api/prisma/migrations/20261223100000_m27_notice_kinds/migration.sql`, `apps/api/prisma/schema.prisma`
(the `BillingNotice` comment), `apps/api/src/billing/billing-notices.service.ts`.

- [x] Write the migration: drop and re-add `billing_notices_kind_check` with `MAINTENANCE` and `PAYMENT_FAILED`.
- [x] `BillingNoticeKind` gains both (`JOB_SENT_KINDS`); `SWEEP_RETRIED_KINDS` stays `PRICE_CHANGE`, `PAYMENT_RECEIVED`.
- [x] `prepare` builds both kinds; a notice may carry its own recipients (maintenance: every active user with an email).

### Task 2: the three email templates (test first)

**Files:** `apps/api/src/email/templates.ts`, `templates.test.ts`.

- [x] Tests: `inviteEmail`, `maintenanceEmail`, `paymentFailedEmail` in en and ar; the link only in the invite; no
  Arabic in an English subject and the reverse; Western digits; values escaped in the HTML.
- [x] Implement them in the file's style (plain HTML paragraphs, `partsBody` for the billing-side ones).

### Task 3: the invite (test first)

**Files:** `apps/api/src/users/users.service.ts`, `users.controller.ts`, `apps/api/src/auth/auth.service.ts`
(`prepareInvite`), `packages/shared/src/schemas/responses.ts`, `apps/api/test/users.e2e-spec.ts`,
`apps/api/test/password-reset.e2e-spec.ts`.

- [x] e2e (CI): an emailed user gets one invite email with a link that sets the password once and clears the forced
  change; a phone-only user gets none; no provider, none; `invited` in the answer; the token is stored hashed; a
  forgot-password request voids it; the link expires after 72 hours.
- [x] `AuthService.prepareInvite(db, user)` writes the token in the caller's transaction and returns the send.
- [x] `UsersService.create` returns `AfterCommitEffect` when there is something to send.

### Task 4: maintenance and payment-failed in the billing sweep (test first)

**Files:** `apps/api/src/jobs/billing-sweep.ts`, `apps/api/src/jobs/maintenance-notice.ts`,
`apps/api/src/jobs/payment-failed.ts` (with `.test.ts` for the pure parts),
`apps/api/src/billing/providers/fake.provider.ts`, `apps/api/test/billing-sweep.e2e-spec.ts`.

- [x] Unit: `maintenanceKey`, `maintenanceDue` (before the start only); `failedToRecord` (age, OPEN, newest, list).
- [x] e2e (CI): one maintenance email per user with an email per window, none after a second sweep, a new one for a
  changed end; a VERIFY outcome mails the managers once; an INITIATE one mails nobody; a paid invoice mails nobody; a
  failed listed transaction is recorded and mailed.
- [x] Implement.

### Task 5: the web

**Files:** `apps/web/src/components/AddUserForm.tsx`, `apps/web/src/routes/Users.tsx`,
`apps/web/src/components/TemporaryPasswordDialog.tsx`, `apps/web/src/routes/ResetPassword.tsx`,
`apps/web/src/support/supportConfig.ts`, `apps/web/src/components/SupportDialog.tsx`, their tests, `locales/{en,ar}`.

- [x] Tests first: the support dialog shows the number and hours with no variable set; the variable still wins; the
  invite confirmation; the set-password heading.
- [x] Implement.

### Task 6: the records

- [x] D-198 at the top of `docs/DECISIONS.md`; `docs/M27-CLOSEOUT.md`; the handover §1 note and §4 lines;
  `docs/API-CHANGELOG.md` "M27"; release-qa "M27 checks"; the runbooks (`setup-service`, `maintenance-window`,
  `release-qa`), `00-OWNER-ACTIONS.md`, checklist 20 and 21 lines, the help articles that say the number is owed.
- [x] `pnpm lint`, `pnpm typecheck`; push; the pull request; CI until `gate` is green.
