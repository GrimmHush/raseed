# M29: keyboard and payload

**In plain words.** Two promises we had only partly checked. Every screen can be used without a mouse, and the server sends
a screen only what it shows.

**Source:** the M29 item of `docs/raseed-checklists/00-AUDIT-2026-12-22.md`. **Decision:** D-210.
**Branch:** `m29-keyboard-and-payload`, on top of the Paddle go-live runbook (D-209). No migration.

| Checklist line | What is built |
|---|---|
| 02:22 every action by keyboard | `e2e/keyboard-routes.spec.ts` walks every screen in both languages; what it finds is fixed |
| 03:67 only needed fields | every GET route's fields compared with what its screens read; the many-row answers trimmed, the rest recorded as kept |

## Rulings

1. **Reachable, visible, operable.** For each screen: Tab reaches every control, each stop shows its focus, nothing traps the
   focus, and nothing but a real control answers a click. Native controls then work by the browser's rules; what we draw
   ourselves (expanders, dialogs, the phone menu) is opened and closed by key.
2. **Every role walks every screen it may open**, in each language, and the frame around it once. Changed during review: one
   walk per screen missed the controls only another role sees, and the walk is fast enough.
3. **Findings are collected**, so one run names them all.
4. **Bytes are trimmed where rows repeat.** A spare field in a one-row answer stays: removing it risks an installed client
   for nothing. A field an installed client still reads is never removed (`docs/API-CHANGELOG.md`).

## Tasks

- [x] Move the focus checks and the screen list into `e2e/helpers/` (`keyboard-focus.ts`, `screen-routes.ts`).
- [x] The walk, and a fix for each finding.
- [x] The field review, and the trims.
- [x] Close-out: D-210, the two checklist lines, `docs/API-CHANGELOG.md` if an answer changed.
