# M27 close-out: the owner's answers of 2026-12-22

> **After this was written (2026-12-22):** the owner said "merge and release". Pull request #61 is merged and M27 is
> live as `release-2026-12-22` (master `2a4cbd25`), with PR #59 and the third audit; the legal texts followed as
> `release-2026-12-22.2`. Where the text below says "not merged" or "not released", read this note instead. The release
> record is the first note of `docs/AGENT-HANDOVER.md` section 1. Still owed: the "M27 checks" in
> `docs/runbooks/release-qa.md`.

**In plain words.** M27 records the owner's answers to M26's open questions and builds what the owner asked for:
- a new user with an email gets an **invite email** with a link to set their own password (single use, 72 hours);
- everyone with an email gets a **maintenance email** before an announced window starts, once per window, beside the
  M26 banner;
- management gets a **payment-failed email** when a payment did not go through, once per attempt;
- **Help & support** shows WhatsApp +254 795 029 950, the hours (Monday to Friday, 08:00 to 17:00 Nairobi time) and a
  reply within one business day; the landing page's
  second button is "Chat on WhatsApp";
- the **setup price** (KES 20,000 or the dollar equivalent) and the **quiet window** (19:00 to 07:00 Nairobi) are in the
  runbooks, and the native Arabic read of M26 is recorded as passed.

What is still owed: Paystack going live, and when to merge and release ("Owed to you" below).

- **Plan:** `docs/superpowers/plans/2026-12-22-m27-owner-answers.md`.
- **Decision:** D-198 (new). It holds the owner's answers verbatim and every ruling with its cost if wrong.
- **Branch:** `m27-owner-answers`, cut from master after "Merge pull request #58". Pull request #61.
- **Process:** one agent, test first, self-reviewed. Tests that need a database ran in CI only.

## Delivered

| Part | Where | Tests |
|---|---|---|
| The migration: `billing_notices_kind_check` gains `MAINTENANCE` and `PAYMENT_FAILED` | `apps/api/prisma/migrations/20261223100000_m27_notice_kinds/` | the CI migration checks |
| Three email templates, en and ar, text and HTML | `inviteEmail`, `maintenanceEmail`, `paymentFailedEmail` in `apps/api/src/email/templates.ts` | `templates.test.ts` "M27 emails" |
| The invite | `AuthService.prepareInvite`, `UsersService.create`, `UsersController.create` (`AfterCommitEffect`) | `users.e2e-spec.ts` "the invite email (M27)", `deadlock-retry.e2e-spec.ts` (one email per committed attempt) |
| The maintenance email | `maintenanceEmailDue`, `maintenanceKey`, `parseMaintenanceKey` in `apps/api/src/me/maintenance.ts`; `BillingSweepJob.runCompany`; `everyoneRecipients` | `maintenance.test.ts`, `billing-sweep.test.ts`, `billing-sweep.e2e-spec.ts` "the maintenance email (M27)" |
| The payment-failed email | `apps/api/src/jobs/payment-failed.ts`; `BillingSweepJob.prepare` and `runCompany`; `BillingNoticesService.prepare` | `payment-failed.test.ts`, `billing-sweep.e2e-spec.ts` "the payment-failed email (M27)" |
| The web | `TemporaryPasswordDialog` (`invited`), `AddUserForm`, `Users`, `ResetPassword` (`invite=1`), `SupportDialog`, `supportConfig` (`SUPPORT_WHATSAPP`, `displayWhatsapp`), `LandingContact` | `Users.test.tsx`, `ResetPassword.test.tsx`, `SupportDialog.test.tsx`, `supportConfig.test.ts`, `Landing.test.tsx` |
| Records | D-198, this file, `API-CHANGELOG.md` "M27", the handover, release-qa "M27 checks", the runbooks, checklists 20 and 21, `00-OWNER-ACTIONS.md`, help `roles` and `whats-new` | docs only |

## Rulings

D-198 lists all 21 with their cost if wrong. The ones the owner may not expect:
- **The setup allowance** (plan ruling 1, now the owner's answer): one walkthrough and one round of corrections, with
  one import from one workbook layout, within 30 days of payment; more is quoted separately.
- **The temporary password is still issued** with an invite, behind a button (plan ruling 8): installed clients expect
  it, and it covers a user whose email does not arrive.
- **No email for a refusal shown at once** (plan ruling 13), and only for the invoice's newest attempt while it is open
  (plan ruling 15).
- **The sweep marks a failure nobody watched** from Paystack's list after an hour (plan ruling 14).
- **No maintenance email to a cancelled company, and none to say a window was cancelled** (build ruling 19).
- **The landing page's demo-email button is gone**: the second button is always WhatsApp (build ruling 20).

## Deferred

- The sweep reads Paystack's 48-hour list on every 6-hourly call (one more provider request per call), as
  `paystack-reconcile` does. Left as it is.
- A maintenance notice with at least one reached recipient is stamped sent; a recipient whose send failed is not
  retried, as for every billing notice. Left as it is.

- An invite resend button. "Forgot password?" and the manager's "Reset password" cover a lost invite.
- A notification list in the app. The banner is the in-app notice.

## Owed to you

1. **Paystack live.** The account is verified but in test mode. Whether cards from Egypt and Turkey are accepted is
   Paystack's answer once live, not a code change; ask Paystack support which card countries your account accepts.
2. **Merge and release**, after the `gate` check on pull request #61 is green. Then run release-qa "M27 checks". The
   most important: setting a maintenance window now emails every user, so never set a test window on production.

## Answered on 2026-12-22, after the build

- Support: Monday to Friday, 08:00 to 17:00 Nairobi time, a reply within one business day (Kenyan public holidays
  excluded). In Help & support (`support.hoursValue`, `support.replyTime`) and the What's new entry.
- The native Arabic read of the M27 text: approved.
- The setup allowance: one walkthrough and one round of corrections (D-198 ruling 1, now the owner's answer).
- D-196's open items (M25): all accepted as recommended; recorded in D-198 and marked in `docs/M25-CLOSEOUT.md`.
  `express` is now an `apps/api` devDependency (4.22.3) and leaves knip's ignore list.

## Verification

- **Independent whole-branch review:** no Critical or Important findings. Its fix wave is D-198 rulings 22 to 24: card
  failures from the provider list wait 24 hours, a reference also listed paid or reversed is never marked failed, and
  the add-user form and invite dialog say where the link goes and how to cancel it. Tests: `payment-failed.test.ts`,
  `billing-sweep.e2e-spec.ts` (a card failure at 2 and 25 hours; a reference listed failed and paid), `Users.test.tsx`.
  Already covered and checked: an invite used twice and after a forgot-password request (`users.e2e-spec.ts` "the
  invite email (M27)"), and a rolled-back `POST /users` sending no email (`deadlock-retry.e2e-spec.ts`: one email for
  the committed attempt only).

- Locally: `pnpm lint` (with knip given placeholder test database URLs it never connects to), `pnpm typecheck`, and the
  focused unit files named above (Jest and Vitest, no database).
- CI: pull request #61. The run on the final head is recorded in the pull request.
