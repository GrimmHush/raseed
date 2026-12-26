# M35 close-out: easier to find, easier to start, dark mode

**In plain words.** Billing always shows how to change plan and add seats or projects. New urgent alerts speak up once. The app offers to be
installed. New users are shown around. There is a dark mode. A subscriber can move between monthly and
annual billing.

- **Plan:** `docs/superpowers/plans/2026-12-25-m35-easier-to-find-and-start.md`. **Decisions:** D-223 to D-227.
- **Released** as `release-2026-12-26` (PR #91 to #95).
- **One migration**, expand-only: `provider_subscriptions.nextInterval`. API: see `docs/API-CHANGELOG.md`.

## Delivered

| Part | Where | Checked by |
|---|---|---|
| Billing options always shown, with the reason when off | `PaddleBilling.tsx`, `UsageCard.tsx`, `purchaseHold.ts`, `HoldReason.tsx` | `PaddleBilling.test.tsx` |
| Card for new urgent alerts | `UrgentNotice.tsx`, `seenAlerts.ts`, `alerts.service.ts` | `UrgentNotice.test.tsx`, `alerts.e2e-spec.ts` |
| Urgent alerts by name on the dashboard | `NeedsAttention.tsx`, `alertRow.tsx` | `NeedsAttention.test.tsx` |
| Number on the installed app's icon | `appBadge.ts` | not proven on a device |
| Install card, and Install in Help & support | `InstallNotice.tsx`, `installStore.ts`, `SupportDialog.tsx` | `installStore.test.ts`, `InstallNotice.test.tsx`, `a11y.spec.ts` |
| Prices that count on the front page | `useCountTo.ts`, `LandingPricing.tsx` | `useCountTo.test.ts`, `landing.spec.ts` |
| Walkthrough by role | `tour/` | `Tour.test.tsx`, `a11y.spec.ts` |
| Dark mode | `palette.ts`, `theme/themeStore.ts`, `ThemeControl.tsx`, `locale-boot.js` | `contrast.test.ts` (both themes), `themeStore.test.ts`, `focusOutline.test.ts`, `a11y.spec.ts` |
| Monthly and annual billing for subscribers; the right charge after an unbilled change | `paddle-subscription.service.ts`, `paddle-purchase.ts`, `ChangePlanCard.tsx` | `payments-paddle.e2e-spec.ts`, `intervalChange.test.tsx`; not yet a real switch in Paddle's test mode |
| Role guide pictures taken in CI; upgrade fixture on the live schema | `screens.yml`, `release-fixture.sql` | the `screens` and `upgrade` jobs |

An independent review of the whole change found nine points. Eight were fixed. The ninth is wanted: the install card is decided as a screen opens,
so it never pushes a form down in use.

## Rulings, and what each costs if wrong

1. **A prepaid company cannot subscribe early** (owner). It sees the options turned off and the date. If wrong: the checkout's refusal and
   the billing date it asks Paddle for.
2. **The walkthrough is remembered per browser,** so everyone sees it once on each device. If wrong: a column on the user.
3. **A dark device gets a dark app** after the first sign-in, without being asked. If wrong: the default in `adoptDeviceTheme`.
4. **The front page and paper stay light.** If wrong: `holdLight` in `Landing.tsx`.
5. **On an iPhone the user says "I've added it".** Safari does not tell us, so without it the card is back every 24 hours (D-230), unless "Don't show again" was chosen.

6. **Annual to monthly waits for the end of the paid year,** so nothing is refunded. Since D-229 monthly to annual waits too. If wrong: `timed` in
   `paddle-subscription.service.ts`.

## Owed to the owner: real devices

The install card and the icon number on an Android phone and an iPhone; dark mode on a phone outdoors.

## After the release (2026-12-26)

The walkthrough opens every screen a role needs (D-228), closing a dialog no longer jumps to the top of the page, and the front page's
footer is in columns. A larger plan, more seats or more projects start now or with the next payment, as the customer chooses; a smaller plan, fewer
seats or projects, and another billing period wait for that payment, are listed on Billing, and can be undone (D-229; one expand-only
migration, `provider_subscriptions.nextChanges`). Released the same day as `release-2026-12-26.2` (PR #96 to #98).
Then a card that names what is new, "Remind me later" and "Don't show again" on the Install card, and "Current plan" only on the
billing period paid for (D-230), released the same day as `release-2026-12-26.4` (PR #99 and #100). Then a larger plan lets go of the extra
projects it includes (D-231), released the same day as `release-2026-12-26.5` (PR #101).
Then extra seats set on Billing in the trial, extras that can be removed before paying, and clear words when a seat or project is in use
(D-233), as `release-2026-12-27`.

## Owed before Paddle goes live

In Paddle's test mode: one real change of each kind in `release-qa.md` "M31 checks", Change, through one renewal. Only price previews were run there.
Terms version 2026-12-26 (section 11) is published and applies from 2027-01-26.

## Questions for the client

None new.
