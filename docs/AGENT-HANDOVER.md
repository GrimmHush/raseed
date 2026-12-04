# Handover for the next agent

Written 2026-12-04, after M4b (PR #6) and M5 (PR #7) merged to master. Read this file first. The
specification is `HANDOVER.md`: it is binding, and everything below explains how we have worked
from it.

## 1. Where the build stands

- **Merged to master:** M0, M1, M2, M3 (as M3a and M3b), M4 (as M4a and M4b), and M5.
- **Next milestone: M6, subscriptions.** HANDOVER §16 lists its scope: trial, plans,
  upgrade/downgrade, extra seats, payment provider, webhooks, grace, read-only enforcement
  (including exports), cancellation export and platform admin. Its acceptance gate is "State
  machine fully tested with simulated clocks". The rules are in HANDOVER §5 and §6, and HANDOVER
  §18 Q4 (the payment provider) is open.
- **After M6:** M7 brings the pilot migration script, hardening, a performance pass,
  backup/restore and Railway deployment.
- **Unticked items in HANDOVER §17:** "no copyable file" (M7) and the trial, grace and read-only
  rules (M6). Check §17 before you claim one.
- **Suites at M5 close:**
  - shared 236, api unit 412, web 819, api e2e 852, guard 5, browser 11 (2,335 in all);
  - lint, typecheck and build clean.

  `docs/M5-CLOSEOUT.md` has the table and the commands.

## 2. Where to read

| What | Where |
|---|---|
| The spec (binding) | `HANDOVER.md`: §16 build order, §17 acceptance checklist, §18 open questions, §19 working agreements |
| Every design decision, newest first | `docs/DECISIONS.md`: D-001 to D-047, each with its consequences |
| Per-milestone record: delivered, rulings, client questions, known gaps, deferred | `docs/M0-RULINGS.md`, `docs/M1-CLOSEOUT.md` … `docs/M5-CLOSEOUT.md` |
| Implementation plans (with binding amendments) | `docs/superpowers/plans/` |
| Client source workbooks | `docs/source/` |

Before you plan M6, read the "What is deferred" section of `docs/M5-CLOSEOUT.md`. It names three
things M6 must handle:
- the READ_ONLY guard on `/sync/commands`;
- returning READ_ONLY per command, never as a whole-request 403 or 402;
- fixing parked Rulings F-8 and F-9 early.

## 3. Stack and layout

- **Monorepo:** pnpm 9.12, Node ≥ 24.17.
- **`apps/api`:** NestJS and Prisma 6.1 on Postgres 16, with FORCE row-level security for
  tenancy.
- **`apps/web`:** React, Vite and Tailwind, run as a PWA with Dexie (IndexedDB) for offline use.
- **`packages/shared`:** zod schemas, enums, error codes and import templates. One schema serves
  both the API and the web app.
- **Postgres:** Docker, container `raseed-postgres`, on port **5433**. Start it with `pnpm db:up`.
- **API tenancy:** a global interceptor wraps each authenticated request in one tenant transaction
  and runs `TenantSessionCheck` first. Long or batched work opts out with
  `@ManualTenantTransaction()` and opens its own `runInTenant` per unit of work. Examples are the
  import upload and `/sync/commands`.

## 4. Rules that are easy to break

- **Never run `pnpm dev`, or any API watcher.** Build and test only.
- **Migrations:**
  - Write them with `prisma migrate diff` plus hand-written SQL, and apply them with
    `pnpm --filter @raseed/api db:deploy:test` and `db:deploy`.
  - Never use `migrate dev`, and never reset a database you did not create.
  - After each migration, run the drift check: `migrate diff --from-migrations … --to-schema-datamodel …`
    with a scratch shadow DB. It must report "No difference detected". Drop the scratch DB
    afterwards.
- **A new tenant table needs:**
  - RLS enabled and forced, with the `tenant_isolation` policy;
  - grants to `raseed_app` (REVOKE first, then GRANT);
  - the `raseed_auth` DO-block;
  - an entry in `apps/api/src/tenancy/tenant-models.ts` `TENANT_MODELS`;
  - an entry in the TRUNCATE list in `apps/api/test/helpers/app.ts`.
- **Error codes are append-only.** Never rename one, because offline phones may hold older
  commands. Each new code needs en and ar text in `apps/web/src/locales/{en,ar}/errors.json`. A new
  audit action needs labels in `settings.json` `audit.actions` and in
  `apps/api/src/reports/report-labels.ts`.
- **Web copy and layout:**
  - Every string needs en and ar text, with Western digits.
  - Arabic plurals take six forms.
  - CSS uses logical properties only. `pnpm lint:rtl` enforces this, and `pnpm lint` includes it.
- **Business rules live in API services.** The UI may warn early, but the server decides.
- **Days are company-zone calendar days** (D-024).
- **Single active device per user:** an API login for a user ends that user's browser session.
  Browser tests must use different users for side traffic.
- **Windows Smart App Control must stay off,** because it blocks Prisma's engine binaries.

## 5. Running the suites

```bash
pnpm install
pnpm db:up
pnpm --filter @raseed/api exec playwright-core install chromium   # the API prints PDFs
pnpm lint && pnpm typecheck && pnpm build && pnpm test
pnpm --filter @raseed/api test:e2e        # run alone; heavy (about 850 tests)
pnpm test:e2e:guard
pnpm test:e2e:browser                     # builds and serves the production bundle
```

- **Check the full CI workflow, not a remembered gate list.** Before you push, read
  `.github/workflows/ci.yml` and run its steps. Twice a step that the usual gate list missed was
  red: `lint:rtl` once, and once a build-mode difference in `apps/web/scripts/check-sw.mjs`.
- **The full api e2e can exhaust local memory.** If it is stopped, push and let CI run it. CI is
  the authority.
- **Pushing workflow files needs the gh `workflow` scope.** The user runs
  `! gh auth refresh -h github.com -s workflow`.
- **CI's e2e jobs need `connection_limit=10`** on the app DB URLs, and each job has a 20-minute
  timeout.

## 6. How the user wants milestones run

- **"Just start".**
  1. Echo the scope briefly.
  2. Write the plan with superpowers:writing-plans.
  3. Get an advisor review of the plan.
  4. Run superpowers:subagent-driven-development: a fresh implementer and a reviewer for each
     task, fix rounds, then one final whole-branch review and a single fix wave.
- **Make design calls yourself** as rulings in the SDD ledger or as D-entries. Do not stop to ask.
- **End each milestone with:**
  - the full rulings list, each with its cost if wrong;
  - the client questions;
  - a `docs/Mx-CLOSEOUT.md` that quotes every ruling verbatim. The SDD workspace under
    `.superpowers/sdd/` is git-ignored scratch and gets deleted.
- **Keep going across usage-limit resets.** "continue" resumes from the ledger.
- **Landing a milestone:**
  - It lands as a PR from a milestone branch, merged with a merge commit ("Merge Mx: …").
  - **Merge only when the user says so.**
  - A milestone may start on a branch stacked on the previous one while that PR waits.
- **The user is the developer and owner (Saif).** HANDOVER §18 questions go to them. Client-facing
  questions are collected in each close-out under "Owed to you".

## 7. Open with the client (not blocking the code)

Collected from the close-outs. The details are in each file's "Owed to you" section.

- **HANDOVER §18:**
  - Q1: seats for company-wide roles.
  - Q2: the accountant's scope.
  - Q3: stores per project.
  - Q4: the payment provider. **M6 needs this one.**
  - Q5: expiry versus batch tracking.
  - Q6: the cost basis for returns from site.
  - Q7: the product name and domain.
  - Q8: VAT / KRA eTIMS.
- **M4a:** confirm D-035 to D-038.
- **M4b:** confirm D-039 to D-043, plus:
  - Doc No on issues, and tags/supervisor on receipts;
  - negative history as an acknowledged warning;
  - 249 possibly day/month-swapped Excel dates;
  - units for 194 items.
- **M5:** confirm D-044 to D-047, plus:
  - a back-date grace period for offline entries (M5-P1);
  - offline mode opening with no authentication versus an offline PIN (M5-P2).
- **A native Arabic review** of the new strings from M4a, M4b and M5. It is welcome but not
  blocking (D-029).

## 8. Known gaps worth fixing early in M6

- **Ruling F-8:** Retry of a `SYNC_STUCK` sync issue re-queues it under a new id. Make it keep the
  original id (`apps/web/src/offline/outbox.ts` `retryIssue`), so a POST that already landed cannot
  be doubled.
- **Ruling F-9:** `/movements/new?retry=<id>` opens a `SYNC_ID_CONFLICT` issue without the F-3
  confirmation. Refuse it, or gate it behind the confirmation.
- **The other known gaps in `docs/M5-CLOSEOUT.md` and `docs/M4B-CLOSEOUT.md`** (browser eviction,
  the offline return list, a duplicate approval request, the import streaming reader and others)
  are accepted. Each comes with its cost.

## 9. Agent memory

Claude Code's per-project memory (`~/.claude/projects/D--Projects-Inventory-System/memory/`)
holds the work style, the GitHub details and the milestone status in short form. This file is the
fuller version for an agent without that memory.
