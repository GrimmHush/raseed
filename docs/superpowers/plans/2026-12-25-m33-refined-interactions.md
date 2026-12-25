# M33: refined screens and motion

Owner's words (2026-12-25), after using M32 live: the login and signup screens and forms need rework, by best practice; the
tab icon should be RS; the side panel needs rework; the account menu is not organised; the site feels cheap, "when you
click on something it just skips there"; the dashboard is cluttered and maybe confusing.

## Rulings

1. **A change of screen is a move.** The browser's own view transitions, no library: the page leaves and arrives, the frame
   stands still, the menu's highlight slides. The new screen's code is fetched before the move, with a line at the top if
   that takes a moment. Under 300 ms. Less motion asked for: none.
2. **M32's rule stays for the live page** (motion moves or scales, never fades text). A view transition fades pictures.
3. **A new screen opens at its top.** It opened as far down as the last one was scrolled.
4. **Login and signup:** one narrow column, logo above, help below. No "(required)" where every field is; the optional one
   says so. "Forgot your password?" under the password (owner, 2026-12-25). A new password's rules are all shown, and too short
   is said once, by the rule itself. The country-code hint comes when
   a number is typed. The product is shown beside the form on a computer, not described.
5. **Side panel:** white, in groups by purpose (Stock, Records, Settings), Alerts next to the dashboard.
6. **Account menu:** who and where, then preferences and help, then log out, apart; one column of icons, one of words.
7. **Dashboard:** three figures, each explained in a few words; the number of projects joins their value. One card for the
   most and least requested, with a switch; the period sits on the card it changes; the two dates show only for a custom one.
8. **Icon:** "RS" in the browser tab. The app icon on a phone keeps the two words.
9. **Controls:** a lighter edge (3:1), a halo on focus, our own arrow on dropdowns, a thumb that slides between options.

## Tasks

1. Icon. 2. `routeMotion.ts`, `lazyRoute`, `index.css`. 3. Controls. 4. Shell, account menu. 5. Signed-out screens.
6. Dashboard. 7. Tests, help text, D-216, close-out; review; PR; screenshot baselines from CI.
8. After the owner has seen it: the help guide's and the manual's pictures.
