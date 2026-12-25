# M33 close-out: refined screens and motion

**In plain words.** Opening a screen is now a short glide instead of a cut. The login and signup pages, the side panel, the
account menu and the dashboard are simpler and better ordered. The browser tab shows RS.

- **Plan:** `docs/superpowers/plans/2026-12-25-m33-refined-interactions.md`. **Decision:** D-216.
- **Branch:** `m33-refined-interactions`. No migration, no API change.

## Delivered

| Part | Where | Checked by |
|---|---|---|
| Moving between screens | `routeMotion.ts`, `lazyRoute.ts`, `index.css`, `RouteFocus.tsx` | `routeMotion.test.tsx`; watched in Chromium |
| Login, signup and the other signed-out forms | `AuthScreen.tsx`, `AuthPanel.tsx`, `routes/Login.tsx`, `routes/Signup.tsx` | their tests |
| Side panel, account menu | `AppNav.tsx`, `components/shell` | `AppNav.test.tsx`, `AccountMenu.test.tsx` |
| Dashboard | `routes/Dashboard.tsx`, `StatTile.tsx`, `DateRangeFields.tsx` (`compact`) | `Dashboard.test.tsx` |
| Controls | `control.ts`, `SelectField.tsx`, `SegmentedControl.tsx`, `useSlidingThumb.ts` | `contrast.test.ts` |
| Tab icon | `scripts/make-icons.mjs` | looked at from 16 to 48 px |

## What the review and CI found

An independent review found seven problems in the first version, all fixed: Back or another press during a slow load, the
sliding selector after a change of language, where the focus goes after Help & support, the forgot link's place, and a
support window that could not load.

CI's browser run then found one the review had not: the router's own view transition waits for the very address it went to,
and `/` redirects a storekeeper and an accountant at once, so the page stood still for about four seconds after signing in.
`routeMotion.ts` now drives the transition itself. Trying that in a browser showed a second one before it was pushed: signing
in asks for `/` twice, and the second request called off the accountant's redirect. Both have a test. Signing in was then
timed in Chromium, three times for each of three roles: under 0.2 seconds.

The next run found that axe could not judge the chosen option of a switch: it takes a layer with a negative depth for one on
top. The thumb and the options have positive depths now. That failure had also kept 98 later browser tests from running. Two
more of the kind came out behind it: the side panel's highlight was painted over its words, and the help window on the signed-out
pages came before the dark panel. Both are in their proper order now.

An old test of the API failed by chance: it looked for "900" in an answer that carries a random request id. It leaves the
id out now.

## Rulings, and what each costs if wrong

1. **The side panel is white,** no longer the dark green of M32. If wrong: a few classes.
2. **The projects figure left the dashboard's top row:** it reads "In 4 projects" under the stock value. If wrong: one tile.
3. **"How did you hear about us?" stays on signup,** last and optional. Best practice is to ask it later. If wrong: remove one field.
4. **Only the tab icon is RS;** the icon on a phone's home screen keeps Raseed over Stock. If wrong: one line in the script.
5. **The red alert bar stays above the dashboard,** though the figure below repeats it: it is on every screen by the
   specification. If wrong: hide it on that one screen.
6. **No rule about capitals, numbers or symbols in a password.** The rules shown are the server's own: 12 characters, and not in
   a known data leak (D-089). If wrong: one schema in `packages/shared`, and a line in `NewPasswordField`.

## Help guides and manual

The 40 pictures of the help guides and the 51 of the Arabic manual were retaken on 2026-12-25 and looked at. Two phone pictures
now start lower down, because in English the submit button covered the quantity that the text describes. The manual
(`out/manual/`, git-ignored) has new text for the menu groups, the account menu, the dashboard and the password rules.

Its demo company turns read-only in the script's last group (H), for one picture. Seed again before taking any other group after it.

## Questions for the client

None new.
