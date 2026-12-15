## What and why

<!-- One or two sentences. Link the checklist line, D-entry or issue this answers. -->

## Checks

- [ ] **Bug fix: the test that fails without the fix is named here, with how you saw it fail.** Say which test, and
      how you saw it RED: run against the old code, or with the fixed line reverted. A test that never failed proves
      nothing (`docs/AGENT-HANDOVER.md` §4, D-142). Not a bug fix: delete this line.
- [ ] Root `pnpm lint` and `pnpm typecheck` pass. The full suites run in CI.
- [ ] **New migration:** its first line is `-- Rollback: <how to undo it or fix it forward>` (`pnpm lint:migrations`,
      D-141). It runs under the previous release's API (expand now, contract in a later release). Not applied with
      `migrate dev`. No migration: delete this line.
- [ ] **New error code or audit action:** appended (never renamed). It has en and ar text and an `ERROR_HTTP_STATUS`
      entry, and `pnpm docs:errors` has been run. Labels are in `settings.json` `audit.actions` and `report-labels.ts`.
      Otherwise delete this line.
- [ ] **New tenant table, realm, role, outbound call, job or secret:** the `docs/AGENT-HANDOVER.md` §4 list is
      followed, and `docs/THREAT-MODEL.md` is updated. Otherwise delete this line.
- [ ] **A decision made:** a new D-entry at the top of `docs/DECISIONS.md`. Old entries are amended by a new one,
      never rewritten.

## Owner actions on release

<!-- Railway variables, heartbeats, CLI runs, checks after deploy. "None" if none. -->
