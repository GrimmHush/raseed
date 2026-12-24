# Raseed Stock

Multi-tenant warehouse and projects inventory system for construction companies
and factories. Arabic/English, offline-capable PWA, subscription-billed.

- Build brief and business rules: [`HANDOVER.md`](./HANDOVER.md) (binding).
- Decisions log, newest first: [`docs/DECISIONS.md`](./docs/DECISIONS.md).
- For agents: [`CLAUDE.md`](./CLAUDE.md), then [`docs/AGENT-HANDOVER.md`](./docs/AGENT-HANDOVER.md) §4.
- Services, accounts and variables: [`docs/INFRASTRUCTURE.md`](./docs/INFRASTRUCTURE.md).

## Prerequisites

- **Node 24.17.0** (see `.nvmrc`) and **pnpm 9.12.0** (`npm i -g pnpm@9.12.0`).
- **Docker Desktop**, for the local Postgres. On Windows 11 Home this needs WSL2 first:
  ```
  wsl --install                                 # then reboot
  winget install -e --id Docker.DockerDesktop   # then launch it once
  ```

## First run

<!-- setup:start -->
```bash
cp .env.example .env
cp .env.test.example .env.test              # only needed for the API e2e suite
pnpm install
pnpm db:up                                  # Postgres 16 on localhost:5433; creates raseed_dev, raseed_test and the roles
pnpm --filter @raseed/shared build          # the seed imports @raseed/shared at runtime
pnpm --filter @raseed/api db:generate       # the Prisma client
pnpm --filter @raseed/api db:deploy         # applies the committed migrations to raseed_dev
pnpm --filter @raseed/api db:seed           # inserts the plans
```
<!-- setup:end -->

Then start both apps:

```bash
pnpm dev                                    # API :3000, web :5173
```

Open http://localhost:5173, sign up, and the dashboard appears in Arabic.
Switch to English from the header. `pnpm seed:demo` fills a local database with a demo company; it refuses
any database that is not local.

**Never run `prisma migrate dev`.** Since M16 the schema no longer lists eight `plans` price
columns that the migrations still create (D-144, dropped in a later release), so `migrate dev` sees drift and
offers to "fix" it with a new migration or a reset. The `db:migrate` scripts that ran it are gone (D-183). Apply
migrations with `db:deploy` (and `db:deploy:test`), as CI does. New migrations are written with `prisma migrate diff`
plus hand SQL (`docs/AGENT-HANDOVER.md` §4).
`pnpm db:reset` starts over on the local Docker database only: it first checks that `DATABASE_URL` and
`MIGRATION_DATABASE_URL` are localhost URLs naming `raseed_dev` (and `raseed_test` for the test database), then runs
`docker compose down -v` (it destroys the local volume, both databases included), `db:deploy`, `db:deploy:test` and
`db:seed`. It never runs `migrate dev`.

## Commands

| Command | Does |
|---|---|
| `pnpm test` | Unit tests across all packages, plus the script tests |
| `pnpm --filter @raseed/api db:deploy:test` | Applies the migrations to `raseed_test` (reads `.env.test`, then `.env`) |
| `pnpm --filter @raseed/api test:e2e` | API e2e against `raseed_test`. It truncates tables freely: never point `TEST_DATABASE_URL` at a database you care about |
| `pnpm test:e2e:browser` | Playwright, against a built API and the web app |
| `pnpm lint` | ESLint 9 (flat config, one `eslint.config.mjs` per package, D-164), then the logical-CSS, design-token, migration-header and root gates |
| `pnpm typecheck` | `tsc --noEmit` everywhere |
| `pnpm build` | Builds every package |

In this project the suites run in GitHub Actions on each pull request, not on the workstation: the `gate` check is
the one to read (`docs/OPERATIONS.md` §8, D-165).

## Environments

| Environment | Where | Deploys from |
|---|---|---|
| Local | Docker Compose Postgres (`docker-compose.yml`, port 5433) and `pnpm dev` | your working tree |
| CI | GitHub Actions: Postgres 16 service containers, a fresh database per job, and an upgrade from the `release` schema when migrations change | each pull request |
| Production | Railway, https://raseedstock.com (`docs/DEPLOY-RAILWAY.md`) | the `release` branch, moved forward by the owner |

There is no staging environment (retired 2026-12-10; owner answer O6 in M18). Merging to `master` deploys nothing. A
release is a fast-forward push of `master` to `release` (`docs/OPERATIONS.md` §8), checked with
`docs/runbooks/release-qa.md`. `scripts/staging-smoke.sh` runs the production images locally before an image change.

## Architecture

- **`apps/api`:** NestJS and Prisma 6.1 on Postgres 16. One module per domain. Business rules live in services;
  controllers never import `PrismaService` (D-169).
- **`apps/web`:** React 18, Vite 6 and Tailwind, run as a PWA. All server calls go through `src/api/`. The offline
  layer (`src/offline/`) keeps an outbox in IndexedDB (Dexie) and replays it through `POST /sync/commands`.
- **`packages/shared`:** zod schemas, enums, error codes and pure rules (subscription state, money), used by both
  apps.
- **Tenancy:** every tenant table has FORCE row-level security. Each authenticated request runs in one tenant
  transaction that sets the company id (`TenantTransactionInterceptor`), so a query cannot see another company's
  rows even if its `where` forgets to filter.
- **Valuation** is a pure replay of each item's ledger, run inside the posting transaction (D-012, D-016).
- **Jobs** (billing sweep, reconciles, metrics rollup) are `POST /jobs/<job>` calls from the `backup` cron service;
  there is no queue or worker (D-122).

## Database roles

Four login roles serve the app, each with its own URL in `.env`; none of them can bypass RLS:

| Role | Used by | Variable |
|---|---|---|
| `raseed_owner` | Migrations and the seed only. Owns the schema; neither superuser nor `BYPASSRLS` | `MIGRATION_DATABASE_URL` |
| `raseed_app` | Every tenant request, under RLS | `DATABASE_URL` |
| `raseed_auth` | Sign-in lookup, signup and the rate-limit store (the `auth_bootstrap` policies) | `AUTH_DATABASE_URL` |
| `raseed_platform` | Payment webhooks and the platform console (the `platform_directory` policies) | `PLATFORM_DATABASE_URL` |

Locally, `raseed` is the bootstrap superuser that `docker/init-db.sql` runs as. It is for provisioning and test
fixtures only (`ADMIN_DATABASE_URL`): never application traffic, never migrations. Production also has
`raseed_backup` (read-only, for the offsite backup). Never point `DATABASE_URL` at the owner role or a superuser.
