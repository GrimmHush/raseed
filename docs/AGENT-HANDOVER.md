# Handover for the next agent

Written 2026-12-04, after M4b (PR #6) and M5 (PR #7) merged to master; updated at the end of M6
(PR #8, merged), at the end of M7 (PR #9, merged as c409355), and on 2026-12-10 after M8 and the
first Railway deploy. Read this file first. The
specification is `HANDOVER.md`: it is binding, and everything below explains how we have worked
from it.

## 1. Where the build stands (updated 2026-12-11)

- **Merged to master:** M0 to M7, the landing page and redesign (PR #11), and **M8, the partner
  feedback** (PR #12, merge `5985637`). M8 covered:
  - plans and prices: Enterprise up to 5 projects, extra projects on every plan, USD display prices;
  - a currency per company;
  - passwords: change, forced change of temporary passwords, MANAGEMENT reset, and forgot or reset by
    email through Resend.

  `docs/M8-CLOSEOUT.md` is its record (D-067 to D-076), including "Owed to you" and "Known gaps". Since
  then: the Railway runbook from the first live deploy (PR #13, D-077) and the release flow (PR #14).
- **LIVE on Railway since 2026-12-10, at https://raseedstock.com** (www too).
  - **Project `raseed`, region Amsterdam:** Postgres 16, `api` and `web`, built from GitHub.
  - **Railway deploys from the `release` branch, not master.** Merging to master deploys nothing. A
    release is `git push origin origin/master:release`, fast-forward only. `docs/OPERATIONS.md` §8 has
    the steps: list the migrations, take a dump first if one ships, push, check `/api/health`. Each
    service has watch patterns, so a docs-only release builds nothing.

    That was confirmed with `daca6c6`. A release that changes code has **not yet been seen to
    trigger a deploy**: confirm it at the first code release.
  - **`TRUST_PROXY=3` on Railway** (D-077, measured).
  - **Local client-review staging is retired.** It was stopped with `staging-down.sh`; its volume and
    `out/staging/` are kept, and its data was copied to Railway: the pilot company and 1,983
    movements, with the old logins.
  - **The platform admin** is the owner's email. Its password is in git-ignored
    `out/railway/platform-admin.txt`; the owner should move it to a password manager.
  - **Spending limits:** alert at $15 a month, hard stop at $30.
- **Email:** Resend is live, with domain `mail.raseedstock.com` (eu-west-1), sending as
  `Raseed <no-reply@mail.raseedstock.com>`. DNS is on Hostinger. The root domain keeps `spf -all` and
  DMARC reject.
- **Payments:** Paystack in **TEST** mode. The webhook is
  `https://raseedstock.com/api/billing/webhooks/paystack`. A card payment was tested end to end: the
  pilot company bought +1 extra project, and the invoice is PAID. Going live needs Paystack's
  business verification, then an `sk_live_` key. M-Pesa through Paystack is untested.
- **Tools on the owner's machine:**
  - Railway CLI, logged in, plus an SSH key registered for `railway ssh`;
  - Resend CLI, logged in;
  - the Hostinger MCP plugin, which edits DNS: its destructive operations need the owner's
    permission each time.

  Dashboard variable edits in Railway stay STAGED until Deploy is pressed (`docs/DEPLOY-RAILWAY.md` §11).
- **CI** runs on pull requests only and skips docs-only PRs. It takes about 15 minutes per run against
  GitHub's free private-repo minutes, and the owner watches those minutes and Railway usage. **Batch
  work into milestone-sized PRs**, not one per checklist item.
- **M9, the ship blockers (audit gaps 2–6), is built on branch `m9-ship-blockers`, not yet merged** (2026-12-11).
  It adds JSON logs, `/health/live` and `/health/ready`, opt-in Sentry for the API and web (EU only),
  an enforced web CSP, an ops image (nightly encrypted offsite backup, synthetic login check, tenant
  extraction) and `docs/runbooks/`. `docs/M9-CLOSEOUT.md` is its record (D-078 to D-084). Its "Owed to
  you" lists the accounts the owner must create (Sentry, Better Stack, an offsite bucket, an `age` key)
  before the cron services are added on Railway.
- **Next, after M9 merges:** carry on through `docs/raseed-checklists/` in audit order: the Priority 2
  gaps (7–18) before public signups, then the files from 01 onward, batched into milestone PRs.
- **Waiting on the owner:**
  - an answer from Paystack, and the Egypt and Turkey payments question: Paystack can't cover those
    countries; a merchant of record such as Paddle or Polar is the likely route, and it depends on
    where the company is registered;
  - a trademark check on the name "Raseed": billing products with the same name exist in India and
    Pakistan;
  - ruling T9-e (can MANAGEMENT reset another MANAGEMENT?);
  - the partner's sales-summary draft;
  - which PDF viewer showed the broken manual glyphs.

## 2. Where to read

| What | Where |
|---|---|
| The spec (binding) | `HANDOVER.md`: §16 build order, §17 acceptance checklist, §18 open questions, §19 working agreements |
| Every design decision, newest first | `docs/DECISIONS.md`: D-001 to D-077, each with its consequences |
| Per-milestone record: delivered, rulings, client questions, known gaps, deferred | `docs/M0-RULINGS.md`, `docs/M1-CLOSEOUT.md` … `docs/M8-CLOSEOUT.md` |
| Operating a deployment: roles, backups, restore, logs, perf, local staging | `docs/OPERATIONS.md` (`docs/OPERATIONS-M6.md` is M6's older note) |
| Deploying to Railway | `docs/DEPLOY-RAILWAY.md` |
| Implementation plans (with binding amendments) | `docs/superpowers/plans/` |
| Client source workbooks | `docs/source/` |

Before you plan the next milestone, read `docs/M8-CLOSEOUT.md` (and `docs/M7-CLOSEOUT.md`): its "Owed to you", "Known gaps"
and "What is deferred" sections.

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
- **The client's staging stack is live (D-062).** Never run `docker compose ... down -v` against
  project `raseed-staging`, never delete `out/staging/`, and never `staging-down.sh --destroy`
  without the owner. `scripts/staging-smoke.sh` runs as its own project (`raseed-staging-smoke`),
  but it needs port 8080. Stop staging first (`bash scripts/staging-down.sh`), then restart it
  (`bash scripts/staging-up.sh`), which gives a new URL for the client. Never write a
  `trycloudflare.com` URL into a committed file: it changes per run.
- **Scripts write only under `out/`** (git-ignored), never into `docs/source/`. The pilot scripts
  are `pnpm --filter @raseed/api pilot:migrate` and `pilot:load`.

## 5. Running the suites

```bash
pnpm install
pnpm db:up
pnpm --filter @raseed/api exec playwright-core install chromium   # the API prints PDFs
pnpm lint && pnpm typecheck && pnpm build && pnpm test
NODE_OPTIONS=--max-old-space-size=4096 pnpm --filter @raseed/api test:e2e   # run alone; heavy
pnpm test:e2e:guard
pnpm test:e2e:browser                     # builds and serves the production bundle
pnpm --filter @raseed/api test:perf       # opt-in, not in CI: the §13 performance targets
```

The production stack, outside CI:

```bash
bash scripts/staging-smoke.sh             # throwaway stack on :8080; stop staging first
bash scripts/backup-restore-drill.sh      # dump, restore twice, compare counts, RLS and ACLs
bash scripts/staging-up.sh                # client staging behind a quick tunnel (docs/OPERATIONS.md §9)
bash scripts/staging-down.sh              # stop it, data kept
```

- **Check the full CI workflow, not a remembered gate list.** Before you push, read
  `.github/workflows/ci.yml` and run its steps. Twice a step that the usual gate list missed was
  red: `lint:rtl` once, and once a build-mode difference in `apps/web/scripts/check-sw.mjs`.
- **The full api e2e can exhaust local memory.** If it is stopped, push and let CI run it. CI is
  the authority.
- **Pushing workflow files needs the gh `workflow` scope.** The user runs
  `! gh auth refresh -h github.com -s workflow`.
- **CI's e2e jobs need `connection_limit=10`** on the app DB URLs, and each job has a 20-minute
  timeout. Since M7, CI also builds both Docker images (job `images`, nothing pushed).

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
  - Q4: the payment provider. M6 chose Paystack (Ruling M6-f); confirm, and supply the merchant account.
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
- **M6:** confirm D-048 to D-055, plus immediate cancellation (M6-e), no trial grace (M6-h),
  annual seats at 12× (M6-a) and Paystack's newer webhook signature scheme. See
  `docs/M6-CLOSEOUT.md` "Owed to you". The web archive button (F-c) shipped in M7.
- **M7:** confirm D-056 to D-063, plus:
  - the confirmed mapping files: `element-mapping.xlsx`, `transfer-mapping.xlsx` and
    `date-corrections.xlsx`;
  - the 119 excluded rows;
  - the transfer codes before any transfer import;
  - a stable staging URL (a named tunnel on a domain);
  - Railway's first-deploy checks.

  See `docs/M7-CLOSEOUT.md` "Owed to you".
- **A native Arabic review** of the new strings from M4a, M4b, M5 and M6. It is welcome but not
  blocking (D-029).

## 8. Known gaps worth fixing early

- **No CSP on the web origin.** HSTS, `nosniff`, frame and referrer headers are sent; a CSP needs a
  design for the service-worker registration.
- **The plan seed resets plan prices on every deploy** (`db:release`, D-059).
- **The backup drill does not compare the `public` schema's owner and ACL** (D-061).
- **Passwords on the command line in the runbooks** (`docs/DEPLOY-RAILWAY.md` §5.4 and §6).
- **The other known gaps in `docs/M7-CLOSEOUT.md` and the earlier close-outs** are accepted, each
  with its cost.

## 9. Agent memory

Claude Code's per-project memory (`~/.claude/projects/D--Projects-Inventory-System/memory/`)
holds the work style, the GitHub details and the milestone status in short form. This file is the
fuller version for an agent without that memory.
