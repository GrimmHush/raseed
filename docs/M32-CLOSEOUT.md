# M32 close-out: Raseed Stock, the new look, and forms that help

**In plain words.** The product is called Raseed Stock everywhere a person reads its name. It has a new logo, "Raseed" over
"Stock". The app and the website are calmer and larger, in the same colours. Forms say what to enter, beside the field, as
soon as it can be known.

- **Plan:** `docs/superpowers/plans/2026-12-24-m32-raseed-stock-redesign.md`. **Decision:** D-214.
- **Branch:** `m32-raseed-stock-and-redesign`. No migration, no API change. Live since 2026-12-24 as `release-2026-12-24.3`.

## Delivered

| Part | Where | Checked by |
|---|---|---|
| The name | emails, reports, manifests, all texts | unit tests in both apps |
| The logo, the app icons, a one-letter tab icon | `apps/web/scripts/make-icons.mjs`, `wordmark.json` | looked at from 16 to 512 px |
| The look | `tailwind.config.ts`, `components/ui`, `components/shell`, the website, the signed-out and pay pages | `contrast.test.ts`, `focusOutline.test.ts` |
| Account menu | `components/shell/AccountMenu.tsx` | `AccountMenu.test.tsx` |
| Checks while typing | `useFormErrors`, `useRecheck` in `components/ui/formValidation.ts` | `useFormErrors.test.tsx` and each form's tests |
| A message for each problem, 28 clearer errors | `auth/formErrors.ts`, `locales/*/errors.json` | `formErrors.test.tsx`, `docs/ERROR-CODES.md` |
| Show password, the length ring, save notes, plus and minus, "left after this" | `components/ui`, `components/movement-fields/QtyInput.tsx` | `PasswordRule.test.tsx`, `movementBody.test.ts` |

## What the review and the pictures found

An independent review (11 findings) and a look at every screen's CI picture, in both languages. Fixed, each with its test
where a test can see it:

- The focus outline was white on the light page: a class on the frame matched the rule for dark areas. The keyboard walks
  in CI caught it too. The frame has its own class now (`.app-frame`).
- A refusal from the server went away at the next keystroke, though nothing was put right. It stays until the next submit.
- Four checks said only "check this value" (a future date, too many decimals, too many entries, zero). Each has its words.
- Plus and minus turned unreadable text into a number. They are off until the text is a number.
- On a phone the top bar took two rows. It takes one: "Online" is only the green dot there; "Offline" stays in words.
- In Arabic, item codes sat on the wrong side of their cell, and a unit touched its number.
- Link buttons, back links and card borders had two styles each. They have one (`buttonLinkClass`, `BACK_LINK`).

Left on purpose: the account button's name for a screen reader is "Account", not the initials it shows.

## Rulings, and what each costs if wrong

1. **One logo for both languages,** in Latin letters. If wrong: an Arabic drawing and its icons, about an hour.
2. **The browser tab shows the letter R alone.** If wrong: change one line; the two words would be a smudge there.
3. **The chosen segment is filled teal,** not white on grey as in the mock-up, because it is read outdoors. If wrong: one class.
4. **Language, password and log out are one press further away.** If wrong: put the language back in the bar.
5. **"Issued this month" and "Needs you" from the mock-up are not built:** the first needs a new figure from the server, the
   second repeats the alert bar. If wrong: a small API change and a card.
6. **The website keeps all eight features and every existing sentence.** If wrong: cut some.

## Questions for the client

None new.
