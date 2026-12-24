# M30: a guide for each role, and the manual brought up to date

**In plain words.** Each of the four roles gets one short help page made mostly of pictures, in English and Arabic. The
Arabic PDF manual, last rebuilt on 10 December, is brought in step with the app.

**Source:** the M30 item of `docs/raseed-checklists/00-AUDIT-2026-12-22.md` (21:33 and 21:37). **Decision:** D-213.
**Branch:** `m30-role-guides-and-manual`. No migration, no API change.

| Checklist line | What is built |
|---|---|
| 21:33 role guides | four help articles per language with pictures, and the script that takes the pictures |
| 21:37 user manual (PDF) | the text, pictures and label check refreshed for M9 to M29 (`out/manual/`, git-ignored) |

## Rulings

1. **The agent writes the text; the partner reads it before the release that carries it.** The checklist waited for the
   partner's text; a draft to correct is quicker for them than a blank page.
2. **The guides are help articles** (`guide-storekeeper`, `guide-accountant`, `guide-stores-manager`, `guide-management`),
   listed after Roles. No new screen and no new link in the shell: the initial JS has about 3 KB left.
3. **The storekeeper's pictures are of a phone, the others' of a computer**, as each works.
4. **Pictures are committed files taken by a script** (`e2e/capture-role-guides.ts`, `pnpm guide:screenshots`) from a made-up
   company, so a changed screen is retaken, not redrawn. They sit under `public/guide/`, which the service worker never
   precaches: offline, the text and each picture's description still show.
5. **Markdown gains one form**, a picture on a line of its own with its size, only from `/guide/`. The Terms use the same
   renderer; anything else that looks like a picture stays text.
6. **The manual stays out of the repository**, as before, and stays Arabic only.

## Tasks

- [x] `Markdown` pictures, with tests; a test that every picture named exists at the size given.
- [x] The capture script and its pictures, both languages, looked at one by one.
- [x] The eight articles; links from Roles; What's new.
- [x] The manual: re-shoot, correct the text, labels 0 missing, render, look at every page.
- [x] Close-out: D-213, the two checklist lines, `docs/M30-CLOSEOUT.md`, the handover.
