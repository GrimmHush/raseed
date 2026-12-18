# Raseed: pointers for agents

This file only points. The rules live in the documents below; when they change, this file does not need to.

- **Start here:** `docs/AGENT-HANDOVER.md`. Read §4, "Rules that are easy to break", before any change.
- **The spec (binding):** `HANDOVER.md`.
- **Decisions, newest first:** `docs/DECISIONS.md`. New entries go at the top, with the next D-number.
- **What each milestone delivered and owes:** the newest `docs/M*-CLOSEOUT.md`.
- **The quality checklists and their evidence:** `docs/raseed-checklists/`.
- **Plans:** `docs/superpowers/plans/`.
- **Running and releasing:** `README.md`, `docs/OPERATIONS.md`, `docs/DEPLOY-RAILWAY.md`, `docs/INFRASTRUCTURE.md`,
  `docs/runbooks/`; every recurring review: `docs/operations-calendar.md`.
- **Tests run in CI, not locally** (owner rule). Run only focused unit tests that need no database, `pnpm lint` and
  `pnpm typecheck`; push and read the `gate` check for the rest (`docs/OPERATIONS.md` §8).
- **Never** `prisma migrate dev` (the `db:migrate` scripts are gone, D-183), never reset a database you did not
  create, never point a command at a non-local database URL (`docs/AGENT-HANDOVER.md` §4).
- **Off-limits:** `docs/source/` and `out/pilot-original/` (the customer's originals, git-ignored, D-163).
- **Commit SHAs in docs written before the history rewrite on 2026-12-17 are stale** (D-163). Cite symbols and file
  paths, not SHAs.
