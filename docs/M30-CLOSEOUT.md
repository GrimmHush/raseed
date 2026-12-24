# M30 close-out: a guide for each role, and the manual

**In plain words.** Each role has a short help page made mostly of pictures, in English and Arabic: the storekeeper's on a
phone, the others' on a computer. The Arabic PDF manual, last rebuilt on 10 December, matches the app again. While taking
the pictures I found and fixed a small Arabic fault on the Sync page.

- **Plan:** `docs/superpowers/plans/2026-12-24-m30-role-guides-and-manual.md`. **Decision:** D-213.
- **Branch:** `m30-role-guides-and-manual`. No migration, no API change.

## Delivered

| Part | Where | Checked by |
|---|---|---|
| Four role guides, en and ar | `apps/web/src/help/content/{en,ar}/guide-*.md`, linked from `roles.md` and `whats-new.md` | `articles.test.ts` |
| Pictures in help articles | `apps/web/src/components/Markdown.tsx` | `Markdown.test.tsx`; `e2e/a11y.spec.ts` |
| 28 pictures and the script that takes them | `apps/web/public/guide/roles/`, `e2e/capture-role-guides.ts` (`pnpm guide:screenshots capture-role-guides`) | looked at one by one, except the stores manager's finished page, checked by numbers |
| The Arabic manual, 53 pages | `out/manual/` (git-ignored) | labels: 619 quoted, 0 missing; every page looked at |
| The Sync page in Arabic: item name and quantity read in the right order | `apps/web/src/routes/SyncIssues.tsx` | `SyncIssues.test.tsx` |

## Rulings, and what each costs if wrong

1. **The agent writes the text; the partner reads it before the release that carries it.** If wrong: the partner rewrites
   some sentences; the pictures and pages stay.
2. **The guides are help articles**, listed after Roles, with no new link in the shell. If wrong: people do not find them;
   a link on each role's first screen costs about an hour and some of the 3 KB of initial JS that is left.
3. **The storekeeper's pictures are of a phone, the others' of a computer.** If wrong: retake with the script.
4. **Pictures are committed and taken by a script, and are not saved for offline use.** If wrong: a storekeeper without
   signal reads the text and the pictures' descriptions only; saving them adds their size to every install.
5. **Help text may show pictures only from `/guide/`.** If wrong: one line in `Markdown.tsx`.
6. **The manual stays outside the repository and Arabic only.** If wrong: an English one is a separate piece of work.
7. **The manual says card only, US dollars, and no M-Pesa.** It follows what the app does. If M-Pesa returns: chapter 8 and
   one question.
8. **The Sync page fault was fixed here** rather than left for later: two lines, seen by storekeepers. If wrong: revert one
   commit.

9. **The date boxes in the Arabic pictures keep their Arabic-Indic digits** (٢٤/١٢/٢٠٢٦). Chrome in Arabic draws that box
   itself, so it is what an Arabic reader sees; every other number stays Western. If wrong: replacing the browser's date
   box across the app is a piece of work of its own.

## Questions for the client

None new.

## Review

An independent review found nothing critical or high. Fixed: the management guide now says a person without an email needs a
phone number, and mentions seats; the Users picture shows a free seat; empty date boxes are filled; the issue picture's
description names only what it shows; one Arabic label matches the screen; help search ignores picture file names; the
Sync page sets the item's code and name apart, and falls back to the other language's name. Left: a computer picture is
small on a phone (pinch to enlarge).

## Owed

1. The partner reads the four guides and the manual (21:33 and 21:37 stay open until then).
2. The manual's cover and contents page: the partner names the viewer that showed broken letters (06:100). Not reproduced.
3. Merge and release, on the owner's word. A release also carries PR #78 (D-211) and PR #79 (D-212).
