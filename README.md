# Raseed

Multi-tenant warehouse and projects inventory system for construction companies
and factories. Arabic/English, offline-capable PWA, subscription-billed.

Build brief and business rules: [`HANDOVER.md`](./HANDOVER.md).
Decisions log: [`docs/DECISIONS.md`](./docs/DECISIONS.md).

## Prerequisites

- **Node 24.17.0** (see `.nvmrc`) and **pnpm 9.12.0** (`npm i -g pnpm@9.12.0`)
- **Docker Desktop**. On Windows 11 Home this needs WSL2 first:
  ```
  wsl --install                                 # then reboot
  winget install -e --id Docker.DockerDesktop   # then launch it once
  ```

## First run

```bash
cp .env.example .env
pnpm install
pnpm db:up                                  # Postgres 16 on localhost:5433
pnpm --filter @raseed/api db:migrate
pnpm --filter @raseed/api db:seed           # inserts the three plans
pnpm dev                                    # API :3000, web :5173
```

Open http://localhost:5173, sign up, and the dashboard appears in Arabic.
Switch to English from the header.

## Commands

| Command | Does |
|---|---|
| `pnpm test` | Unit tests across all packages |
| `pnpm --filter @raseed/api test:e2e` | API e2e against `raseed_test` |
| `pnpm lint` | ESLint + the logical-CSS gate |
| `pnpm lint:rtl` | Fails on physical-direction CSS (HANDOVER §12) |
| `pnpm typecheck` | `tsc --noEmit` everywhere |
| `pnpm db:reset` | Destroys the volume and rebuilds dev from migrations + seed |

## Database roles

Two roles exist on purpose. `raseed` owns the schema and runs migrations.
`raseed_app` owns nothing, has `NOBYPASSRLS`, and is what the API connects as —
so Row Level Security actually applies to application traffic. Never point
`DATABASE_URL` at the owner role.
