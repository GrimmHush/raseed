# M35: easier to find, easier to start, dark mode

From the owner's six points of 2026-12-25. Three steps, one pull request each.

## Rulings

1. **Billing always shows what can be bought** (D-223). What cannot be used now is turned off, with the reason. No early subscription for
   a prepaid company (owner).
2. **Landing prices count** to the other figure when the period is switched; at once with reduced motion.
3. **Urgent alerts speak up once** (D-223): a card for new ones, names on the dashboard, a number on the installed app's icon.
4. **Install is offered by a card** (D-224): back after 48 hours on a phone, a week on a computer, never once installed (owner).
5. **A short walkthrough** on the first sign-in, by role, which can be skipped and replayed from Help & support. The setup checklist stays.
6. **Dark mode:** Light, Dark or Automatic, in the account menu. PDFs and the public pages stay light.

## Steps

1. Points 1 to 4 (`feat/m35-billing-alerts-install`). Done when the options show in every billing state and the unit tests hold the rules.
2. Point 5 (`feat/m35-walkthrough`).
3. Point 6 (`feat/m35-dark-mode`): the colours become variables with a dark set; contrast tests run on both sets.
4. Carried from M34: item card pictures in the role guides, the upgrade fixture for the current schema.

Close-out: `docs/M35-CLOSEOUT.md`, with step 3.
