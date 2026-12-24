# M32: Raseed Stock, the new look, and forms that help

Owner's words: rename Raseed to Raseed Stock; modernise the UI with Paddle and Apple as references, colours kept;
rework micro-interactions, error messages, helper text, inline validation and form feedback; an icon with "Raseed" over
"Stock", refined and elegant. Mock-ups approved 2026-12-24. No release until the owner says so.

## Rulings

1. **Name.** "Raseed Stock" wherever a user reads it, "رصيد ستوك" in Arabic. Internal identifiers stay.
2. **Logo.** The two words one above the other at one width, "Raseed" semibold, "Stock" light. One logo for both
   languages. A browser tab shows the single letter R: two words cannot be read at 16 px.
3. **Colours.** No new hue. The teal-to-navy gradient goes; the frame is brand-950, already in the palette.
4. **Motion** answers an action and lasts at most 200 ms. It moves or scales, it never fades text, so words keep their
   contrast on every frame. `prefers-reduced-motion` turns all of it off.
5. **When a field speaks.** Not while it is first typed in; on leaving it, if it was edited; from then on it is
   re-checked at each keystroke and the message goes as soon as the value is right. Submit checks everything and
   focuses the first problem (or the summary, where a form has one).
6. **What it says.** What to do, naming the limit ("Use at least 12 characters"), never "check the highlighted fields"
   under a field. No blame, no apology, no code.
7. **Helper text** only where the field raises a question. It stays visible beside an error.
8. **Success** is said where the eye is: a toast for a save that leaves the form, the existing line where one stays.
9. **Chosen segment** stays filled teal, not white on grey as in the mock-up: it is read outdoors.
10. **Mock-up content that needs new data** (issued this month) is not built. What the app already knows is.

## Tasks

1. Logo and icons. 2. Kit: tokens, buttons, fields, password input, dialogs, alerts, toast, tables, segmented control.
3. `forIssues` gives a message per problem; `useInlineErrors` for every form. 4. Shell, account menu.
5. Screens. 6. Signed-out pages, website, pay pages. 7. Error text review, both languages.
8. What's new, D-214, handover, close-out; PR; new screenshot baselines from CI; guide and manual pictures.
