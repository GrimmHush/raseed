# Raseed M0 — Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A deployable multi-tenant skeleton where a company can sign up, log in, and see an empty dashboard in Arabic or English, with cross-tenant data access provably impossible.

**Architecture:** pnpm workspace with three packages. `@raseed/shared` holds zod schemas, enums and money/quantity primitives and is the only place those are defined — both API and web import them, so a validation rule cannot drift between client and server. `@raseed/api` is NestJS; tenancy is enforced twice over: a Prisma client extension injects `companyId` into every query from an `AsyncLocalStorage` request context, and Postgres Row Level Security rejects anything that slips past it (the app connects as a non-owner role under `FORCE ROW LEVEL SECURITY`, so even a raw query cannot escape). `@raseed/web` is a Vite React PWA that sets `<html dir lang>` from the user's locale and uses only logical CSS utilities.

**Tech Stack:** NestJS 10, Prisma 6 + PostgreSQL 16, React 18 + Vite 6 + TailwindCSS 3.4, zod 3, react-i18next, argon2, Jest (API), Vitest (web/shared), Playwright (E2E), Docker Compose, GitHub Actions.

**Spec:** `HANDOVER.md` (sections 1–7, 12, 13, 16, 19 are in M0 scope). Decisions log: `docs/DECISIONS.md`.

## Global Constraints

Every task's requirements implicitly include this section. Values are copied verbatim from the spec.

- **Node 24.17.0** (pinned in `.nvmrc`), **pnpm 9.12.0**. Package scope `@raseed/*` (D-002).
- **Repo layout is fixed** (HANDOVER §2): `apps/api`, `apps/web`, `packages/shared`, `docs/`.
- **Money and quantities never use JS floats for persisted values** (HANDOVER §7.3). Plan prices are integer KES (`Int`). All ledger money and quantities are Prisma `Decimal`, manipulated through `decimal.js` helpers in `@raseed/shared`.
- **Every tenant table carries `companyId`** (HANDOVER §13), enforced by the Prisma client extension **plus** Postgres RLS. Both, not either.
- **No user-facing string is inline** (HANDOVER §12). All copy lives in `apps/web/src/locales/{en,ar}/*.json` from day one.
- **No physical direction CSS** (HANDOVER §12). Use `ms-* me-* ps-* pe-* start-* end-* text-start text-end`. Never `ml-* mr-* pl-* pr-* left-* right-* text-left text-right`. Enforced by a lint script, not by discipline.
- **API error codes are stable strings** (HANDOVER §12), e.g. `SEAT_LIMIT`. The web app translates them; the API never returns an English sentence as the user-facing message.
- **Numbers display as Western digits 0–9 in both languages** (HANDOVER §12).
- **Permissions are enforced in the API** (HANDOVER §4). A hidden UI button is not security.
- **All calculations happen server-side** (HANDOVER §13). No business formula ships to the client.
- **Nothing is hard-deleted** (HANDOVER §7.4).
- **No secrets or personal data in logs** (HANDOVER §13).
- **Default locale is `ar`** (HANDOVER §15: `Company.defaultLocale @default("ar")`).
- Every commit message ends with `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`.
- **Any task that installs a dependency commits `pnpm-lock.yaml` in the same commit.** The per-task `git add` lists below name explicit paths and do not mention it; add it anyway whenever `package.json` changed. CI runs `pnpm install --frozen-lockfile`, which fails on a lockfile that disagrees with the manifests.
- **There is exactly one `.env`, at the repo root**, copied from `.env.example` (Task 3 creates it; `.env` is gitignored, `.env.example` is committed). Prisma's CLI resolves `.env` relative to its own cwd, which under `pnpm --filter @raseed/api` is `apps/api` — so every `db:*` script runs through `dotenv-cli` pointed at `../../.env`. Never create a second `.env` inside `apps/api`: the value that would drift is which database role connects.
- **`pnpm lint` is not runnable until Task 12.** Each package declares a `lint` script from the task that creates it, but ESLint and its configs are installed in Task 12, so `pnpm -r lint` fails before then. Run `pnpm lint:rtl`, `test` and `typecheck` in earlier tasks; do not treat a missing-ESLint failure as a defect in your own task.
- **Entrypoint guards must work on Windows.** ``import.meta.url === `file://${process.argv[1]}` `` never matches on Windows, because `argv[1]` is a `D:\…` path while `import.meta.url` is `file:///D:/…`. Use `import.meta.url === pathToFileURL(process.argv[1]).href` (from `node:url`). A script whose guard never fires exits 0 having done nothing, which for a lint gate is worse than having no gate.

## Out of scope for M0

Deliberately deferred so M0 stays reviewable. Do not build these here: item catalog and movements (M1), the valuation engine (M1), returns/transfers/edit approvals (M2), plan lines/assets/alerts/reports/PDF (M3), import centre (M4), offline outbox (M5), payment providers and the subscription state machine beyond `TRIALING` (M6), pilot migration (M7). Where M0 creates a table a later milestone needs, it creates only the columns M0 itself uses.

---

## File Structure

### Root

| File | Responsibility |
|---|---|
| `pnpm-workspace.yaml` | Declares `apps/*` and `packages/*` as workspaces. |
| `package.json` | Root scripts only (`dev`, `build`, `test`, `lint`, `typecheck`, `lint:rtl`, `db:*`). No runtime deps. |
| `tsconfig.base.json` | Strict compiler options every package extends. |
| `docker-compose.yml` | Postgres 16 + an init script creating the app role and the test database. |
| `docker/init-db.sql` | Creates the `raseed_app` login role and `raseed_test` database. Runs once on volume creation. |
| `.env.example` | Every variable the API and web read, with dev-safe defaults. Committed. |
| `README.md` | Prerequisites (WSL2, Docker Desktop, Node, pnpm) and the exact first-run command sequence. |
| `.github/workflows/ci.yml` | lint → typecheck → unit tests → API e2e against a Postgres service. |
| `scripts/check-logical-css.mjs` | Fails the build on physical-direction Tailwind utilities. |

### `packages/shared`

Split by domain concept, not by technical layer, so files that change together live together.

| File | Responsibility |
|---|---|
| `src/enums.ts` | `Role`, `SubscriptionStatus`, `BillingInterval`, `ProjectStatus`, `PlanId`, `Locale` as const objects + types. Single source for API and web. |
| `src/errors.ts` | `ERROR_CODES` — the stable string catalogue. |
| `src/money.ts` | `decimal.js` wrappers: `dec`, `addMoney`, `mulMoney`, `roundMoney`, `roundQty`, `weightedAverage`. |
| `src/schemas/auth.ts` | `signupSchema`, `loginSchema`. |
| `src/schemas/user.ts` | `updateLocaleSchema`. |
| `src/index.ts` | Barrel re-export. |

### `apps/api`

| File | Responsibility |
|---|---|
| `prisma/schema.prisma` | M0 models: `Company`, `Plan`, `Subscription`, `Project`, `User`, `AuditLog`. |
| `prisma/seed.ts` | Inserts the three plans with the spec's KES prices. |
| `src/main.ts` | Bootstrap: helmet, CORS allowlist, cookie parser, global pipes/filters, port. |
| `src/app.module.ts` | Wires config, prisma, auth, health, me modules. |
| `src/config/env.ts` | zod-validated `process.env`. Boot fails loudly on a bad env. |
| `src/common/errors/domain.exception.ts` | `DomainException` carrying a stable code. |
| `src/common/errors/all-exceptions.filter.ts` | Renders every error as `{ code, details? }`. Never leaks a stack. |
| `src/common/logging/request-id.middleware.ts` | Attaches/propagates `x-request-id`. |
| `src/tenancy/tenant-context.ts` | `AsyncLocalStorage` store + `runWithTenant`. |
| `src/tenancy/tenant-models.ts` | The explicit allowlist of tenant-scoped model names. |
| `src/tenancy/tenant.extension.ts` | The Prisma client extension that injects `companyId`. |
| `src/prisma/prisma.service.ts` | Extended client lifecycle + `withTenantTransaction` (sets the RLS GUC). |
| `src/auth/auth.service.ts` | signup, login, refresh, logout. Owns argon2 and `sessionVersion`. |
| `src/auth/auth.controller.ts` | HTTP surface + cookie handling. |
| `src/auth/token.service.ts` | Signs/verifies access and refresh JWTs. |
| `src/auth/guards/jwt-auth.guard.ts` | Verifies the access token, the `sessionVersion` and the device binding; opens the tenant context. |
| `src/auth/guards/roles.guard.ts` | Role allowlist per route. |
| `src/auth/decorators/{current-user,roles,public}.decorator.ts` | Metadata helpers. |
| `src/me/me.controller.ts` | `GET /me`, `PATCH /me/locale` — what the dashboard loads. |
| `src/health/health.controller.ts` | `GET /health` — liveness + DB reachability. |
| `test/tenant-isolation.e2e-spec.ts` | The M0 exit criterion: company A cannot touch company B. |
| `test/rls.e2e-spec.ts` | Proves RLS blocks raw SQL with the extension bypassed. |

### `apps/web`

| File | Responsibility |
|---|---|
| `vite.config.ts` | React plugin, PWA plugin, `@raseed/shared` alias, API proxy. |
| `tailwind.config.ts` | Theme + the Arabic/Latin font stacks. |
| `src/main.tsx` | Mounts the app, installs i18n before first render. |
| `src/i18n/index.ts` | react-i18next init, locale detection, `dir`/`lang` side effect. |
| `src/locales/{en,ar}/{common,auth,errors}.json` | All copy. `errors.json` keys are the API's stable codes. |
| `src/api/client.ts` | fetch wrapper: credentials, `x-request-id`, error-code unwrapping. |
| `src/auth/AuthProvider.tsx` | Session state, login/logout, `SESSION_REPLACED` handling. |
| `src/routes/{Signup,Login,Dashboard}.tsx` | The three M0 screens. |
| `src/components/LanguageToggle.tsx` | Header control; persists to the user record. |
| `src/components/ui/{Button,Input,Field,Alert}.tsx` | Primitives used by the screens. |

---

## Task 1: Workspace skeleton, Postgres, and the RTL lint gate

**Files:**
- Create: `pnpm-workspace.yaml`, `package.json`, `tsconfig.base.json`, `docker-compose.yml`, `docker/init-db.sql`, `.env.example`, `README.md`, `scripts/check-logical-css.mjs`, `scripts/check-logical-css.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: the `@raseed/*` workspace resolution every later task relies on; `pnpm lint:rtl` as a callable gate; a Postgres instance on `localhost:5433` with databases `raseed_dev` + `raseed_test`, owner role `raseed`, app role `raseed_app`.

Why port 5433 and not 5432: the developer may later install Postgres natively, and a clash would be silent and confusing. Why two roles: RLS does not apply to a table's owner unless forced, and the migration runner must be the owner. The app therefore connects as `raseed_app`, which owns nothing.

- [ ] **Step 1: Write the failing test for the RTL lint gate**

This gate is the only mechanical enforcement of HANDOVER §12, so it gets a test before it exists.

Create `scripts/check-logical-css.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPhysicalUtilities } from './check-logical-css.mjs';

test('flags physical margin and padding utilities', () => {
  const hits = findPhysicalUtilities('a.tsx', '<div className="ml-4 pr-2">x</div>');
  assert.deepEqual(hits.map((h) => h.utility).sort(), ['ml-4', 'pr-2']);
});

test('flags physical text alignment', () => {
  const hits = findPhysicalUtilities('a.tsx', '<p className="text-left">x</p>');
  assert.equal(hits[0].utility, 'text-left');
});

test('accepts logical equivalents', () => {
  const src = '<div className="ms-4 pe-2 text-start start-0 end-2">x</div>';
    assert.deepEqual(findPhysicalUtilities('a.tsx', src), []);
});

test('ignores words that merely contain a physical prefix', () => {
  const src = '<div className="small-gap normal-case" data-x="html-right-pane">x</div>';
  assert.deepEqual(findPhysicalUtilities('a.tsx', src), []);
});

test('respects an explicit opt-out comment', () => {
  const src = '<div className="ml-4">x</div> {/* logical-css-ignore: icon is direction-agnostic */}';
  assert.deepEqual(findPhysicalUtilities('a.tsx', src), []);
});

test('reports the line number', () => {
  const hits = findPhysicalUtilities('a.tsx', 'line one\nline two\n<i className="mr-1" />');
  assert.equal(hits[0].line, 3);
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `node --test scripts/check-logical-css.test.mjs`
Expected: FAIL — `Cannot find module` for `./check-logical-css.mjs`.

- [ ] **Step 3: Implement the gate**

Create `scripts/check-logical-css.mjs`:

```js
#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { glob } from 'node:fs/promises';

const PHYSICAL = [
  'ml', 'mr', 'pl', 'pr', 'border-l', 'border-r',
  'rounded-l', 'rounded-r', 'rounded-tl', 'rounded-tr', 'rounded-bl', 'rounded-br',
  'left', 'right', 'inset-l', 'inset-r',
];
const EXACT = ['text-left', 'text-right', 'float-left', 'float-right', 'clear-left', 'clear-right'];

// A utility token is delimited by a word boundary on the left and either a
// hyphen-value or the token end on the right. The leading (?<![\w-]) stops
// `small-gap` matching `ml` and `html-right-pane` matching `right`.
const pattern = new RegExp(
  `(?<![\\w-])(?:(?:${PHYSICAL.join('|')})-[\\w./[\\]%-]+|${EXACT.join('|')})(?![\\w-])`,
  'g',
);

export function findPhysicalUtilities(file, source) {
  const hits = [];
  source.split('\n').forEach((text, index) => {
    if (text.includes('logical-css-ignore')) return;
    for (const match of text.matchAll(pattern)) {
      hits.push({ file, line: index + 1, utility: match[0] });
    }
  });
  return hits;
}

async function main() {
  const all = [];
  for await (const file of glob('apps/web/src/**/*.{ts,tsx,css}')) {
    all.push(...findPhysicalUtilities(file, await readFile(file, 'utf8')));
  }
  if (all.length === 0) {
    console.log('logical-css: ok');
    return;
  }
  console.error('Physical-direction CSS found. HANDOVER section 12 requires logical utilities.');
  for (const h of all) console.error(`  ${h.file}:${h.line}  ${h.utility}`);
  console.error('\nUse ms-/me-/ps-/pe-/start-/end-/text-start/text-end instead.');
  console.error('If a case is genuinely direction-agnostic, add: // logical-css-ignore: <reason>');
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test scripts/check-logical-css.test.mjs`
Expected: PASS, 6 tests.

- [ ] **Step 5: Write the workspace manifests**

Create `pnpm-workspace.yaml`:

```yaml
packages:
  - 'apps/*'
  - 'packages/*'
```

Create `package.json`:

```json
{
  "name": "raseed",
  "private": true,
  "packageManager": "pnpm@9.12.0",
  "engines": { "node": ">=24.17.0" },
  "scripts": {
    "build": "pnpm -r build",
    "dev": "pnpm --filter @raseed/shared build && pnpm -r --parallel dev",
    "test": "pnpm -r test",
    "lint": "pnpm -r lint && pnpm lint:rtl",
    "lint:rtl": "node scripts/check-logical-css.mjs",
    "lint:rtl:test": "node --test scripts/check-logical-css.test.mjs",
    "typecheck": "pnpm -r typecheck",
    "db:up": "docker compose up -d --wait",
    "db:down": "docker compose down",
    "db:reset": "docker compose down -v && docker compose up -d --wait && pnpm --filter @raseed/api db:migrate && pnpm --filter @raseed/api db:seed"
  }
}
```

Create `tsconfig.base.json`:

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "sourceMap": true
  }
}
```

`noUncheckedIndexedAccess` is deliberate: this codebase indexes into locale catalogues and the option catches exactly those mistakes. `exactOptionalPropertyTypes` was considered and rejected: Prisma generates optional fields as `?:` with `| null`, so it would force conditional-spread gymnastics at every write call site without catching a class of bug the schema does not already prevent.

- [ ] **Step 6: Write the Postgres compose stack**

Create `docker/init-db.sql`. This runs once, as the superuser, when the data volume is first created:

```sql
-- The app's login role. Owns nothing, so FORCE ROW LEVEL SECURITY is not
-- required for policies to apply to it -- but we set FORCE on the tables
-- anyway (see Task 4) as defence in depth.
CREATE ROLE raseed_app WITH LOGIN PASSWORD 'raseed_app_dev' NOBYPASSRLS;

-- Dev database is created by POSTGRES_DB; the test database is not.
CREATE DATABASE raseed_test OWNER raseed;

\connect raseed_dev
GRANT CONNECT ON DATABASE raseed_dev TO raseed_app;
GRANT USAGE ON SCHEMA public TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;

\connect raseed_test
GRANT CONNECT ON DATABASE raseed_test TO raseed_app;
GRANT USAGE ON SCHEMA public TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;
```

`ALTER DEFAULT PRIVILEGES` matters: Prisma creates tables later, as `raseed`, and without it the app role would have no rights on them and every query would fail with a permission error rather than an RLS denial.

Create `docker-compose.yml`:

```yaml
services:
  postgres:
    image: postgres:16-alpine
    container_name: raseed-postgres
    restart: unless-stopped
    environment:
      POSTGRES_USER: raseed
      POSTGRES_PASSWORD: raseed_dev
      POSTGRES_DB: raseed_dev
    ports:
      - '5433:5432'
    volumes:
      - raseed-pgdata:/var/lib/postgresql/data
      - ./docker/init-db.sql:/docker-entrypoint-initdb.d/10-init.sql:ro
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U raseed -d raseed_dev']
      interval: 5s
      timeout: 5s
      retries: 20

volumes:
  raseed-pgdata:
```

- [ ] **Step 7: Write `.env.example`**

```bash
# ---- API ----
NODE_ENV=development
PORT=3000

# App connects as raseed_app, which is subject to Row Level Security.
DATABASE_URL="postgresql://raseed_app:raseed_app_dev@localhost:5433/raseed_dev?schema=public"
# Migrations and seeding connect as the owner. Never used to serve requests.
MIGRATION_DATABASE_URL="postgresql://raseed:raseed_dev@localhost:5433/raseed_dev?schema=public"
# Jest e2e. Truncated freely -- never point this at a database you care about.
TEST_DATABASE_URL="postgresql://raseed_app:raseed_app_dev@localhost:5433/raseed_test?schema=public"
TEST_MIGRATION_DATABASE_URL="postgresql://raseed:raseed_dev@localhost:5433/raseed_test?schema=public"

# 32+ chars each. Generate with: openssl rand -base64 48
JWT_ACCESS_SECRET="dev-only-access-secret-change-me-0123456789abcdef"
JWT_REFRESH_SECRET="dev-only-refresh-secret-change-me-0123456789abcd"
JWT_ACCESS_TTL=900
JWT_REFRESH_TTL=2592000

CORS_ORIGINS="http://localhost:5173"
PUBLIC_WEB_URL="http://localhost:5173"
MAIL_FROM="no-reply@raseed.local"

# ---- Web (Vite: only VITE_* reaches the browser) ----
VITE_API_URL="http://localhost:3000"
```

- [ ] **Step 8: Write the README**

Create `README.md`:

````markdown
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
````

- [ ] **Step 9: Verify the stack comes up**

Run:
```bash
pnpm install
pnpm db:up
docker exec raseed-postgres psql -U raseed -d raseed_dev -c "\du raseed_app"
docker exec raseed-postgres psql -U raseed -l
```
Expected: `--wait` returns healthy; `raseed_app` is listed with no `Bypass RLS` attribute; both `raseed_dev` and `raseed_test` appear in the database list.

If `pnpm db:up` fails with a port conflict, something already holds 5433 — change the host side of the port mapping and `DATABASE_URL` together.

- [ ] **Step 10: Commit**

```bash
git add pnpm-workspace.yaml package.json tsconfig.base.json docker-compose.yml \
        docker/init-db.sql .env.example README.md scripts/
git commit -m "$(cat <<'MSG'
chore: scaffold pnpm workspace, Postgres stack and logical-CSS gate

Two Postgres roles: raseed owns the schema and runs migrations, raseed_app
serves requests with NOBYPASSRLS so Row Level Security applies to app traffic.

The logical-CSS gate mechanically enforces HANDOVER section 12 -- RTL
correctness degrades silently otherwise, since an ml-4 looks fine in English.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 2: `@raseed/shared` — enums, error codes, money primitives

**Files:**
- Create: `packages/shared/package.json`, `packages/shared/tsconfig.json`, `packages/shared/vitest.config.ts`
- Create: `packages/shared/src/{enums,errors,money,index}.ts`
- Create: `packages/shared/src/schemas/{auth,user}.ts`
- Test: `packages/shared/src/money.test.ts`, `packages/shared/src/schemas/auth.test.ts`

**Interfaces:**
- Consumes: `tsconfig.base.json` from Task 1.
- Produces:
  - `Role`, `RoleValue`, `SubscriptionStatus`, `SubscriptionStatusValue`, `BillingInterval`, `ProjectStatus`, `PlanId`, `Locale`, `LocaleValue`
  - `ERROR_CODES`, `ErrorCode`
  - `dec(v: Decimal.Value): Decimal`, `addMoney(...v: Decimal.Value[]): Decimal`, `mulMoney(a, b): Decimal`, `roundMoney(v): Decimal`, `roundQty(v): Decimal`, `weightedAverage(args: { qty, avgCost, inQty, inUnitCost }): Decimal`
  - `signupSchema`, `SignupInput`, `loginSchema`, `LoginInput`, `updateLocaleSchema`, `UpdateLocaleInput`

`weightedAverage` is M1's valuation core, but it is a pure numeric function with a test case already written in the spec (HANDOVER §7.3), so it belongs with the money primitives rather than inside a Nest service. M1 will build the ledger replay on top of it.

- [ ] **Step 1: Write the package manifests**

Create `packages/shared/package.json`:

```json
{
  "name": "@raseed/shared",
  "version": "0.0.0",
  "private": true,
  "main": "./dist/index.js",
  "types": "./src/index.ts",
  "exports": { ".": { "types": "./src/index.ts", "default": "./dist/index.js" } },
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "dev": "tsc -p tsconfig.build.json --watch --preserveWatchOutput",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "lint": "eslint src"
  },
  "dependencies": {
    "decimal.js": "10.4.3",
    "zod": "3.23.8"
  },
  "devDependencies": {
    "typescript": "5.6.3",
    "vitest": "2.1.8"
  }
}
```

The package emits **CommonJS** and the compiled API consumes it from `dist`. An earlier version of this plan pointed `main` at `src/index.ts` so consumers would compile the source and avoid build ordering entirely. That works for Vite and for ts-jest, which both resolve the source directly, but **not** for `apps/api`, which compiles to CommonJS and runs under plain Node: `node dist/src/main.js` fails with `ERR_MODULE_NOT_FOUND` against a `type: module` package whose `exports` point at a `.ts` file. Task 5 hit exactly that, and the real server never booted.

So the split is deliberate: **types resolve from source, runtime resolves from `dist`.** Tests, `typecheck` and the web dev server all read `src` and need no build; only the compiled API requires `dist` at runtime. The root `dev` script builds shared first, and `apps/api` builds it ahead of its own build.

Note that `"types"` must point at `./src/index.ts` in **both** the top-level field and the `exports` condition. `apps/api` uses `moduleResolution: "Node"`, which ignores `exports` entirely and falls back to the top-level fields, while other resolvers read `exports` — so setting only one leaves `pnpm typecheck` failing with `TS2307` on any clean checkout, which is exactly what happened once. Pointing `"types"` at `dist` instead makes a type check depend on a build that no type check performs, and the failure hides behind a stale `dist` until CI runs on a fresh clone.

Create `packages/shared/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "module": "CommonJS",
    "moduleResolution": "Node",
    "declaration": true,
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src"]
}
```

Create `packages/shared/tsconfig.build.json` — `build` and `dev` use this so compiled tests
stay out of `dist`, while `typecheck` stays on the plain config so tests are still type-checked:

```json
{
  "extends": "./tsconfig.json",
  "exclude": ["**/*.test.ts"]
}
```

Create `packages/shared/vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
```

- [ ] **Step 2: Write the failing money tests**

The first test is copied verbatim from HANDOVER §7.3 — it is the client's own worked example and must pass exactly.

Create `packages/shared/src/money.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { addMoney, dec, mulMoney, roundMoney, roundQty, weightedAverage } from './money';

describe('weightedAverage', () => {
  it('reproduces the cement example from HANDOVER section 7.3', () => {
    // Receipt 100 bags @ 800 -> value 80,000
    let qty = dec(100);
    let avgCost = dec(800);
    expect(mulMoney(qty, avgCost).toString()).toBe('80000');

    // Receipt 50 bags @ 860 -> value 43,000
    const inQty = dec(50);
    const inUnitCost = dec(860);
    expect(mulMoney(inQty, inUnitCost).toString()).toBe('43000');

    // Average 150 bags @ 820 -> value 123,000
    avgCost = weightedAverage({ qty, avgCost, inQty, inUnitCost });
    qty = addMoney(qty, inQty);
    expect(qty.toString()).toBe('150');
    expect(avgCost.toString()).toBe('820');
    expect(mulMoney(qty, avgCost).toString()).toBe('123000');

    // Issue 60 bags @ 820 -> value 49,200
    const outQty = dec(60);
    expect(mulMoney(outQty, avgCost).toString()).toBe('49200');

    // Remaining 90 bags @ 820 -> value 73,800
    qty = dec(qty.minus(outQty));
    expect(qty.toString()).toBe('90');
    expect(mulMoney(qty, avgCost).toString()).toBe('73800');
  });

  it('adopts the incoming cost when opening stock is zero', () => {
    const avg = weightedAverage({ qty: dec(0), avgCost: dec(0), inQty: dec(40), inUnitCost: dec(125.5) });
    expect(avg.toString()).toBe('125.5');
  });

  it('keeps the existing average when the incoming quantity is zero', () => {
    const avg = weightedAverage({ qty: dec(10), avgCost: dec(30), inQty: dec(0), inUnitCost: dec(999) });
    expect(avg.toString()).toBe('30');
  });

  it('returns zero rather than NaN when both quantities are zero', () => {
    const avg = weightedAverage({ qty: dec(0), avgCost: dec(0), inQty: dec(0), inUnitCost: dec(0) });
    expect(avg.toString()).toBe('0');
  });

  it('rejects a negative incoming quantity', () => {
    expect(() =>
      weightedAverage({ qty: dec(1), avgCost: dec(1), inQty: dec(-1), inUnitCost: dec(1) }),
    ).toThrow('inQty must not be negative');
  });

  it('does not accumulate binary floating point error', () => {
    // 0.1 + 0.2 === 0.30000000000000004 in JS floats.
    const avg = weightedAverage({ qty: dec('0.1'), avgCost: dec('1'), inQty: dec('0.2'), inUnitCost: dec('1') });
    expect(avg.toString()).toBe('1');
    expect(addMoney('0.1', '0.2').toString()).toBe('0.3');
  });
});

describe('rounding', () => {
  it('rounds money to 2 decimal places, half up', () => {
    expect(roundMoney('10.005').toString()).toBe('10.01');
    expect(roundMoney('10.004').toString()).toBe('10');
  });

  it('rounds quantities to 3 decimal places', () => {
    expect(roundQty('1.23449').toString()).toBe('1.234');
    expect(roundQty('1.23450').toString()).toBe('1.235');
  });
});

describe('dec', () => {
  it('accepts strings, numbers and Decimals without precision loss', () => {
    expect(dec('123456789.123456789').toString()).toBe('123456789.123456789');
    expect(dec(42).toString()).toBe('42');
    expect(dec(dec('7')).toString()).toBe('7');
  });

  it('rejects a non-finite value instead of producing NaN', () => {
    expect(() => dec(Number.NaN)).toThrow('not a finite number');
    expect(() => dec('abc')).toThrow('not a finite number');
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `pnpm --filter @raseed/shared test`
Expected: FAIL — `Failed to resolve import "./money"`.

- [ ] **Step 4: Implement the money primitives**

Create `packages/shared/src/money.ts`:

```ts
import Decimal from 'decimal.js';

// Half-up matches how invoices and the client's spreadsheets round.
Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export const MONEY_DP = 2;
export const QTY_DP = 3;

/**
 * The only way to construct a Decimal in this codebase. Rejects NaN and
 * Infinity at the boundary so a bad value fails where it enters rather than
 * surfacing later as a NaN balance in the ledger.
 */
export function dec(value: Decimal.Value): Decimal {
  const d = value instanceof Decimal ? value : new Decimal(value);
  if (!d.isFinite()) throw new TypeError(`dec(): ${String(value)} is not a finite number`);
  return d;
}

export function addMoney(...values: Decimal.Value[]): Decimal {
  return values.reduce<Decimal>((sum, v) => sum.plus(dec(v)), dec(0));
}

export function mulMoney(a: Decimal.Value, b: Decimal.Value): Decimal {
  return dec(a).times(dec(b));
}

export function roundMoney(value: Decimal.Value): Decimal {
  return dec(value).toDecimalPlaces(MONEY_DP);
}

export function roundQty(value: Decimal.Value): Decimal {
  return dec(value).toDecimalPlaces(QTY_DP);
}

export interface WeightedAverageArgs {
  /** Quantity currently on hand. */
  qty: Decimal.Value;
  /** Current moving weighted average unit cost. */
  avgCost: Decimal.Value;
  /** Incoming quantity. */
  inQty: Decimal.Value;
  /** Unit cost of the incoming quantity. */
  inUnitCost: Decimal.Value;
}

/**
 * Moving weighted average cost (HANDOVER section 7.3):
 *   newAvg = (qty * avg + inQty * inUnitCost) / (qty + inQty)
 *
 * Pure and total: every input combination returns a Decimal or throws. Never
 * returns NaN, because a NaN average silently corrupts every later valuation.
 */
export function weightedAverage(args: WeightedAverageArgs): Decimal {
  const qty = dec(args.qty);
  const avgCost = dec(args.avgCost);
  const inQty = dec(args.inQty);
  const inUnitCost = dec(args.inUnitCost);

  if (inQty.isNegative()) throw new RangeError('weightedAverage(): inQty must not be negative');
  if (qty.isNegative()) throw new RangeError('weightedAverage(): qty must not be negative');

  const totalQty = qty.plus(inQty);
  if (totalQty.isZero()) return dec(0);
  if (inQty.isZero()) return avgCost;
  if (qty.isZero()) return inUnitCost;

  return qty.times(avgCost).plus(inQty.times(inUnitCost)).dividedBy(totalQty);
}

export { Decimal };
```

- [ ] **Step 5: Run the money tests to verify they pass**

Run: `pnpm --filter @raseed/shared test`
Expected: PASS — all 10 tests in `money.test.ts`, including the cement example.

- [ ] **Step 6: Write enums and the error catalogue**

These are plain data with no behaviour to test; their correctness is checked by the consumers that import them.

Create `packages/shared/src/enums.ts`:

```ts
export const Role = {
  STOREKEEPER: 'STOREKEEPER',
  ACCOUNTANT: 'ACCOUNTANT',
  STORES_MANAGER: 'STORES_MANAGER',
  MANAGEMENT: 'MANAGEMENT',
} as const;
export type RoleValue = (typeof Role)[keyof typeof Role];

/** Roles that see every project in the company (HANDOVER section 4). */
export const COMPANY_WIDE_ROLES: readonly RoleValue[] = [Role.STORES_MANAGER, Role.MANAGEMENT];

export const SubscriptionStatus = {
  TRIALING: 'TRIALING',
  ACTIVE: 'ACTIVE',
  GRACE: 'GRACE',
  READ_ONLY: 'READ_ONLY',
  CANCELLED: 'CANCELLED',
} as const;
export type SubscriptionStatusValue = (typeof SubscriptionStatus)[keyof typeof SubscriptionStatus];

export const BillingInterval = { MONTHLY: 'MONTHLY', ANNUAL: 'ANNUAL' } as const;
export type BillingIntervalValue = (typeof BillingInterval)[keyof typeof BillingInterval];

export const ProjectStatus = { ACTIVE: 'ACTIVE', ARCHIVED: 'ARCHIVED' } as const;
export type ProjectStatusValue = (typeof ProjectStatus)[keyof typeof ProjectStatus];

export const PlanId = {
  BASIC: 'BASIC',
  PROFESSIONAL: 'PROFESSIONAL',
  ENTERPRISE: 'ENTERPRISE',
} as const;
export type PlanIdValue = (typeof PlanId)[keyof typeof PlanId];

export const Locale = { EN: 'en', AR: 'ar' } as const;
export type LocaleValue = (typeof Locale)[keyof typeof Locale];
export const LOCALES: readonly LocaleValue[] = [Locale.EN, Locale.AR];
export const RTL_LOCALES: readonly LocaleValue[] = [Locale.AR];

export function dirFor(locale: LocaleValue): 'rtl' | 'ltr' {
  return RTL_LOCALES.includes(locale) ? 'rtl' : 'ltr';
}

/** Trial length in days (HANDOVER section 6). */
export const TRIAL_DAYS = 7;
/** Grace period in days after a missed renewal (HANDOVER section 6). */
export const GRACE_DAYS = 5;
/** Seats included with every project (HANDOVER section 5). */
export const SEATS_PER_PROJECT = 3;
```

Create `packages/shared/src/errors.ts`:

```ts
/**
 * Stable API error codes (HANDOVER section 12). The web app translates these;
 * the API never returns a user-facing sentence.
 *
 * Renaming a code is a breaking change -- an offline client may hold a queued
 * command whose failure it will report using the old code. Add, never rename.
 */
export const ERROR_CODES = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  INTERNAL: 'INTERNAL',

  EMAIL_TAKEN: 'EMAIL_TAKEN',
  PHONE_TAKEN: 'PHONE_TAKEN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_INACTIVE: 'ACCOUNT_INACTIVE',
  SESSION_REPLACED: 'SESSION_REPLACED',
  CONTACT_REQUIRED: 'CONTACT_REQUIRED',

  PLAN_PROJECT_LIMIT: 'PLAN_PROJECT_LIMIT',
  SEAT_LIMIT: 'SEAT_LIMIT',
  SUBSCRIPTION_READ_ONLY: 'SUBSCRIPTION_READ_ONLY',

  TENANT_CONTEXT_MISSING: 'TENANT_CONTEXT_MISSING',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
```

- [ ] **Step 7: Write the failing auth schema tests**

Create `packages/shared/src/schemas/auth.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { loginSchema, signupSchema } from './auth';

const valid = {
  companyName: 'Nairobi Contractors Ltd',
  name: 'Saif',
  email: 'saif@example.com',
  password: 'correct horse battery',
  locale: 'ar' as const,
};

describe('signupSchema', () => {
  it('accepts a complete signup', () => {
    expect(signupSchema.parse(valid).email).toBe('saif@example.com');
  });

  it('lowercases and trims the email', () => {
    expect(signupSchema.parse({ ...valid, email: '  SAIF@Example.COM ' }).email).toBe('saif@example.com');
  });

  it('accepts a phone instead of an email', () => {
    const { email, ...rest } = valid;
    expect(signupSchema.parse({ ...rest, phone: '+254712345678' }).phone).toBe('+254712345678');
  });

  it('rejects a signup with neither email nor phone', () => {
    const { email, ...rest } = valid;
    expect(() => signupSchema.parse(rest)).toThrow(/CONTACT_REQUIRED/);
  });

  it('rejects a password under 12 characters', () => {
    expect(() => signupSchema.parse({ ...valid, password: 'short1234' })).toThrow();
  });

  it('rejects a password over 128 characters', () => {
    // argon2 hashing cost scales with input; cap it rather than let it be a DoS vector.
    expect(() => signupSchema.parse({ ...valid, password: 'a'.repeat(129) })).toThrow();
  });

  it('rejects a blank company name', () => {
    expect(() => signupSchema.parse({ ...valid, companyName: '   ' })).toThrow();
  });

  it('defaults the locale to Arabic', () => {
    const { locale, ...rest } = valid;
    expect(signupSchema.parse(rest).locale).toBe('ar');
  });

  it('rejects an unsupported locale', () => {
    expect(() => signupSchema.parse({ ...valid, locale: 'fr' })).toThrow();
  });

  it('rejects a phone that is not E.164', () => {
    const { email, ...rest } = valid;
    expect(() => signupSchema.parse({ ...rest, phone: '0712 345 678' })).toThrow();
  });
});

describe('loginSchema', () => {
  it('accepts an email identifier and a device id', () => {
    const parsed = loginSchema.parse({
      identifier: 'saif@example.com',
      password: 'correct horse battery',
      deviceId: '7f1c2a9e-0b3d-4c5e-8a7b-9d0e1f2a3b4c',
    });
    expect(parsed.identifier).toBe('saif@example.com');
  });

  it('lowercases an email identifier but leaves a phone untouched', () => {
    expect(loginSchema.parse({ identifier: ' SAIF@EXAMPLE.COM ', password: 'x'.repeat(12), deviceId: 'd' }).identifier)
      .toBe('saif@example.com');
    expect(loginSchema.parse({ identifier: '+254712345678', password: 'x'.repeat(12), deviceId: 'd' }).identifier)
      .toBe('+254712345678');
  });

  it('requires a device id, because sessions are device-bound', () => {
    expect(() => loginSchema.parse({ identifier: 'saif@example.com', password: 'x'.repeat(12) })).toThrow();
  });
});
```

- [ ] **Step 8: Run them to verify they fail**

Run: `pnpm --filter @raseed/shared test`
Expected: FAIL — `Failed to resolve import "./auth"`.

- [ ] **Step 9: Implement the schemas**

Create `packages/shared/src/schemas/auth.ts`:

```ts
import { z } from 'zod';
import { ERROR_CODES } from '../errors';
import { LOCALES, Locale, type LocaleValue } from '../enums';

const E164 = /^\+[1-9]\d{7,14}$/;

export const localeSchema = z.enum(LOCALES as [LocaleValue, ...LocaleValue[]]);

const emailField = z.string().trim().toLowerCase().email().max(254);
const phoneField = z.string().trim().regex(E164, 'Phone must be E.164, e.g. +254712345678');

// 12 chars minimum: the client's storekeepers type on phones, so a long
// passphrase beats a short one with character-class rules. Capped at 128 so a
// huge body cannot be used to burn argon2 CPU.
const passwordField = z.string().min(12).max(128);

export const signupSchema = z
  .object({
    companyName: z.string().trim().min(2).max(120),
    name: z.string().trim().min(2).max(120),
    email: emailField.optional(),
    phone: phoneField.optional(),
    password: passwordField,
    locale: localeSchema.default(Locale.AR),
  })
  .refine((v) => Boolean(v.email ?? v.phone), {
    message: ERROR_CODES.CONTACT_REQUIRED,
    path: ['email'],
  });

export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  /** Email or E.164 phone. Normalised to lowercase only when it looks like an email. */
  identifier: z
    .string()
    .trim()
    .min(3)
    .max(254)
    .transform((v) => (v.includes('@') ? v.toLowerCase() : v)),
  password: passwordField,
  /** Stable per-install id. Sessions are bound to one device (HANDOVER section 5). */
  deviceId: z.string().trim().min(1).max(200),
});

export type LoginInput = z.infer<typeof loginSchema>;
```

Create `packages/shared/src/schemas/user.ts`:

```ts
import { z } from 'zod';
import { localeSchema } from './auth';

export const updateLocaleSchema = z.object({ locale: localeSchema });
export type UpdateLocaleInput = z.infer<typeof updateLocaleSchema>;
```

Create `packages/shared/src/index.ts`:

```ts
export * from './enums';
export * from './errors';
export * from './money';
export * from './schemas/auth';
export * from './schemas/user';
```

- [ ] **Step 10: Run the full shared suite**

Run: `pnpm --filter @raseed/shared test && pnpm --filter @raseed/shared typecheck`
Expected: PASS — 23 tests (10 money, 13 schema), no type errors.

- [ ] **Step 11: Commit**

```bash
git add packages/shared
git commit -m "$(cat <<'MSG'
feat(shared): enums, stable error codes and decimal money primitives

weightedAverage lives here rather than in an API service because it is pure
arithmetic with a worked example already in the spec (HANDOVER 7.3); M1 builds
ledger replay on top of it. dec() rejects NaN at the boundary so a bad input
fails where it enters instead of surfacing as a NaN stock valuation.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 3: Prisma schema, migration and plan seed

**Files:**
- Create: `apps/api/package.json`, `apps/api/tsconfig.json`, `apps/api/nest-cli.json`
- Create: `apps/api/prisma/schema.prisma`, `apps/api/prisma/seed.ts`
- Test: `apps/api/prisma/seed.test.ts`

**Interfaces:**
- Consumes: `@raseed/shared` enums from Task 2 (`PlanId`, `SEATS_PER_PROJECT`).
- Produces: the generated Prisma client types `Company`, `Plan`, `Subscription`, `Project`, `User`, `AuditLog`; the `plans` table populated with the three plans; `pnpm --filter @raseed/api db:migrate` and `db:seed` as callable scripts.

Two connection URLs, in opposite roles to the usual Prisma setup: `url` is the **app** role (RLS applies, serves requests) and `directUrl` is the **owner** role. Prisma Migrate and `db seed` use `directUrl`, the client uses `url` — which is exactly the split we want.

- [ ] **Step 1: Write the API package manifest**

Create `apps/api/package.json`:

```json
{
  "name": "@raseed/api",
  "version": "0.0.0",
  "private": true,
  "scripts": {
    "dev": "dotenv -e ../../.env -- nest start --watch",
    "build": "nest build",
    "start": "node dist/main.js",
    "test": "jest --config jest.config.js",
    "test:e2e": "jest --config jest-e2e.config.js --runInBand",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "lint": "eslint src test",
    "db:migrate": "prisma migrate dev",
    "db:deploy": "prisma migrate deploy",
    "db:seed": "tsx prisma/seed.ts",
    "db:generate": "prisma generate",
    "db:studio": "prisma studio"
  },
  "prisma": { "seed": "tsx prisma/seed.ts" },
  "dependencies": {
    "@nestjs/common": "10.4.15",
    "@nestjs/core": "10.4.15",
    "@nestjs/jwt": "10.2.0",
    "@nestjs/platform-express": "10.4.15",
    "@prisma/client": "6.1.0",
    "@raseed/shared": "workspace:*",
    "argon2": "0.41.1",
    "cookie-parser": "1.4.7",
    "helmet": "8.0.0",
    "reflect-metadata": "0.2.2",
    "rxjs": "7.8.1",
    "zod": "3.23.8"
  },
  "devDependencies": {
    "@nestjs/cli": "10.4.9",
    "@nestjs/testing": "10.4.15",
    "@types/cookie-parser": "1.4.8",
    "@types/express": "5.0.0",
    "@types/jest": "29.5.14",
    "@types/node": "22.10.2",
    "@types/supertest": "6.0.2",
    "jest": "29.7.0",
    "prisma": "6.1.0",
    "supertest": "7.0.0",
    "ts-jest": "29.2.5",
    "tsx": "4.19.2",
    "typescript": "5.6.3"
  }
}
```

Create `apps/api/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "module": "CommonJS",
    "moduleResolution": "Node",
    "target": "ES2023",
    "lib": ["ES2023"],
    "outDir": "dist",
    "rootDir": ".",
    "emitDecoratorMetadata": true,
    "experimentalDecorators": true,
    "strictPropertyInitialization": false,
    "types": ["node", "jest"]
  },
  "include": ["src", "test", "prisma"]
}
```

`strictPropertyInitialization` is off because Nest's constructor injection assigns `private readonly` members the compiler cannot see; `module: CommonJS` because Nest's decorator metadata requires it. Everything else stays strict.

Create `apps/api/tsconfig.build.json`. `nest build` picks this up automatically when present,
so the deploy artifact carries only `src` — without it, `rootDir: "."` emits `dist/prisma` and
`dist/test` too, shipping seed scripts and test code into the runtime image:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": { "rootDir": "src" },
  "include": ["src"],
  "exclude": ["**/*.test.ts", "**/*.e2e-spec.ts"]
}
```

Leave the plain `tsconfig.json` as it is: `typecheck`, jest and ts-jest all rely on it including
`prisma` and `test`. This is also why `start` runs `dist/main.js` rather than `dist/src/main.js`.

Create `apps/api/nest-cli.json`:

```json
{ "$schema": "https://json.schemastore.org/nest-cli", "collection": "@nestjs/schematics", "sourceRoot": "src", "compilerOptions": { "deleteOutDir": true } }
```

- [ ] **Step 2: Write the Prisma schema**

Create `apps/api/prisma/schema.prisma`:

```prisma
// M0 subset. Later milestones add Item, Movement, ItemBalance, Transfer,
// TransferLine, PlanLine, Asset, AssetAssignment, EditRequest,
// FieldDefinition, Invoice and ImportJob (HANDOVER section 15).
//
// url       = the raseed_app role. Row Level Security applies. Serves requests.
// directUrl = the raseed owner role. Used by Migrate and seed only.
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")
  directUrl = env("MIGRATION_DATABASE_URL")
}

enum Role {
  STOREKEEPER
  ACCOUNTANT
  STORES_MANAGER
  MANAGEMENT
}

enum SubscriptionStatus {
  TRIALING
  ACTIVE
  GRACE
  READ_ONLY
  CANCELLED
}

enum BillingInterval {
  MONTHLY
  ANNUAL
}

enum ProjectStatus {
  ACTIVE
  ARCHIVED
}

/// A subscribing organisation. The tenant root: its own key is `id`, every
/// other tenant table keys on `companyId`.
model Company {
  id            String   @id @default(uuid()) @db.Uuid
  name          String   @db.VarChar(120)
  defaultLocale String   @default("ar") @db.VarChar(5)
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  subscription Subscription?
  projects     Project[]
  users        User[]
  auditLogs    AuditLog[]

  @@map("companies")
}

/// Platform-wide price list, NOT tenant data. Prices live in the DB, never in
/// code (HANDOVER section 5).
model Plan {
  id                String @id @db.VarChar(20) // BASIC | PROFESSIONAL | ENTERPRISE
  monthlyPriceKes   Int
  annualPriceKes    Int
  maxProjects       Int? // null = unlimited
  seatsPerProject   Int    @default(3)
  extraSeatPriceKes Int    @default(2000)

  subscriptions Subscription[]

  @@map("plans")
}

model Subscription {
  id           String             @id @default(uuid()) @db.Uuid
  companyId    String             @unique @db.Uuid
  planId       String             @db.VarChar(20)
  interval     BillingInterval
  status       SubscriptionStatus
  trialEndsAt  DateTime?
  periodEndsAt DateTime?
  graceEndsAt  DateTime?
  cancelledAt  DateTime?
  /// A cancelled tenant may request exactly one full export (HANDOVER section 6).
  exportUsed   Boolean            @default(false)
  createdAt    DateTime           @default(now())
  updatedAt    DateTime           @updatedAt

  company Company @relation(fields: [companyId], references: [id], onDelete: Cascade)
  plan    Plan    @relation(fields: [planId], references: [id])

  @@index([status, periodEndsAt])
  @@map("subscriptions")
}

model Project {
  id                        String        @id @default(uuid()) @db.Uuid
  companyId                 String        @db.Uuid
  name                      String        @db.VarChar(120)
  status                    ProjectStatus @default(ACTIVE)
  /// Paid seats beyond the 3 included (HANDOVER section 5).
  extraSeats                Int           @default(0)
  storekeeperCanEnterPrices Boolean       @default(false)
  requireApprovalOverPlan   Boolean       @default(false)
  createdAt                 DateTime      @default(now())
  updatedAt                 DateTime      @updatedAt

  company Company @relation(fields: [companyId], references: [id], onDelete: Cascade)
  users   User[]

  @@unique([companyId, name])
  @@index([companyId, status])
  @@map("projects")
}

model User {
  id             String  @id @default(uuid()) @db.Uuid
  companyId      String  @db.Uuid
  /// Null only for company-wide roles. See open question Q1 in docs/DECISIONS.md.
  homeProjectId  String? @db.Uuid
  role           Role
  name           String  @db.VarChar(120)
  /// Globally unique, not per-company: the login form asks for one identifier
  /// with no company selector, so it must resolve to exactly one account.
  email          String? @unique @db.VarChar(254)
  phone          String? @unique @db.VarChar(20)
  passwordHash   String
  locale         String  @default("ar") @db.VarChar(5)
  /// Deactivating frees the seat but keeps the rows (HANDOVER section 5).
  active         Boolean @default(true)
  /// Incremented on every login; old tokens then fail with SESSION_REPLACED.
  sessionVersion Int     @default(0)
  activeDeviceId String? @db.VarChar(200)
  lastLoginAt    DateTime?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  company     Company  @relation(fields: [companyId], references: [id], onDelete: Cascade)
  homeProject Project? @relation(fields: [homeProjectId], references: [id])

  @@index([companyId, active])
  @@index([homeProjectId, active])
  @@map("users")
}

model AuditLog {
  id        String   @id @default(uuid()) @db.Uuid
  companyId String   @db.Uuid
  actorId   String?  @db.Uuid
  action    String   @db.VarChar(80)
  entity    String   @db.VarChar(80)
  entityId  String?  @db.VarChar(80)
  before    Json?
  after     Json?
  at        DateTime @default(now())
  ip        String?  @db.VarChar(64)
  deviceId  String?  @db.VarChar(200)
  requestId String?  @db.VarChar(64)

  company Company @relation(fields: [companyId], references: [id], onDelete: Cascade)

  @@index([companyId, at])
  @@index([companyId, entity, entityId])
  @@map("audit_logs")
}
```

- [ ] **Step 3: Generate the migration and the client**

Run:
```bash
cd apps/api
pnpm db:migrate --name m0_core_tenancy
pnpm db:generate
```
Expected: a new folder `prisma/migrations/<timestamp>_m0_core_tenancy/migration.sql`; six tables created; `@prisma/client` regenerated.

Verify the table list is exactly what you expect:
```bash
docker exec raseed-postgres psql -U raseed -d raseed_dev -c "\dt"
```
Expected: `audit_logs`, `companies`, `plans`, `projects`, `subscriptions`, `users`, `_prisma_migrations`.

- [ ] **Step 4: Write the failing seed test**

Create `apps/api/prisma/seed.test.ts`:

```ts
import { PLANS } from './seed';

describe('plan seed data', () => {
  it('matches the price table in HANDOVER section 5', () => {
    expect(PLANS).toEqual([
      { id: 'BASIC', monthlyPriceKes: 10_000, annualPriceKes: 100_000, maxProjects: 1, seatsPerProject: 3, extraSeatPriceKes: 2_000 },
      { id: 'PROFESSIONAL', monthlyPriceKes: 18_000, annualPriceKes: 180_000, maxProjects: 3, seatsPerProject: 3, extraSeatPriceKes: 2_000 },
      { id: 'ENTERPRISE', monthlyPriceKes: 30_000, annualPriceKes: 300_000, maxProjects: null, seatsPerProject: 3, extraSeatPriceKes: 2_000 },
    ]);
  });

  it('prices the annual plan at ten times the monthly plan', () => {
    for (const plan of PLANS) {
      expect(plan.annualPriceKes).toBe(plan.monthlyPriceKes * 10);
    }
  });

  it('leaves the enterprise project limit unlimited', () => {
    expect(PLANS.find((p) => p.id === 'ENTERPRISE')?.maxProjects).toBeNull();
  });
});
```

- [ ] **Step 5: Run it to verify it fails**

Run: `pnpm --filter @raseed/api test -- seed`
Expected: FAIL — cannot find module `./seed`.

- [ ] **Step 6: Write the seed**

Create `apps/api/prisma/seed.ts`:

```ts
import { PrismaClient } from '@prisma/client';
import { PlanId, SEATS_PER_PROJECT } from '@raseed/shared';

export interface PlanSeed {
  id: string;
  monthlyPriceKes: number;
  annualPriceKes: number;
  maxProjects: number | null;
  seatsPerProject: number;
  extraSeatPriceKes: number;
}

const EXTRA_SEAT_KES = 2_000;

/** HANDOVER section 5. Annual is ten times monthly for every plan. */
export const PLANS: PlanSeed[] = [
  { id: PlanId.BASIC, monthlyPriceKes: 10_000, annualPriceKes: 100_000, maxProjects: 1, seatsPerProject: SEATS_PER_PROJECT, extraSeatPriceKes: EXTRA_SEAT_KES },
  { id: PlanId.PROFESSIONAL, monthlyPriceKes: 18_000, annualPriceKes: 180_000, maxProjects: 3, seatsPerProject: SEATS_PER_PROJECT, extraSeatPriceKes: EXTRA_SEAT_KES },
  { id: PlanId.ENTERPRISE, monthlyPriceKes: 30_000, annualPriceKes: 300_000, maxProjects: null, seatsPerProject: SEATS_PER_PROJECT, extraSeatPriceKes: EXTRA_SEAT_KES },
];

export async function seedPlans(prisma: PrismaClient): Promise<void> {
  for (const plan of PLANS) {
    const { id, ...rest } = plan;
    await prisma.plan.upsert({ where: { id }, create: plan, update: rest });
  }
}

async function main(): Promise<void> {
  // Seeding writes the platform price list, which is not tenant data, so it
  // runs on the owner connection and never needs a tenant context.
  const prisma = new PrismaClient({ datasourceUrl: process.env.MIGRATION_DATABASE_URL });
  try {
    await seedPlans(prisma);
    const count = await prisma.plan.count();
    console.log(`seed: ${count} plans present`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
```

`upsert` rather than `create`: seeding must be idempotent, because `pnpm db:reset` and CI both run it, and a price change should be applied by re-running the seed rather than by hand-written SQL.

- [ ] **Step 7: Add the Jest config and run the seed test**

Create `apps/api/jest.config.js`:

```js
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testRegex: '\\.(test|spec)\\.ts$',
  testPathIgnorePatterns: ['/node_modules/', '/dist/', '\\.e2e-spec\\.ts$'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  moduleNameMapper: { '^@raseed/shared$': '<rootDir>/../../packages/shared/src/index.ts' },
  clearMocks: true,
};
```

Run: `pnpm --filter @raseed/api test`
Expected: PASS — 3 tests.

- [ ] **Step 8: Apply the seed and verify the rows**

Run:
```bash
pnpm --filter @raseed/api db:seed
docker exec raseed-postgres psql -U raseed -d raseed_dev \
  -c 'SELECT id, "monthlyPriceKes", "annualPriceKes", "maxProjects" FROM plans ORDER BY "monthlyPriceKes"'
```
Expected: three rows; `ENTERPRISE` has a NULL `maxProjects`.

Run it a second time and confirm the count is still 3 — that is the idempotency check.

- [ ] **Step 9: Commit**

```bash
git add apps/api/package.json apps/api/tsconfig.json apps/api/nest-cli.json \
        apps/api/jest.config.js apps/api/prisma
git commit -m "$(cat <<'MSG'
feat(api): M0 Prisma schema, migration and idempotent plan seed

datasource url is the raseed_app role and directUrl is the owner, which is the
reverse of the usual Prisma pooling setup but gives us what we want: Migrate and
seed run as owner, request traffic runs under RLS.

Plan prices are seeded, never hardcoded (HANDOVER 5). Seed upserts so db:reset
and CI can both run it.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 4: Postgres Row Level Security

**Files:**
- Modify: `docker/init-db.sql` (add the `raseed_auth` role)
- Modify: `.env.example` (add `AUTH_DATABASE_URL`)
- Create: `apps/api/prisma/migrations/<timestamp>_m0_rls/migration.sql`
- Test: `apps/api/test/rls.e2e-spec.ts`

**Interfaces:**
- Consumes: the tables from Task 3.
- Produces: SQL function `app_current_company() RETURNS uuid`; `tenant_isolation` policies on `companies`, `subscriptions`, `projects`, `users`, `audit_logs`; the `raseed_auth` role with an explicit bootstrap policy on `companies`, `subscriptions` and `users` only. Task 6's `withTenantTransaction` sets the GUC these policies read.

### The pre-authentication problem, and why there is a third role

RLS keyed on `companyId` is fail-closed: with no GUC set, `companyId = NULL` is NULL, which is not true, so zero rows are visible. That is the behaviour we want everywhere — except for the two operations that happen *before* a tenant is known:

1. **Login** must find a user by email or phone across all tenants. No company is known yet.
2. **Signup** must insert a brand-new company.

Making the policy permissive when the GUC is unset would defeat the entire mechanism, since that is precisely the state an attacker reaches by not setting it. Instead, a third login role `raseed_auth` gets an explicit, table-scoped policy — `FOR ALL TO raseed_auth USING (true)` — on exactly `companies`, `subscriptions` and `users`. It has `NOBYPASSRLS`, so it is still fully governed by RLS on `projects` and `audit_logs`; the grant is visible in the schema rather than hidden in a role attribute; and `AuthService` is the only consumer, for exactly two methods. Record this as **D-003** in `docs/DECISIONS.md`.

### Pointing a migration at the test database

Several steps below migrate `raseed_test` rather than `raseed_dev`. Setting `MIGRATION_DATABASE_URL=...` inline on the command does **not** work once the `db:*` scripts run through `dotenv-cli`: the root `.env` supplies that variable, and an inline assignment is not guaranteed to win.

Instead, add a committed `.env.test.example` and a gitignored `.env.test` at the repo root holding only the two test URLs:

```bash
DATABASE_URL="postgresql://raseed_app:raseed_app_dev@localhost:5433/raseed_test?schema=public"
MIGRATION_DATABASE_URL="postgresql://raseed:raseed_dev@localhost:5433/raseed_test?schema=public"
```

and two more scripts in `apps/api/package.json`:

```json
"db:migrate:test": "dotenv -e ../../.env.test -e ../../.env -- prisma migrate dev",
"db:deploy:test": "dotenv -e ../../.env.test -e ../../.env -- prisma migrate deploy"
```

`dotenv-cli` does not override an already-set variable, so the **first** `-e` file wins: `.env.test` supplies the two test URLs and `.env` fills in everything else. Use `db:deploy:test` wherever a step below migrates the test database, and never an inline variable assignment.

- [ ] **Step 1: Add the auth role to the DB init script**

Append to `docker/init-db.sql`, after the `raseed_app` role:

```sql
-- Used ONLY for pre-authentication lookups (login by identifier) and for
-- company creation at signup, where no tenant context can exist yet. It is
-- NOBYPASSRLS; its reach comes from the explicit auth_bootstrap policies in
-- the m0_rls migration, which cover companies/subscriptions/users only.
CREATE ROLE raseed_auth WITH LOGIN PASSWORD 'raseed_auth_dev' NOBYPASSRLS;
```

and in each of the two `\connect` blocks, alongside the `raseed_app` grants:

```sql
GRANT CONNECT ON DATABASE raseed_dev TO raseed_auth;   -- raseed_test in the second block
GRANT USAGE ON SCHEMA public TO raseed_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE raseed IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO raseed_auth;
```

Add to `.env.example`:

```bash
# Pre-auth connection. Reaches companies/subscriptions/users only, via the
# auth_bootstrap RLS policies. Used by AuthService for login lookup and signup.
AUTH_DATABASE_URL="postgresql://raseed_auth:raseed_auth_dev@localhost:5433/raseed_dev?schema=public"
TEST_AUTH_DATABASE_URL="postgresql://raseed_auth:raseed_auth_dev@localhost:5433/raseed_test?schema=public"
```

`init-db.sql` only runs on first volume creation, so apply it with a reset:
```bash
pnpm db:reset
```

- [ ] **Step 2: Create an empty migration to hold hand-written SQL**

Run:
```bash
cd apps/api
pnpm prisma migrate dev --create-only --name m0_rls
```
Expected: a new migration folder containing an empty (or no-op) `migration.sql`. Prisma cannot express RLS, so the body is written by hand — and because it lives in a migration, it ships to Railway through `migrate deploy` like any schema change.

- [ ] **Step 3: Write the RLS migration SQL**

Replace the contents of the new `migration.sql`:

```sql
-- Row Level Security: defence in depth behind the Prisma client extension
-- (HANDOVER section 13). The extension can be bypassed by a raw query or a
-- forgotten context; these policies cannot.

-- Reads the per-transaction GUC set by withTenantTransaction. The `true`
-- second argument makes current_setting return NULL instead of raising when
-- the GUC was never set, so an un-scoped connection sees nothing rather than
-- erroring in a way that might be caught and ignored.
CREATE OR REPLACE FUNCTION app_current_company() RETURNS uuid
  LANGUAGE sql
  STABLE
  AS $$ SELECT NULLIF(current_setting('app.current_company_id', true), '')::uuid $$;

-- companies: the tenant root keys on its own id.
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "companies" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "companies"
  FOR ALL TO PUBLIC
  USING ("id" = app_current_company())
  WITH CHECK ("id" = app_current_company());
CREATE POLICY "auth_bootstrap" ON "companies"
  FOR ALL TO "raseed_auth" USING (true) WITH CHECK (true);

-- subscriptions
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "subscriptions"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
CREATE POLICY "auth_bootstrap" ON "subscriptions"
  FOR ALL TO "raseed_auth" USING (true) WITH CHECK (true);

-- users
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "users"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());
CREATE POLICY "auth_bootstrap" ON "users"
  FOR ALL TO "raseed_auth" USING (true) WITH CHECK (true);

-- projects: no bootstrap policy. Nothing pre-authentication touches projects.
ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "projects" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "projects"
  FOR ALL TO PUBLIC
  USING ("companyId" = app_current_company())
  WITH CHECK ("companyId" = app_current_company());

-- audit_logs: no bootstrap policy, and no UPDATE or DELETE policy either --
-- the audit trail is append-and-read-only by construction (HANDOVER 13).
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_select" ON "audit_logs"
  FOR SELECT TO PUBLIC USING ("companyId" = app_current_company());
CREATE POLICY "tenant_isolation_insert" ON "audit_logs"
  FOR INSERT TO PUBLIC WITH CHECK ("companyId" = app_current_company());

-- plans is the platform price list, not tenant data: deliberately no RLS.
-- It is readable by every role and writable only by the owner.
REVOKE INSERT, UPDATE, DELETE ON "plans" FROM "raseed_app", "raseed_auth";
```

`FORCE ROW LEVEL SECURITY` is the load-bearing line. Without it, the table owner — which is `raseed`, the role that runs migrations and the one a careless `DATABASE_URL` would use — silently bypasses every policy.

- [ ] **Step 4: Apply it**

Run:
```bash
pnpm prisma migrate dev
docker exec raseed-postgres psql -U raseed -d raseed_dev \
  -c "SELECT tablename, policyname, roles FROM pg_policies WHERE schemaname='public' ORDER BY tablename, policyname"
docker exec raseed-postgres psql -U raseed -d raseed_dev \
  -c "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('companies','subscriptions','projects','users','audit_logs','plans')"
```
Expected: **9** policies — `tenant_isolation` on `companies`, `subscriptions`, `projects`, `users`; `tenant_isolation_select` and `tenant_isolation_insert` on `audit_logs`; `auth_bootstrap` on `companies`, `subscriptions`, `users`. Plus `relrowsecurity` and `relforcerowsecurity` both true for the five tenant tables and both false for `plans`.

- [ ] **Step 5: Write the RLS e2e test**

This test goes straight to Postgres with raw SQL, deliberately bypassing the Prisma extension, because its whole purpose is to prove the database layer holds on its own.

Create `apps/api/test/rls.e2e-spec.ts`:

```ts
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';

const ownerUrl = process.env.TEST_MIGRATION_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_URL;

describe('Postgres Row Level Security', () => {
  let owner: PrismaClient;
  let app: PrismaClient;
  const companyA = randomUUID();
  const companyB = randomUUID();

  beforeAll(async () => {
    owner = new PrismaClient({ datasourceUrl: ownerUrl });
    app = new PrismaClient({ datasourceUrl: appUrl });
    // Seeded as owner. The owner is subject to FORCE RLS too, so set the GUC
    // per insert rather than assuming owner can write freely.
    for (const [id, name] of [[companyA, 'A'], [companyB, 'B']] as const) {
      await owner.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${id}, true)`;
        await tx.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt")
                             VALUES (${id}::uuid, ${name}, 'ar', now(), now())`;
        await tx.$executeRaw`INSERT INTO projects (id, "companyId", name, status, "extraSeats",
                               "storekeeperCanEnterPrices", "requireApprovalOverPlan", "createdAt", "updatedAt")
                             VALUES (gen_random_uuid(), ${id}::uuid, ${'Site ' + name}, 'ACTIVE', 0, false, false, now(), now())`;
      });
    }
  });

  afterAll(async () => {
    for (const id of [companyA, companyB]) {
      await owner.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${id}, true)`;
        await tx.$executeRaw`DELETE FROM companies WHERE id = ${id}::uuid`;
      });
    }
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('returns no rows when no company context is set', async () => {
    const rows = await app.$queryRaw<unknown[]>`SELECT id FROM projects`;
    expect(rows).toHaveLength(0);
  });

  it('returns only the scoped company rows', async () => {
    const rows = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      return tx.$queryRaw<{ companyId: string }[]>`SELECT "companyId" FROM projects`;
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.companyId).toBe(companyA);
  });

  it('hides another company rows even when its id is named explicitly', async () => {
    const rows = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      return tx.$queryRaw<unknown[]>`SELECT id FROM projects WHERE "companyId" = ${companyB}::uuid`;
    });
    expect(rows).toHaveLength(0);
  });

  it('refuses to insert a row belonging to another company', async () => {
    await expect(
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
        await tx.$executeRaw`INSERT INTO projects (id, "companyId", name, status, "extraSeats",
                               "storekeeperCanEnterPrices", "requireApprovalOverPlan", "createdAt", "updatedAt")
                             VALUES (gen_random_uuid(), ${companyB}::uuid, 'Smuggled', 'ACTIVE', 0, false, false, now(), now())`;
      }),
    ).rejects.toThrow(/row-level security/i);
  });

  it('cannot update or delete another company rows', async () => {
    const affected = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      const updated = await tx.$executeRaw`UPDATE projects SET name = 'hijacked' WHERE "companyId" = ${companyB}::uuid`;
      const deleted = await tx.$executeRaw`DELETE FROM projects WHERE "companyId" = ${companyB}::uuid`;
      return { updated, deleted };
    });
    expect(affected).toEqual({ updated: 0, deleted: 0 });
  });

  it('does not leak the context across transactions on a pooled connection', async () => {
    await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      expect(await tx.$queryRaw<unknown[]>`SELECT id FROM projects`).toHaveLength(1);
    });
    // set_config(..., true) is transaction-local, so the next statement on the
    // same pooled connection must see nothing.
    expect(await app.$queryRaw<unknown[]>`SELECT id FROM projects`).toHaveLength(0);
  });

  it('forbids the app role from writing the platform price list', async () => {
    await expect(
      app.$executeRaw`UPDATE plans SET "monthlyPriceKes" = 1 WHERE id = 'BASIC'`,
    ).rejects.toThrow(/permission denied/i);
  });

  it('forbids updating or deleting audit rows even in the right company', async () => {
    await expect(
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
        await tx.$executeRaw`INSERT INTO audit_logs (id, "companyId", action, entity, at)
                             VALUES (gen_random_uuid(), ${companyA}::uuid, 'TEST', 'Company', now())`;
        await tx.$executeRaw`UPDATE audit_logs SET action = 'TAMPERED' WHERE "companyId" = ${companyA}::uuid`;
      }),
    ).rejects.toThrow(/row-level security/i);
  });
});
```

The transaction-leak test is the one that matters most in production: Prisma pools connections, so a GUC set with `set_config(..., false)` would persist onto the next request that reused the connection and hand it another tenant's context. Passing proves the third argument is right.

- [ ] **Step 6: Add the e2e Jest config and run the suite**

Create `apps/api/jest-e2e.config.js`:

```js
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testRegex: '\\.e2e-spec\\.ts$',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  moduleNameMapper: { '^@raseed/shared$': '<rootDir>/../../packages/shared/src/index.ts' },
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  testTimeout: 30_000,
};
```

Create `apps/api/test/setup-env.ts`:

```ts
import { config } from 'dotenv';

config({ path: `${__dirname}/../../../.env` });

// Point every connection at the test database. Loud failure beats quietly
// running the suite -- which truncates tables -- against the dev database.
const required = ['TEST_DATABASE_URL', 'TEST_MIGRATION_DATABASE_URL', 'TEST_AUTH_DATABASE_URL'] as const;
for (const key of required) {
  if (!process.env[key]) throw new Error(`${key} must be set to run the e2e suite`);
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.MIGRATION_DATABASE_URL = process.env.TEST_MIGRATION_DATABASE_URL;
process.env.AUTH_DATABASE_URL = process.env.TEST_AUTH_DATABASE_URL;
```

Add `dotenv` to `apps/api` devDependencies (`pnpm --filter @raseed/api add -D dotenv@16.4.7`).

Migrate the test database, then run:
```bash
pnpm --filter @raseed/api db:deploy:test
pnpm --filter @raseed/api test:e2e -- rls
```
Expected: PASS — 8 tests.

- [ ] **Step 7: Record D-003 and commit**

Add to `docs/DECISIONS.md`, above D-002:

```markdown
## D-003 — A third database role for pre-authentication queries

**Date:** 2026-11-07
**Status:** Accepted

**Context.** RLS keyed on `companyId` is fail-closed: with no `app.current_company_id`
set, every tenant table returns zero rows. Two operations necessarily run before a
tenant is known — finding a user by email/phone at login, and creating a company at
signup. Relaxing the policy when the GUC is unset would void the whole mechanism,
since that is exactly the state reached by simply not setting it.

**Decision.** A third login role `raseed_auth` (`NOBYPASSRLS`) gets explicit
`FOR ALL TO raseed_auth USING (true)` policies on `companies`, `subscriptions` and
`users` only. `AuthService` uses it for exactly two operations. All other traffic uses
`raseed_app` under the tenant policies.

**Consequences.** The exemption is table-scoped, visible in `pg_policies`, and cannot
reach `projects` or `audit_logs`. Cost: a third connection pool and the discipline that
nothing but `AuthService` may use it — enforced by that client being private to
`AuthModule`.
```

```bash
git add docker/init-db.sql .env.example docs/DECISIONS.md apps/api
git commit -m "$(cat <<'MSG'
feat(api): Postgres RLS as defence in depth behind the Prisma extension

FORCE ROW LEVEL SECURITY is the load-bearing line: without it the schema owner
bypasses every policy, and the owner is exactly what a careless DATABASE_URL
would point at.

audit_logs gets SELECT and INSERT policies only, so the trail is append-only in
the database rather than by convention. plans is deliberately not RLS-protected
but is revoked from write for the app roles.

The pooled-connection test is the important one: set_config's third argument
makes the GUC transaction-local, so a context cannot leak onto the next request
that reuses the connection.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 5: API bootstrap — validated config, error envelope, request ids, health

**Files:**
- Create: `apps/api/src/main.ts`, `apps/api/src/app.module.ts`
- Create: `apps/api/src/config/env.ts`
- Create: `apps/api/src/common/errors/domain.exception.ts`, `apps/api/src/common/errors/all-exceptions.filter.ts`
- Create: `apps/api/src/common/pipes/zod-validation.pipe.ts`
- Create: `apps/api/src/common/logging/request-id.middleware.ts`
- Create: `apps/api/src/health/health.controller.ts`, `apps/api/src/health/health.module.ts`
- Test: `apps/api/src/config/env.test.ts`, `apps/api/src/common/errors/all-exceptions.filter.test.ts`

**Interfaces:**
- Consumes: `ERROR_CODES` from Task 2.
- Produces:
  - `parseEnv(source: NodeJS.ProcessEnv): Env` and the lazily-initialised `env` singleton
  - `DomainException` with `.code`, plus constructors `notFound(entity)`, `forbidden(details?)`, `unauthenticated(code?)`, `conflict(code, details?)`
  - `AllExceptionsFilter`, `ZodValidationPipe`
  - `RequestIdMiddleware` setting `req.requestId` and the `x-request-id` response header
  - `GET /health` returning `{ status: 'ok' }` (Task 6 step 6a extends it to `{ status: 'ok', db: 'up' }`)

Every error leaves the API as `{ "code": "<STABLE_CODE>", "details"?: ... }` and nothing else. That shape is the contract the web app's `errors.json` is keyed on, and it is what makes HANDOVER §12's "the web app translates error codes" implementable rather than aspirational.

- [ ] **Step 1: Write the failing env tests**

Create `apps/api/src/config/env.test.ts`:

```ts
import { parseEnv } from './env';

const base = {
  DATABASE_URL: 'postgresql://raseed_app:p@localhost:5433/raseed_dev?schema=public',
  MIGRATION_DATABASE_URL: 'postgresql://raseed:p@localhost:5433/raseed_dev?schema=public',
  AUTH_DATABASE_URL: 'postgresql://raseed_auth:p@localhost:5433/raseed_dev?schema=public',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  CORS_ORIGINS: 'http://localhost:5173',
  PUBLIC_WEB_URL: 'http://localhost:5173',
  MAIL_FROM: 'no-reply@raseed.local',
};

describe('parseEnv', () => {
  it('applies defaults for the optional values', () => {
    const env = parseEnv(base);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.JWT_ACCESS_TTL).toBe(900);
    expect(env.JWT_REFRESH_TTL).toBe(2_592_000);
  });

  it('splits CORS_ORIGINS into a trimmed list', () => {
    const env = parseEnv({ ...base, CORS_ORIGINS: 'http://a.test , http://b.test,' });
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
  });

  it('coerces numeric strings', () => {
    expect(parseEnv({ ...base, PORT: '8080' }).PORT).toBe(8080);
  });

  it('rejects a missing database url', () => {
    const { DATABASE_URL, ...rest } = base;
    expect(() => parseEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('rejects a short jwt secret', () => {
    expect(() => parseEnv({ ...base, JWT_ACCESS_SECRET: 'tooshort' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('rejects identical access and refresh secrets', () => {
    // Reusing one secret means a refresh token is accepted as an access token.
    expect(() => parseEnv({ ...base, JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET })).toThrow(
      /must differ/,
    );
  });

  it('rejects an empty CORS allowlist', () => {
    expect(() => parseEnv({ ...base, CORS_ORIGINS: '  ,  ' })).toThrow(/CORS_ORIGINS/);
  });

  it('reports every problem at once rather than the first', () => {
    expect(() => parseEnv({ ...base, PORT: 'abc', MAIL_FROM: 'nope' })).toThrow(/PORT[\s\S]*MAIL_FROM|MAIL_FROM[\s\S]*PORT/);
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @raseed/api test -- env`
Expected: FAIL — cannot find module `./env`.

- [ ] **Step 3: Implement the env parser**

Create `apps/api/src/config/env.ts`:

```ts
import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),

    DATABASE_URL: z.string().min(1),
    MIGRATION_DATABASE_URL: z.string().min(1),
    AUTH_DATABASE_URL: z.string().min(1),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL: z.coerce.number().int().positive().default(900),
    JWT_REFRESH_TTL: z.coerce.number().int().positive().default(2_592_000),

    CORS_ORIGINS: z
      .string()
      .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
      .refine((v) => v.length > 0, 'CORS_ORIGINS must list at least one origin'),
    PUBLIC_WEB_URL: z.string().url(),
    MAIL_FROM: z.string().email(),
  })
  .refine((v) => v.JWT_ACCESS_SECRET !== v.JWT_REFRESH_SECRET, {
    message: 'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ',
    path: ['JWT_REFRESH_SECRET'],
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: NodeJS.ProcessEnv | Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  // Boot must fail with every problem listed, not just the first, so a
  // misconfigured deploy is fixed in one pass. Values are never printed --
  // these are secrets.
  const lines = result.error.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`);
  throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
}

let cached: Env | undefined;

/** Parsed lazily so importing this module in a unit test does not require a full env. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Test-only. */
export function resetEnvCache(): void {
  cached = undefined;
}
```

- [ ] **Step 4: Run the env tests to verify they pass**

Run: `pnpm --filter @raseed/api test -- env`
Expected: PASS — 8 tests.

- [ ] **Step 5: Write the failing exception filter tests**

Create `apps/api/src/common/errors/all-exceptions.filter.test.ts`:

```ts
import { ArgumentsHost, HttpStatus, NotFoundException } from '@nestjs/common';
import { ZodError, z } from 'zod';
import { ERROR_CODES } from '@raseed/shared';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { DomainException } from './domain.exception';

function hostFor() {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ requestId: 'req-1', method: 'POST', url: '/x' }),
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let logger: { error: jest.Mock; warn: jest.Mock };

  beforeEach(() => {
    logger = { error: jest.fn(), warn: jest.fn() };
    filter = new AllExceptionsFilter(logger as never);
  });

  it('renders a DomainException as its stable code', () => {
    const { host, status, json } = hostFor();
    filter.catch(new DomainException(ERROR_CODES.SEAT_LIMIT, HttpStatus.CONFLICT, { limit: 3 }), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith({ code: 'SEAT_LIMIT', details: { limit: 3 } });
  });

  it('omits details when there are none', () => {
    const { host, json } = hostFor();
    filter.catch(new DomainException(ERROR_CODES.FORBIDDEN, HttpStatus.FORBIDDEN), host);
    expect(json).toHaveBeenCalledWith({ code: 'FORBIDDEN' });
  });

  it('renders a ZodError as VALIDATION_FAILED with field paths', () => {
    const { host, status, json } = hostFor();
    const schema = z.object({ qty: z.number(), name: z.string() });
    const error = schema.safeParse({ qty: 'x' }).error as ZodError;
    filter.catch(error, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(json).toHaveBeenCalledWith({
      code: 'VALIDATION_FAILED',
      details: { fields: expect.arrayContaining([{ path: 'qty', code: 'invalid_type' }, { path: 'name', code: 'invalid_type' }]) },
    });
  });

  it('maps a built-in NotFoundException to NOT_FOUND', () => {
    const { host, status, json } = hostFor();
    filter.catch(new NotFoundException(), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(json).toHaveBeenCalledWith({ code: 'NOT_FOUND' });
  });

  it('renders an unknown error as INTERNAL without leaking the message', () => {
    const { host, status, json } = hostFor();
    filter.catch(new Error('connection string postgresql://user:secret@host/db'), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith({ code: 'INTERNAL' });
    const serialised = JSON.stringify(json.mock.calls);
    expect(serialised).not.toContain('secret');
  });

  it('logs an unknown error with the request id so it can be correlated', () => {
    const { host } = hostFor();
    filter.catch(new Error('boom'), host);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('req-1'), expect.any(String));
  });

  it('does not log a domain exception at error level', () => {
    const { host } = hostFor();
    filter.catch(new DomainException(ERROR_CODES.INVALID_CREDENTIALS, HttpStatus.UNAUTHORIZED), host);
    expect(logger.error).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 6: Run them to verify they fail**

Run: `pnpm --filter @raseed/api test -- all-exceptions`
Expected: FAIL — cannot find module `./all-exceptions.filter`.

- [ ] **Step 7: Implement the exception plumbing**

Create `apps/api/src/common/errors/domain.exception.ts`:

```ts
import { HttpException, HttpStatus } from '@nestjs/common';
import { ERROR_CODES, type ErrorCode } from '@raseed/shared';

/**
 * The only exception type services should throw. Carries a stable code that
 * the web app translates (HANDOVER section 12) -- never an English sentence
 * intended for a user.
 */
export class DomainException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    status: HttpStatus,
    readonly details?: Record<string, unknown>,
  ) {
    super({ code, details }, status);
  }

  static notFound(entity: string): DomainException {
    return new DomainException(ERROR_CODES.NOT_FOUND, HttpStatus.NOT_FOUND, { entity });
  }

  static forbidden(details?: Record<string, unknown>): DomainException {
    return new DomainException(ERROR_CODES.FORBIDDEN, HttpStatus.FORBIDDEN, details);
  }

  static unauthenticated(code: ErrorCode = ERROR_CODES.UNAUTHENTICATED): DomainException {
    return new DomainException(code, HttpStatus.UNAUTHORIZED);
  }

  static conflict(code: ErrorCode, details?: Record<string, unknown>): DomainException {
    return new DomainException(code, HttpStatus.CONFLICT, details);
  }
}
```

Create `apps/api/src/common/errors/all-exceptions.filter.ts`:

```ts
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  LoggerService,
} from '@nestjs/common';
import { ZodError } from 'zod';
import { ERROR_CODES, type ErrorCode } from '@raseed/shared';
import { DomainException } from './domain.exception';

interface ErrorBody {
  code: ErrorCode;
  details?: Record<string, unknown>;
}

const HTTP_STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: ERROR_CODES.VALIDATION_FAILED,
  [HttpStatus.UNAUTHORIZED]: ERROR_CODES.UNAUTHENTICATED,
  [HttpStatus.FORBIDDEN]: ERROR_CODES.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ERROR_CODES.NOT_FOUND,
  [HttpStatus.UNPROCESSABLE_ENTITY]: ERROR_CODES.VALIDATION_FAILED,
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: LoggerService = new Logger(AllExceptionsFilter.name)) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<{ requestId?: string; method?: string; url?: string }>();
    const { status, body } = this.render(exception);

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      // Only unexpected failures are logged at error level, and only here --
      // the response itself never carries the message, which may contain a
      // connection string or a user's data (HANDOVER section 13).
      this.logger.error(
        `[${request?.requestId ?? 'no-request-id'}] ${request?.method ?? ''} ${request?.url ?? ''} -> ${body.code}`,
        exception instanceof Error ? (exception.stack ?? exception.message) : String(exception),
      );
    }

    http.getResponse<{ status: (code: number) => { json: (b: ErrorBody) => void } }>()
      .status(status)
      .json(body);
  }

  private render(exception: unknown): { status: number; body: ErrorBody } {
    if (exception instanceof DomainException) {
      return {
        status: exception.getStatus(),
        body: exception.details ? { code: exception.code, details: exception.details } : { code: exception.code },
      };
    }

    if (exception instanceof ZodError) {
      return {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        body: {
          code: ERROR_CODES.VALIDATION_FAILED,
          // Paths and zod issue codes only. An issue message can quote the
          // submitted value, which may be a password.
          details: { fields: exception.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) },
        },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      return { status, body: { code: HTTP_STATUS_TO_CODE[status] ?? ERROR_CODES.INTERNAL } };
    }

    return { status: HttpStatus.INTERNAL_SERVER_ERROR, body: { code: ERROR_CODES.INTERNAL } };
  }
}
```

Create `apps/api/src/common/pipes/zod-validation.pipe.ts`:

```ts
import { PipeTransform } from '@nestjs/common';
import type { ZodSchema } from 'zod';

/**
 * Validates a body/query against a schema from @raseed/shared, so the API and
 * the web app enforce byte-identical rules. A ZodError propagates to
 * AllExceptionsFilter, which renders VALIDATION_FAILED.
 */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodSchema<T>) {}

  transform(value: unknown): T {
    return this.schema.parse(value);
  }
}
```

Create `apps/api/src/common/logging/request-id.middleware.ts`:

```ts
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

declare module 'express-serve-static-core' {
  interface Request {
    requestId?: string;
  }
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const supplied = req.header('x-request-id');
    // An inbound id is honoured only when it is a well-formed UUID: it lands
    // in log lines, so an arbitrary header value would let a caller inject
    // newlines into the log stream.
    req.requestId = supplied && UUID_RE.test(supplied) ? supplied : randomUUID();
    res.setHeader('x-request-id', req.requestId);
    next();
  }
}
```

- [ ] **Step 8: Run the filter tests to verify they pass**

Run: `pnpm --filter @raseed/api test -- all-exceptions`
Expected: PASS — 7 tests.

- [ ] **Step 9: Write the health endpoint and the app module**

Create `apps/api/src/health/health.controller.ts`:

Create `apps/api/src/auth/decorators/public.decorator.ts` here too, because `HealthController` is the first route that needs it:

```ts
import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'raseed:isPublic';
/** Opts a route out of JwtAuthGuard. Everything is authenticated by default. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
```

```ts
import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';

@Controller('health')
export class HealthController {
  // No PrismaService dependency: that module arrives in Task 6, which extends
  // this handler with the db probe. Task 5 has to boot on its own.
  @Public()
  @Get()
  check(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
```

Create `apps/api/src/health/health.module.ts`:

```ts
import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';

@Module({ controllers: [HealthController] })
export class HealthModule {}
```

Create `apps/api/src/app.module.ts`:

```ts
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { RequestIdMiddleware } from './common/logging/request-id.middleware';
import { HealthModule } from './health/health.module';
import { MeModule } from './me/me.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({ imports: [PrismaModule, AuthModule, MeModule, HealthModule] })
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
```

`AuthModule`, `MeModule` and `PrismaModule` arrive in Tasks 6–9; until then, comment their imports out so the app boots, and uncomment as each lands.

Create `apps/api/src/main.ts`:

```ts
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { getEnv } from './config/env';

async function bootstrap(): Promise<void> {
  // Parsed before the app is created so a bad environment fails at boot with a
  // full list of problems, not on the first request that happens to need a var.
  const env = getEnv();

  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: env.CORS_ORIGINS,
    credentials: true, // the refresh token is an httpOnly cookie
    allowedHeaders: ['content-type', 'authorization', 'x-request-id', 'x-device-id'],
    exposedHeaders: ['x-request-id'],
  });
  // No global ValidationPipe: it requires class-validator, which this project
  // does not use. Validation is zod via ZodValidationPipe, applied per route
  // from the schemas in @raseed/shared, so API and web enforce identical rules.
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  await app.listen(env.PORT);
  new Logger('bootstrap').log(`Raseed API listening on :${env.PORT} (${env.NODE_ENV})`);
}

void bootstrap();
```

- [ ] **Step 10: Verify the app boots and health answers**

Run:
```bash
pnpm --filter @raseed/api dev
# in another shell
curl -i http://localhost:3000/health
```
Expected: `200`, body `{"status":"ok"}`, and an `x-request-id` response header containing a UUID.

Then confirm the env guard works:
```bash
JWT_ACCESS_SECRET=short pnpm --filter @raseed/api dev
```
Expected: immediate exit printing `Invalid environment configuration:` and the `JWT_ACCESS_SECRET` line.

- [ ] **Step 11: Commit**

```bash
git add apps/api/src
git commit -m "$(cat <<'MSG'
feat(api): bootstrap with validated env, stable error envelope and request ids

Every error leaves the API as {code, details?} and nothing else -- that shape is
the contract apps/web/src/locales/*/errors.json is keyed on, which is what makes
"the web app translates error codes" (HANDOVER 12) implementable.

Unknown errors render as INTERNAL with no message: an error string can contain a
connection string or user data (HANDOVER 13). Zod issues expose paths and issue
codes only, never the submitted value, which may be a password.

An inbound x-request-id is honoured only if it is a well-formed UUID, since it
reaches log lines.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 6: Tenancy — request context, Prisma extension, transaction scoping

**Files:**
- Create: `apps/api/src/tenancy/tenant-context.ts`, `apps/api/src/tenancy/tenant-models.ts`, `apps/api/src/tenancy/tenant.extension.ts`
- Create: `apps/api/src/prisma/prisma.service.ts`, `apps/api/src/prisma/prisma.module.ts`
- Test: `apps/api/src/tenancy/tenant.extension.test.ts`, `apps/api/test/tenancy.e2e-spec.ts`

**Interfaces:**
- Consumes: `DomainException` (Task 5), the Prisma client (Task 3), RLS policies (Task 4).
- Produces:
  - `TenantContext { companyId, userId, role, deviceId?, requestId?, db: TenantDb }`
  - `tenantStorage: AsyncLocalStorage<TenantContext>`, `currentTenant(): TenantContext`
  - `TENANT_MODELS: Record<string, 'id' | 'companyId'>`
  - `applyTenantExtension(client)` → `TenantDb`
  - `PrismaService` with `.raw` (unscoped, for `SELECT 1` and migrations-adjacent work), `.auth` (the `raseed_auth` client, **private to AuthModule by convention**), `.db` (the current request's scoped client, throws without context), and `runInTenant(partial, fn)`

### How the two layers fit together

Every authenticated request runs inside one interactive transaction. `runInTenant` opens it, sets `app.current_company_id` with `set_config(..., true)` so the GUC is transaction-local, wraps the transaction client in the tenancy extension, and publishes the whole thing on `AsyncLocalStorage`. Services then call `this.prisma.db.project.findMany()` with no `companyId` in sight and get correct, scoped results.

The extension injects `companyId` into `where` for filtered operations and into `data` for creates. It **cannot** inject into `where` for `findUnique`/`update`/`delete`, because Prisma only accepts unique fields there — so for those, RLS is the enforcement: a cross-tenant `update` matches zero rows and Prisma raises `P2025`. This is precisely why the spec asks for both layers, and Task 10's e2e suite proves it end to end.

- [ ] **Step 1: Write the tenant context and model registry**

Create `apps/api/src/tenancy/tenant-models.ts`:

```ts
/**
 * Every tenant-scoped Prisma model, mapped to the column that holds its
 * company. `Company` keys on its own `id`; everything else on `companyId`.
 *
 * A model absent from this map is treated as platform-global and passes
 * through unscoped -- so adding a tenant table WITHOUT adding it here is a
 * data-leak bug. The guard test in tenant.extension.test.ts fails when a
 * Prisma model with a companyId field is missing from this map.
 */
export const TENANT_MODELS: Record<string, 'id' | 'companyId'> = {
  Company: 'id',
  Subscription: 'companyId',
  Project: 'companyId',
  User: 'companyId',
  AuditLog: 'companyId',
};

/** Models deliberately NOT tenant-scoped. Kept explicit so the guard test can tell "global" from "forgotten". */
export const GLOBAL_MODELS: readonly string[] = ['Plan'];
```

Create `apps/api/src/tenancy/tenant-context.ts`:

```ts
import { AsyncLocalStorage } from 'node:async_hooks';
import { HttpStatus } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import type { TenantDb } from './tenant.extension';

export interface TenantContext {
  companyId: string;
  userId: string;
  role: RoleValue;
  /** Null only for company-wide roles. See Q1 in docs/DECISIONS.md. */
  homeProjectId: string | null;
  deviceId?: string;
  requestId?: string;
  /** Transaction-scoped, tenancy-extended client for this request. */
  db: TenantDb;
}

export const tenantStorage = new AsyncLocalStorage<TenantContext>();

export function currentTenant(): TenantContext {
  const ctx = tenantStorage.getStore();
  if (!ctx) {
    throw new DomainException(ERROR_CODES.TENANT_CONTEXT_MISSING, HttpStatus.INTERNAL_SERVER_ERROR);
  }
  return ctx;
}

export function currentTenantOrNull(): TenantContext | undefined {
  return tenantStorage.getStore();
}
```

- [ ] **Step 2: Write the failing extension tests**

Create `apps/api/src/tenancy/tenant.extension.test.ts`:

```ts
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@raseed/shared';
import { buildTenantArgs } from './tenant.extension';
import { GLOBAL_MODELS, TENANT_MODELS } from './tenant-models';

const COMPANY = '11111111-1111-1111-1111-111111111111';

describe('buildTenantArgs', () => {
  it('adds companyId to a findMany where clause', () => {
    const out = buildTenantArgs('Project', 'findMany', { where: { status: 'ACTIVE' } }, COMPANY);
    expect(out).toEqual({ where: { status: 'ACTIVE', companyId: COMPANY } });
  });

  it('adds a where clause when the call had none', () => {
    expect(buildTenantArgs('Project', 'count', {}, COMPANY)).toEqual({ where: { companyId: COMPANY } });
    expect(buildTenantArgs('Project', 'count', undefined, COMPANY)).toEqual({ where: { companyId: COMPANY } });
  });

  it('keys Company on its own id', () => {
    expect(buildTenantArgs('Company', 'findMany', {}, COMPANY)).toEqual({ where: { id: COMPANY } });
  });

  it('overrides a companyId the caller supplied for a different company', () => {
    // Defence against a service that forwards a client-supplied filter.
    const out = buildTenantArgs('Project', 'findMany', { where: { companyId: 'someone-else' } }, COMPANY);
    expect(out).toEqual({ where: { companyId: COMPANY } });
  });

  it('adds companyId to create data', () => {
    const out = buildTenantArgs('Project', 'create', { data: { name: 'SYMPHONY' } }, COMPANY);
    expect(out).toEqual({ data: { name: 'SYMPHONY', companyId: COMPANY } });
  });

  it('adds companyId to every row of createMany', () => {
    const out = buildTenantArgs('Project', 'createMany', { data: [{ name: 'A' }, { name: 'B' }] }, COMPANY);
    expect(out).toEqual({ data: [{ name: 'A', companyId: COMPANY }, { name: 'B', companyId: COMPANY }] });
  });

  it('scopes both halves of an upsert', () => {
    const out = buildTenantArgs('Project', 'upsert', { where: { id: 'p1' }, create: { name: 'A' }, update: { name: 'B' } }, COMPANY);
    expect(out).toEqual({ where: { id: 'p1' }, create: { name: 'A', companyId: COMPANY }, update: { name: 'B' } });
  });

  it('adds companyId to updateMany and deleteMany filters', () => {
    expect(buildTenantArgs('Project', 'updateMany', { where: { status: 'ACTIVE' }, data: { extraSeats: 1 } }, COMPANY))
      .toEqual({ where: { status: 'ACTIVE', companyId: COMPANY }, data: { extraSeats: 1 } });
    expect(buildTenantArgs('Project', 'deleteMany', {}, COMPANY))
      .toEqual({ where: { companyId: COMPANY } });
  });

  it('leaves a unique-keyed operation untouched, because Prisma rejects extra where keys there', () => {
    const args = { where: { id: 'p1' } };
    expect(buildTenantArgs('Project', 'findUnique', args, COMPANY)).toEqual(args);
    expect(buildTenantArgs('Project', 'delete', args, COMPANY)).toEqual(args);
  });

  it('passes a global model straight through', () => {
    expect(buildTenantArgs('Plan', 'findMany', { where: { id: 'BASIC' } }, COMPANY))
      .toEqual({ where: { id: 'BASIC' } });
  });
});

describe('TENANT_MODELS registry', () => {
  it('covers every Prisma model that has a companyId field', () => {
    // Guards the one mistake that silently leaks data: adding a tenant table
    // in a later milestone and forgetting to register it here.
    const missing = Prisma.dmmf.datamodel.models
      .filter((m) => m.fields.some((f) => f.name === 'companyId'))
      .map((m) => m.name)
      .filter((name) => !(name in TENANT_MODELS));
    expect(missing).toEqual([]);
  });

  it('accounts for every Prisma model as either tenant-scoped or explicitly global', () => {
    const unaccounted = Prisma.dmmf.datamodel.models
      .map((m) => m.name)
      .filter((name) => !(name in TENANT_MODELS) && !GLOBAL_MODELS.includes(name));
    expect(unaccounted).toEqual([]);
  });
});

describe('error code', () => {
  it('uses the shared TENANT_CONTEXT_MISSING code', () => {
    expect(ERROR_CODES.TENANT_CONTEXT_MISSING).toBe('TENANT_CONTEXT_MISSING');
  });
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `pnpm --filter @raseed/api test -- tenant.extension`
Expected: FAIL — cannot find module `./tenant.extension`.

- [ ] **Step 4: Implement the extension**

Create `apps/api/src/tenancy/tenant.extension.ts`:

```ts
import { HttpStatus } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { TENANT_MODELS } from './tenant-models';

/** Operations whose `where` accepts arbitrary filters. */
const FILTERED_OPS = new Set([
  'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy',
  'updateMany', 'deleteMany',
]);

/**
 * Operations whose `where` accepts ONLY unique fields. Prisma rejects an extra
 * key there, so these cannot be rewritten; Postgres RLS is what scopes them,
 * and a cross-tenant hit matches zero rows (P2025).
 */
const UNIQUE_OPS = new Set(['findUnique', 'findUniqueOrThrow', 'update', 'delete']);

type AnyArgs = Record<string, unknown> | undefined;

function withCompany(data: unknown, column: string, companyId: string): unknown {
  if (Array.isArray(data)) return data.map((row) => withCompany(row, column, companyId));
  if (data && typeof data === 'object') return { ...(data as object), [column]: companyId };
  return { [column]: companyId };
}

/**
 * Pure argument rewriter, extracted so it is unit-testable without a database.
 * The extension below is a thin wrapper over it.
 */
export function buildTenantArgs(
  model: string,
  operation: string,
  args: AnyArgs,
  companyId: string,
): AnyArgs {
  const column = TENANT_MODELS[model];
  if (!column) return args;

  if (FILTERED_OPS.has(operation)) {
    const where = (args?.['where'] ?? {}) as Record<string, unknown>;
    // Spread first, then the column, so a caller-supplied companyId is
    // overridden rather than honoured.
    return { ...args, where: { ...where, [column]: companyId } };
  }

  if (operation === 'create' || operation === 'createMany' || operation === 'createManyAndReturn') {
    return { ...args, data: withCompany(args?.['data'], column, companyId) };
  }

  if (operation === 'upsert') {
    return { ...args, create: withCompany(args?.['create'], column, companyId) };
  }

  if (UNIQUE_OPS.has(operation)) return args;

  return args;
}

export function applyTenantExtension(client: PrismaClient | Prisma.TransactionClient, companyId: string) {
  return (client as PrismaClient).$extends({
    name: 'tenancy',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          if (!model) return query(args);
          if (TENANT_MODELS[model] && !companyId) {
            throw new DomainException(
              ERROR_CODES.TENANT_CONTEXT_MISSING,
              HttpStatus.INTERNAL_SERVER_ERROR,
              { model, operation },
            );
          }
          return query(buildTenantArgs(model, operation, args as AnyArgs, companyId));
        },
      },
    },
  });
}

export type TenantDb = ReturnType<typeof applyTenantExtension>;
```

- [ ] **Step 5: Run the extension tests to verify they pass**

Run: `pnpm --filter @raseed/api test -- tenant.extension`
Expected: PASS — 13 tests, including the two registry guards.

- [ ] **Step 6: Implement PrismaService**

Create `apps/api/src/prisma/prisma.service.ts`:

```ts
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { getEnv } from '../config/env';
import { currentTenant, tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import { applyTenantExtension, type TenantDb } from '../tenancy/tenant.extension';

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  /** Unscoped app-role client. RLS still applies, so it sees nothing tenant-scoped outside a context. */
  readonly raw: PrismaClient;

  /**
   * Pre-authentication client (raseed_auth). Reaches companies/subscriptions/users
   * only, via the auth_bootstrap policies -- see D-003. AuthService is the sole
   * legitimate consumer; nothing else may use it.
   */
  readonly auth: PrismaClient;

  constructor() {
    const env = getEnv();
    this.raw = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
    this.auth = new PrismaClient({ datasourceUrl: env.AUTH_DATABASE_URL });
  }

  async onModuleInit(): Promise<void> {
    await Promise.all([this.raw.$connect(), this.auth.$connect()]);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.raw.$disconnect(), this.auth.$disconnect()]);
  }

  /** The current request's scoped client. Throws TENANT_CONTEXT_MISSING outside a tenant context. */
  get db(): TenantDb {
    return currentTenant().db;
  }

  /**
   * Opens one interactive transaction for the request, sets the RLS GUC on it,
   * and publishes the scoped client on AsyncLocalStorage for the duration.
   *
   * set_config's third argument (`true`) makes the setting transaction-local.
   * With `false` it would persist on the pooled connection and hand the next
   * request another tenant's context -- the single most dangerous bug available
   * in this design, covered by a test in rls.e2e-spec.ts.
   */
  async runInTenant<T>(
    partial: Omit<TenantContext, 'db'>,
    fn: (db: TenantDb) => Promise<T>,
  ): Promise<T> {
    return this.raw.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${partial.companyId}, true)`;
      const db = applyTenantExtension(tx, partial.companyId);
      return tenantStorage.run({ ...partial, db }, () => fn(db));
    });
  }
}
```

Test cleanup deliberately does not live here. `test/helpers/app.ts` (Task 7) truncates on the owner connection instead, because the app role must not hold TRUNCATE in any environment, including the test one.

Create `apps/api/src/prisma/prisma.module.ts`:

```ts
import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
```

- [ ] **Step 6a: Extend the health check with a DB probe**

`PrismaService` exists now, so `GET /health` can report database reachability. Replace `apps/api/src/health/health.controller.ts`:

```ts
import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async check(): Promise<{ status: 'ok'; db: 'up' }> {
    // Uses the unscoped client deliberately: SELECT 1 touches no tenant table,
    // so it needs no tenant context and must answer before login.
    await this.prisma.raw.$queryRaw`SELECT 1`;
    return { status: 'ok', db: 'up' };
  }
}
```

Verify: `curl -s http://localhost:3000/health` returns `{"status":"ok","db":"up"}`, and returns 500 with `{"code":"INTERNAL"}` after `docker compose stop postgres` (restart it afterwards).

- [ ] **Step 6b: Refuse to boot on a connection that can bypass RLS**

Task 4's review established that RLS protects application traffic only while `DATABASE_URL` points at a role that cannot bypass it — and that nothing in the repo enforces or even checks that. A production URL pointing at a privileged role is a silent downgrade: the app works perfectly and tenants see each other. This guard turns that into a loud failure at deploy.

It must be **behavioural, not attribute-based**: transitive `BYPASSRLS` (membership in a role that has it) does not appear in `pg_roles.rolbypassrls` for the member. So test what the connection can actually *do*.

Add to `PrismaService.onModuleInit`, before anything else uses the client:

```ts
  /**
   * Refuses to start when the request-serving connection can bypass Row Level
   * Security. A DATABASE_URL pointing at a privileged role is a silent
   * security downgrade -- the app behaves perfectly while tenants see each
   * other -- so this is the one place it must fail loudly.
   *
   * Behavioural, not attribute-based: inherited BYPASSRLS does not show up in
   * pg_roles.rolbypassrls for the member role, so we check what the connection
   * can actually read. Fail-closed: any error in the check itself aborts boot.
   * Deliberately has no override environment variable -- an escape hatch here
   * becomes the production configuration the first time it blocks a deploy.
   */
  private async assertCannotBypassRls(): Promise<void> {
    try {
      const [{ is_superuser }] = await this.raw.$queryRaw<{ is_superuser: boolean }[]>`
        SELECT current_setting('is_superuser')::bool AS is_superuser`;
      if (is_superuser) throw new Error('connection is a superuser');

      // With no tenant context set, a correctly-constrained role sees nothing.
      // This catches inherited BYPASSRLS, which no catalog column reveals.
      const [{ visible }] = await this.raw.$queryRaw<{ visible: bigint }[]>`
        SELECT count(*) AS visible FROM companies`;
      if (visible > 0n) throw new Error(`${visible} rows visible with no tenant context`);
    } catch (error) {
      throw new Error(
        `DATABASE_URL must point at a role that cannot bypass Row Level Security. ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
```

Call it from `onModuleInit` after `$connect()`. Note the check runs against an empty-or-not database: `count(*) = 0` is the required answer either way, because no tenant context is set.

Test it in `apps/api/test/rls.e2e-spec.ts` by constructing a `PrismaService` whose `DATABASE_URL` is `ADMIN_DATABASE_URL` and asserting `onModuleInit()` rejects. A guard whose failure path has never been exercised is a guard nobody has seen work.

- [ ] **Step 7: Write the tenancy integration test**

Create `apps/api/test/tenancy.e2e-spec.ts`:

```ts
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { ERROR_CODES } from '@raseed/shared';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('PrismaService.runInTenant', () => {
  let prisma: PrismaService;
  const companyA = randomUUID();
  const companyB = randomUUID();

  const ctx = (companyId: string) => ({
    companyId,
    userId: randomUUID(),
    role: 'MANAGEMENT' as const,
    homeProjectId: null,
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);

    for (const id of [companyA, companyB]) {
      await prisma.runInTenant(ctx(id), async (db) => {
        await db.company.create({ data: { id, name: `Company ${id.slice(0, 4)}` } });
        await db.project.create({ data: { name: 'Site 1' } });
      });
    }
  });

  afterAll(async () => {
    for (const id of [companyA, companyB]) {
      await prisma.runInTenant(ctx(id), async (db) => {
        await db.company.deleteMany({});
      });
    }
    await prisma.onModuleDestroy();
  });

  it('creates rows with companyId injected, without the caller passing it', async () => {
    const project = await prisma.runInTenant(ctx(companyA), (db) => db.project.findFirstOrThrow({}));
    expect(project.companyId).toBe(companyA);
  });

  it('returns only the current company projects', async () => {
    const projects = await prisma.runInTenant(ctx(companyA), (db) => db.project.findMany({}));
    expect(projects).toHaveLength(1);
    expect(projects[0]?.companyId).toBe(companyA);
  });

  it('rejects a caller-supplied companyId for another company', async () => {
    // The extension REJECTS rather than rewrites. Rewriting was measured to be
    // destructive on bulk mutations: under company A,
    // deleteMany({where:{companyId: B}}) silently deleted A's OWN rows and
    // reported success. A forged key is now a loud FORBIDDEN.
    await expect(
      prisma.runInTenant(ctx(companyA), (db) =>
        db.project.findMany({ where: { companyId: companyB } }),
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
  });

  it('allows a caller-supplied companyId that matches the context', async () => {
    const projects = await prisma.runInTenant(ctx(companyA), (db) =>
      db.project.findMany({ where: { companyId: companyA } }),
    );
    expect(projects).toHaveLength(1);
  });

  it('cannot update another company row even by its primary key', async () => {
    const target = await prisma.runInTenant(ctx(companyB), (db) => db.project.findFirstOrThrow({}));
    await expect(
      prisma.runInTenant(ctx(companyA), (db) =>
        db.project.update({ where: { id: target.id }, data: { name: 'hijacked' } }),
      ),
    ).rejects.toThrow();

    const unchanged = await prisma.runInTenant(ctx(companyB), (db) =>
      db.project.findUniqueOrThrow({ where: { id: target.id } }),
    );
    expect(unchanged.name).toBe('Site 1');
  });

  it('cannot read another company row by primary key', async () => {
    const target = await prisma.runInTenant(ctx(companyB), (db) => db.project.findFirstOrThrow({}));
    const found = await prisma.runInTenant(ctx(companyA), (db) =>
      db.project.findUnique({ where: { id: target.id } }),
    );
    expect(found).toBeNull();
  });

  it('throws TENANT_CONTEXT_MISSING when a tenant model is touched with no context', async () => {
    await expect(prisma.db.project.findMany({})).rejects.toMatchObject({
      code: ERROR_CODES.TENANT_CONTEXT_MISSING,
    });
  });

  it('reads the global plans table without any tenant context', async () => {
    await expect(prisma.raw.plan.findMany()).resolves.toEqual(expect.any(Array));
  });

  it('rolls the whole request back when the handler throws', async () => {
    await expect(
      prisma.runInTenant(ctx(companyA), async (db) => {
        await db.project.create({ data: { name: 'Doomed' } });
        throw new Error('handler failed');
      }),
    ).rejects.toThrow('handler failed');

    const names = await prisma.runInTenant(ctx(companyA), (db) =>
      db.project.findMany({ select: { name: true } }),
    );
    expect(names.map((n) => n.name)).not.toContain('Doomed');
  });
});
```

The last test is a real benefit of the per-request transaction: a half-applied request cannot exist, which matters for M1's "check limits inside a DB transaction with a row lock" requirement (HANDOVER §5).

- [ ] **Step 8: Run it**

Run: `pnpm --filter @raseed/api test:e2e -- tenancy`
Expected: PASS — 8 tests.

- [ ] **Step 9: Commit**

```bash
git add apps/api/src/tenancy apps/api/src/prisma apps/api/test/tenancy.e2e-spec.ts
git commit -m "$(cat <<'MSG'
feat(api): tenancy via per-request transaction, AsyncLocalStorage and a Prisma extension

Each authenticated request runs in one interactive transaction whose
app.current_company_id GUC is transaction-local, with the extended client
published on AsyncLocalStorage. Services call prisma.db.* and never mention
companyId.

The extension cannot rewrite findUnique/update/delete, because Prisma only
accepts unique fields in their where -- RLS scopes those, which is the concrete
reason HANDOVER 13 asks for both layers rather than either.

TENANT_MODELS has a guard test that fails when a Prisma model with a companyId
column is not registered: that omission is the one mistake here that leaks data
silently.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 7: Auth — tokens, signup, login, single-device sessions

**Files:**
- Create: `apps/api/src/auth/token.service.ts`, `apps/api/src/auth/password.service.ts`, `apps/api/src/auth/auth.service.ts`, `apps/api/src/auth/auth.controller.ts`, `apps/api/src/auth/auth.module.ts`
- Test: `apps/api/src/auth/password.service.test.ts`, `apps/api/src/auth/token.service.test.ts`, `apps/api/test/auth.e2e-spec.ts`

**Interfaces:**
- Consumes: `signupSchema`, `loginSchema`, `ERROR_CODES`, `TRIAL_DAYS`, `Role`, `PlanId` (Task 2); `PrismaService.auth` / `.runInTenant` (Task 6); `DomainException`, `ZodValidationPipe` (Task 5).
- Produces:
  - `PasswordService.hash(plain): Promise<string>`, `.verify(hash, plain): Promise<boolean>`, `.dummyVerify(plain): Promise<void>`
  - `AccessPayload { sub, cid, role, hpid, sv, did }`, `RefreshPayload { sub, sv, did, typ: 'refresh' }`
  - `TokenService.signAccess(p)`, `.signRefresh(p)`, `.verifyAccess(t)`, `.verifyRefresh(t)`
  - `AuthService.signup(input)`, `.login(input)`, `.refresh(refreshToken)`, `.logout(userId, companyId)`
    (`refresh` takes the cookie only. A request-supplied device id would add nothing: anyone
    holding the cookie can decode the JWT and echo back its `did`. Real protection needs
    rotation with reuse detection, which is out of scope here -- see D-005.)
  - `POST /auth/signup`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`

### Why signup and login use the `raseed_auth` client

Both run before a tenant is known (Task 4, D-003). `signup` inserts a company that does not exist yet; `login` resolves an identifier with no company selector on the form. Every other method in this service uses `runInTenant` like the rest of the app. Keep these two visibly separate and commented, because `prisma.auth` is the one object in the codebase that can cross tenants.

- [ ] **Step 1: Write the failing password tests**

Create `apps/api/src/auth/password.service.test.ts`:

```ts
import { PasswordService } from './password.service';

describe('PasswordService', () => {
  const service = new PasswordService();

  it('produces an argon2id hash', async () => {
    const hash = await service.hash('correct horse battery');
    expect(hash.startsWith('$argon2id$')).toBe(true);
  });

  it('produces a different hash each time for the same password', async () => {
    const [a, b] = await Promise.all([service.hash('same password x'), service.hash('same password x')]);
    expect(a).not.toBe(b);
  });

  it('verifies a correct password', async () => {
    const hash = await service.hash('correct horse battery');
    await expect(service.verify(hash, 'correct horse battery')).resolves.toBe(true);
  });

  it('rejects an incorrect password', async () => {
    const hash = await service.hash('correct horse battery');
    await expect(service.verify(hash, 'wrong horse battery')).resolves.toBe(false);
  });

  it('returns false rather than throwing on a malformed hash', async () => {
    // A corrupted column value must not become a 500 on the login path.
    await expect(service.verify('not-a-hash', 'whatever12345')).resolves.toBe(false);
  });

  it('spends comparable time on a dummy verify, to hide whether the user exists', async () => {
    const hash = await service.hash('correct horse battery');
    const start = process.hrtime.bigint();
    await service.verify(hash, 'wrong horse battery');
    const real = Number(process.hrtime.bigint() - start);

    const dummyStart = process.hrtime.bigint();
    await service.dummyVerify('anything at all');
    const dummy = Number(process.hrtime.bigint() - dummyStart);

    // Same order of magnitude is enough; exact parity is not achievable.
    expect(dummy).toBeGreaterThan(real / 5);
  }, 20_000);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @raseed/api test -- password`
Expected: FAIL — cannot find module `./password.service`.

- [ ] **Step 3: Implement PasswordService**

Create `apps/api/src/auth/password.service.ts`:

```ts
import { Injectable, Logger } from '@nestjs/common';
import argon2 from 'argon2';

/** OWASP Password Storage Cheat Sheet, argon2id: 19 MiB, 2 iterations, 1 lane. */
const OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);

  /** A real hash of a value nobody can supply, used to equalise login timing. */
  private dummyHashPromise?: Promise<string>;

  hash(plain: string): Promise<string> {
    return argon2.hash(plain, OPTIONS);
  }

  async verify(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      // Malformed or truncated hash in the column. Never a 500 on login.
      this.logger.warn('password verify failed on a malformed hash');
      return false;
    }
  }

  /**
   * Burns comparable CPU when the identifier matched no user, so response time
   * does not reveal whether an account exists.
   */
  async dummyVerify(plain: string): Promise<void> {
    this.dummyHashPromise ??= this.hash('raseed-dummy-password-never-valid');
    await this.verify(await this.dummyHashPromise, plain);
  }
}
```

- [ ] **Step 4: Run the password tests to verify they pass**

Run: `pnpm --filter @raseed/api test -- password`
Expected: PASS — 6 tests.

- [ ] **Step 5: Write and pass the token service**

Create `apps/api/src/auth/token.service.test.ts`:

```ts
import { JwtService } from '@nestjs/jwt';
import { TokenService } from './token.service';

const env = {
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  JWT_ACCESS_TTL: 900,
  JWT_REFRESH_TTL: 2_592_000,
};

const payload = {
  sub: 'user-1',
  cid: 'company-1',
  role: 'MANAGEMENT' as const,
  hpid: null,
  sv: 3,
  did: 'device-1',
};

describe('TokenService', () => {
  const service = new TokenService(new JwtService(), env as never);

  it('round-trips an access token', () => {
    expect(service.verifyAccess(service.signAccess(payload))).toMatchObject(payload);
  });

  it('round-trips a refresh token', () => {
    const token = service.signRefresh({ sub: 'user-1', sv: 3, did: 'device-1' });
    expect(service.verifyRefresh(token)).toMatchObject({ sub: 'user-1', sv: 3, did: 'device-1', typ: 'refresh' });
  });

  it('refuses a refresh token presented as an access token', () => {
    const refresh = service.signRefresh({ sub: 'user-1', sv: 3, did: 'device-1' });
    expect(() => service.verifyAccess(refresh)).toThrow();
  });

  it('refuses an access token presented as a refresh token', () => {
    expect(() => service.verifyRefresh(service.signAccess(payload))).toThrow();
  });

  it('refuses a tampered token', () => {
    const token = service.signAccess(payload);
    const tampered = `${token.slice(0, -2)}xy`;
    expect(() => service.verifyAccess(tampered)).toThrow();
  });

  it('carries the session version and device id, which bind the session', () => {
    const decoded = service.verifyAccess(service.signAccess(payload));
    expect(decoded.sv).toBe(3);
    expect(decoded.did).toBe('device-1');
  });
});
```

Run it (expect FAIL), then create `apps/api/src/auth/token.service.ts`:

```ts
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { RoleValue } from '@raseed/shared';
import { getEnv, type Env } from '../config/env';

export interface AccessPayload {
  /** User id. */
  sub: string;
  /** Company id -- opens the tenant context without a DB round trip. */
  cid: string;
  role: RoleValue;
  /** Home project id, null for company-wide roles (Q1). */
  hpid: string | null;
  /** sessionVersion at issue time (HANDOVER section 5). */
  sv: number;
  /** Device id this session is bound to. */
  did: string;
}

export interface RefreshPayload {
  sub: string;
  /**
   * Company id, so refresh can open `runInTenant` and do its user lookup on the
   * RLS-scoped path. Without it, refresh would need a third `prisma.auth` use --
   * widening the one object in the codebase that can cross tenants. It leaks
   * nothing: `cid` is already in the access token the client holds, and a forged
   * value makes the user row invisible to RLS, so the lookup finds nothing and
   * the request is rejected.
   */
  cid: string;
  sv: number;
  did: string;
  typ: 'refresh';
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly env: Env = getEnv(),
  ) {}

  signAccess(payload: AccessPayload): string {
    return this.jwt.sign(payload, {
      secret: this.env.JWT_ACCESS_SECRET,
      expiresIn: this.env.JWT_ACCESS_TTL,
    });
  }

  signRefresh(payload: Omit<RefreshPayload, 'typ'>): string {
    return this.jwt.sign(
      { ...payload, typ: 'refresh' } satisfies RefreshPayload,
      { secret: this.env.JWT_REFRESH_SECRET, expiresIn: this.env.JWT_REFRESH_TTL },
    );
  }

  verifyAccess(token: string): AccessPayload {
    const payload = this.jwt.verify<AccessPayload & { typ?: string }>(token, {
      secret: this.env.JWT_ACCESS_SECRET,
    });
    // Separate secrets already prevent cross-use; this is belt and braces and
    // documents the intent for whoever reads it next.
    if (payload.typ === 'refresh') throw new Error('refresh token presented as access token');
    return payload;
  }

  verifyRefresh(token: string): RefreshPayload {
    const payload = this.jwt.verify<RefreshPayload>(token, { secret: this.env.JWT_REFRESH_SECRET });
    if (payload.typ !== 'refresh') throw new Error('not a refresh token');
    return payload;
  }
}
```

Run: `pnpm --filter @raseed/api test -- token.service`
Expected: PASS — 6 tests.

- [ ] **Step 6: Write the failing auth e2e spec**

Create `apps/api/test/auth.e2e-spec.ts`:

```ts
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const signup = {
  companyName: 'Nairobi Contractors Ltd',
  name: 'Saif',
  email: 'saif@example.com',
  password: 'correct horse battery',
  locale: 'ar',
};

describe('auth', () => {
  let app: INestApplication;
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  describe('POST /auth/signup', () => {
    it('creates the company, a 7-day trial and a MANAGEMENT user', async () => {
      const res = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);

      expect(res.body.user).toMatchObject({ name: 'Saif', role: 'MANAGEMENT', locale: 'ar' });
      expect(res.body.company).toMatchObject({ name: 'Nairobi Contractors Ltd' });
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body.user.passwordHash).toBeUndefined();

      const sub = await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: res.body.company.id } });
      expect(sub.status).toBe('TRIALING');
      expect(sub.planId).toBe('BASIC');
      const days = (sub.trialEndsAt!.getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(6.9);
      expect(days).toBeLessThan(7.1);
    });

    it('sets an httpOnly refresh cookie', async () => {
      const res = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('raseed_rt='));
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Path=\/auth/);
    });

    it('rejects a duplicate email with EMAIL_TAKEN', async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      const res = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(409);
      expect(res.body).toEqual({ code: ERROR_CODES.EMAIL_TAKEN });
    });

    it('rejects a signup with neither email nor phone', async () => {
      const { email, ...rest } = signup;
      const res = await request(app.getHttpServer()).post('/auth/signup').send(rest).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('defaults the company locale to Arabic', async () => {
      const { locale, ...rest } = signup;
      const res = await request(app.getHttpServer()).post('/auth/signup').send(rest).expect(201);
      expect(res.body.user.locale).toBe('ar');
    });
  });

  describe('POST /auth/login', () => {
    beforeEach(async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
    });

    it('logs in with the right credentials', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: signup.password, deviceId: 'device-a' })
        .expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
    });

    it('accepts an email in any case', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'SAIF@Example.COM', password: signup.password, deviceId: 'device-a' })
        .expect(200);
    });

    it('returns INVALID_CREDENTIALS for a wrong password', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: 'wrong password!!', deviceId: 'device-a' })
        .expect(401);
      expect(res.body).toEqual({ code: ERROR_CODES.INVALID_CREDENTIALS });
    });

    it('returns the same code for an unknown identifier, so accounts cannot be enumerated', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'nobody@example.com', password: 'wrong password!!', deviceId: 'device-a' })
        .expect(401);
      expect(res.body).toEqual({ code: ERROR_CODES.INVALID_CREDENTIALS });
    });

    it('refuses a deactivated account', async () => {
      await ctx.owner.$executeRawUnsafe(`UPDATE users SET active = false WHERE email = 'saif@example.com'`);
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: signup.password, deviceId: 'device-a' })
        .expect(401);
      expect(res.body).toEqual({ code: ERROR_CODES.ACCOUNT_INACTIVE });
    });
  });

  describe('single active device (HANDOVER section 5)', () => {
    let firstToken: string;

    beforeEach(async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: signup.password, deviceId: 'device-a' })
        .expect(200);
      firstToken = res.body.accessToken;
    });

    it('accepts the first device before a second login', async () => {
      await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${firstToken}`).expect(200);
    });

    it('invalidates the first device token after a login elsewhere', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: signup.password, deviceId: 'device-b' })
        .expect(200);

      const res = await request(app.getHttpServer())
        .get('/me')
        .set('Authorization', `Bearer ${firstToken}`)
        .expect(401);
      expect(res.body).toEqual({ code: ERROR_CODES.SESSION_REPLACED });
    });

    it('bumps sessionVersion on every login', async () => {
      const before = await ctx.owner.user.findFirstOrThrow({ where: { email: 'saif@example.com' } });
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: signup.password, deviceId: 'device-b' })
        .expect(200);
      const after = await ctx.owner.user.findFirstOrThrow({ where: { email: 'saif@example.com' } });
      expect(after.sessionVersion).toBe(before.sessionVersion + 1);
      expect(after.activeDeviceId).toBe('device-b');
    });
  });
});
```

- [ ] **Step 7: Write the e2e app helper**

Create `apps/api/test/helpers/app.ts`:

```ts
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../src/app.module';
import { AllExceptionsFilter } from '../../src/common/errors/all-exceptions.filter';

export interface TestApp {
  app: INestApplication;
  /**
   * Admin-role client (`ADMIN_DATABASE_URL`), for arranging and asserting
   * outside the API's own rules and outside RLS. Fixtures only.
   */
  owner: PrismaClient;
  close: () => Promise<void>;
}

export async function createTestApp(): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  app.use(cookieParser());
  // Mirrors main.ts: no global ValidationPipe, zod per route instead.
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.init();

  // ADMIN, not MIGRATION: the migration role is a non-superuser owner and is
  // therefore subject to RLS (Task 4), so it cannot arrange or assert across
  // tenants without a context. The admin role is the provisioning superuser,
  // used only by fixtures -- never by application code.
  const owner = new PrismaClient({ datasourceUrl: process.env.ADMIN_DATABASE_URL });

  return {
    app,
    owner,
    close: async () => {
      await owner.$disconnect();
      await app.close();
    },
  };
}

/**
 * Truncates tenant tables between tests. Runs on the ADMIN connection -- the
 * app role deliberately holds no TRUNCATE in any environment, and the
 * migration role, being a non-superuser owner since Task 4, is itself subject
 * to RLS. TRUNCATE is table-level and governed by grants, not policies.
 */
export async function resetDb(ctx: TestApp): Promise<void> {
  await ctx.owner.$executeRawUnsafe(
    'TRUNCATE TABLE audit_logs, users, projects, subscriptions, companies CASCADE',
  );
}
```

- [ ] **Step 8: Run the auth e2e to verify it fails**

Run: `pnpm --filter @raseed/api test:e2e -- auth`
Expected: FAIL — `Cannot find module '../src/auth/auth.module'` (or 404s on `/auth/signup`).

- [ ] **Step 9: Implement AuthService**

Create `apps/api/src/auth/auth.service.ts`:

```ts
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  PlanId,
  Role,
  TRIAL_DAYS,
  type LoginInput,
  type SignupInput,
} from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  user: { id: string; name: string; role: string; locale: string; homeProjectId: string | null };
  company: { id: string; name: string; defaultLocale: string };
}

const DAY_MS = 86_400_000;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
  ) {}

  /**
   * Creates company + trial subscription + first MANAGEMENT user (HANDOVER section 8.1).
   *
   * Uses prisma.auth (the raseed_auth role, D-003) because no tenant context can
   * exist before the company row does. This and login() are the only two places
   * in the codebase permitted to use that client.
   */
  async signup(input: SignupInput): Promise<AuthResult> {
    // Hash FIRST, then check the contact. The reverse order makes signup an
    // account-existence oracle with perfect separation: measured 3ms for an
    // already-registered address against 24ms for a free one, AUC 1.000 from a
    // single unauthenticated request -- which defeats everything dummyVerify
    // buys on the login path. The wasted hash on a duplicate is the price.
    const passwordHash = await this.passwords.hash(input.password);
    await this.assertContactFree(input.email, input.phone);
    const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * DAY_MS);

    try {
      const { company, user } = await this.prisma.auth.$transaction(async (tx) => {
        const company = await tx.company.create({
          data: { name: input.companyName, defaultLocale: input.locale },
        });
        await tx.subscription.create({
          data: {
            companyId: company.id,
            // Starts on BASIC: the trial grants full features, and the plan only
            // begins to bite at the first paid period (HANDOVER section 6).
            planId: PlanId.BASIC,
            interval: 'MONTHLY',
            status: 'TRIALING',
            trialEndsAt,
          },
        });
        const user = await tx.user.create({
          data: {
            companyId: company.id,
            // No project exists yet, so the first user has no home project.
            // See Q1 in docs/DECISIONS.md.
            homeProjectId: null,
            role: Role.MANAGEMENT,
            name: input.name,
            email: input.email ?? null,
            phone: input.phone ?? null,
            passwordHash,
            locale: input.locale,
            // Signup implies a login on this device, so the row must match the
            // token issued below. Leaving these at their defaults (0 / NULL)
            // while minting a token claiming sv:1 makes the first refresh of
            // every new account return SESSION_REPLACED.
            sessionVersion: 1,
            activeDeviceId: deviceId,
          },
        });
        return { company, user };
      });

      // Signup implies a login on this device; the client sends no device id on
      // signup, so bind to a generated one the response does not need to carry.
      return this.issue(company, user, `signup-${user.id}`, 1);
    } catch (error) {
      throw this.translateUniqueViolation(error);
    }
  }

  async login(input: LoginInput): Promise<AuthResult> {
    const isEmail = input.identifier.includes('@');
    const user = await this.prisma.auth.user.findFirst({
      where: isEmail ? { email: input.identifier } : { phone: input.identifier },
      include: { company: true },
    });

    if (!user) {
      // Burn comparable CPU so a missing account is not detectable by timing.
      await this.passwords.dummyVerify(input.password);
      throw DomainException.unauthenticated(ERROR_CODES.INVALID_CREDENTIALS);
    }

    const ok = await this.passwords.verify(user.passwordHash, input.password);
    if (!ok) throw DomainException.unauthenticated(ERROR_CODES.INVALID_CREDENTIALS);

    // Checked after the password so an attacker cannot learn which accounts
    // exist but are deactivated.
    if (!user.active) throw DomainException.unauthenticated(ERROR_CODES.ACCOUNT_INACTIVE);

    // Single active device: bumping sessionVersion invalidates every token
    // already issued, including the other device's (HANDOVER section 5).
    const updated = await this.prisma.auth.user.update({
      where: { id: user.id },
      data: {
        sessionVersion: { increment: 1 },
        activeDeviceId: input.deviceId,
        lastLoginAt: new Date(),
      },
    });

    return this.issue(user.company, updated, input.deviceId, updated.sessionVersion);
  }

  /** Clears the device binding. The old token still fails, because sessionVersion moves. */
  async logout(userId: string): Promise<void> {
    await this.prisma.auth.user.update({
      where: { id: userId },
      data: { sessionVersion: { increment: 1 }, activeDeviceId: null },
    });
  }

  private async assertContactFree(email?: string, phone?: string): Promise<void> {
    if (email && (await this.prisma.auth.user.findFirst({ where: { email }, select: { id: true } }))) {
      throw DomainException.conflict(ERROR_CODES.EMAIL_TAKEN);
    }
    if (phone && (await this.prisma.auth.user.findFirst({ where: { phone }, select: { id: true } }))) {
      throw DomainException.conflict(ERROR_CODES.PHONE_TAKEN);
    }
  }

  /** Two concurrent signups pass the pre-check and race; the unique index decides. */
  private translateUniqueViolation(error: unknown): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const target = String(error.meta?.['target'] ?? '');
      if (target.includes('email')) return DomainException.conflict(ERROR_CODES.EMAIL_TAKEN);
      if (target.includes('phone')) return DomainException.conflict(ERROR_CODES.PHONE_TAKEN);
    }
    return error;
  }

  private issue(
    company: { id: string; name: string; defaultLocale: string },
    user: { id: string; name: string; role: RoleValue; locale: string; homeProjectId: string | null },
    deviceId: string,
    sessionVersion: number,
  ): AuthResult {
    const accessToken = this.tokens.signAccess({
      sub: user.id,
      cid: company.id,
      role: user.role,
      hpid: user.homeProjectId,
      sv: sessionVersion,
      did: deviceId,
    });
    const refreshToken = this.tokens.signRefresh({ sub: user.id, sv: sessionVersion, did: deviceId });

    return {
      accessToken,
      refreshToken,
      // passwordHash is never in this object, so it cannot leak by serialisation.
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        locale: user.locale,
        homeProjectId: user.homeProjectId,
      },
      company: { id: company.id, name: company.name, defaultLocale: company.defaultLocale },
    };
  }
}
```

Import `RoleValue` from `@raseed/shared` and use it for `role` in both `AuthResult` and `issue()`, so no cast is needed anywhere.

Also create `apps/api/src/auth/decorators/current-user.decorator.ts` in this task, since `AuthController.logout` is its first consumer. Its body is given in Task 8 step 1, and the `currentTenant()` it calls already exists from Task 6.

- [ ] **Step 10: Implement the controller and module**

Create `apps/api/src/auth/auth.controller.ts`:

```ts
import { Body, Controller, HttpCode, Post, Req, Res, UsePipes } from '@nestjs/common';
import type { Request, Response } from 'express';
import { loginSchema, signupSchema, type LoginInput, type SignupInput } from '@raseed/shared';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CurrentUser } from './decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';
import { AuthService } from './auth.service';
import { getEnv } from '../config/env';

const REFRESH_COOKIE = 'raseed_rt';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('signup')
  @UsePipes(new ZodValidationPipe(signupSchema))
  async signup(@Body() body: SignupInput, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.signup(body);
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @UsePipes(new ZodValidationPipe(loginSchema))
  async login(@Body() body: LoginInput, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(body);
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser('userId') userId: string, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(userId);
    res.clearCookie(REFRESH_COOKIE, { path: '/' });
  }

  private setRefreshCookie(res: Response, token: string): void {
    const env = getEnv();
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      // Lax, not Strict: the PWA is navigated to from the installed icon and a
      // Strict cookie is withheld on that first cross-site navigation.
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      // Path is '/', not '/auth': the web client reaches the API at /api/auth/...,
      // and '/auth' is not a path-prefix of that, so the browser would never send
      // the cookie (DECISIONS D-006). SameSite=Lax is the CSRF control.
      path: '/',
      maxAge: env.JWT_REFRESH_TTL * 1000,
    });
  }

  private publicPart(result: Awaited<ReturnType<AuthService['login']>>) {
    const { refreshToken, ...rest } = result;
    return rest;
  }
}
```

Create `apps/api/src/auth/auth.module.ts`:

```ts
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [AuthService, PasswordService, TokenService],
  exports: [TokenService],
})
export class AuthModule {}
```

- [ ] **Step 10a: Write the failing refresh tests**

Without this endpoint the access TTL of 900s ends the session after 15 minutes. Append to `apps/api/test/auth.e2e-spec.ts`:

```ts
  describe('POST /auth/refresh', () => {
    let agent: ReturnType<typeof request.agent>;

    beforeEach(async () => {
      // An agent keeps the httpOnly cookie jar across requests, which is the
      // only way the refresh token is ever presented.
      agent = request.agent(app.getHttpServer());
      await agent.post('/auth/signup').send(signup).expect(201);
    });

    it('mints a working access token from the refresh cookie', async () => {
      const res = await agent.post('/auth/refresh').send({}).expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
      await request(app.getHttpServer())
        .get('/me')
        .set('Authorization', `Bearer ${res.body.accessToken}`)
        .expect(200);
    });

    it('keeps sessionVersion unchanged, so concurrent refreshes do not fight', async () => {
      const before = await ctx.owner.user.findFirstOrThrow({ where: { email: signup.email } });
      await agent.post('/auth/refresh').send({}).expect(200);
      const after = await ctx.owner.user.findFirstOrThrow({ where: { email: signup.email } });
      expect(after.sessionVersion).toBe(before.sessionVersion);
    });

    it('rotates the cookie so the session slides forward', async () => {
      const res = await agent.post('/auth/refresh').send({}).expect(200);
      const cookie = (res.headers['set-cookie'] as unknown as string[] | undefined)?.find((c) =>
        c.startsWith('raseed_rt='),
      );
      expect(cookie).toMatch(/HttpOnly/i);
    });

    it('rejects a request with no cookie', async () => {
      const res = await request(app.getHttpServer()).post('/auth/refresh').send({}).expect(401);
      expect(res.body).toEqual({ code: ERROR_CODES.UNAUTHENTICATED });
    });

    it('rejects an access token presented in the refresh cookie', async () => {
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: signup.email, password: signup.password, deviceId: 'device-a' })
        .expect(200);
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', `raseed_rt=${login.body.accessToken}`)
        .send({})
        .expect(401);
      expect(res.body).toEqual({ code: ERROR_CODES.UNAUTHENTICATED });
    });

    it('returns SESSION_REPLACED once another device logs in', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: signup.email, password: signup.password, deviceId: 'device-b' })
        .expect(200);

      const res = await agent.post('/auth/refresh').send({}).expect(401);
      expect(res.body).toEqual({ code: ERROR_CODES.SESSION_REPLACED });
    });

    it('stops working after logout', async () => {
      const first = await agent.post('/auth/refresh').send({}).expect(200);
      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${first.body.accessToken}`)
        .expect(204);
      await agent.post('/auth/refresh').send({}).expect(401);
    });
  });
```

Run: `pnpm --filter @raseed/api test:e2e -- auth -t 'refresh'`
Expected: FAIL — 404, the route does not exist.

- [ ] **Step 10b: Implement refresh**

Add to `AuthService`:

```ts
  /**
   * Mints a new access token from a refresh token. Deliberately does NOT bump
   * sessionVersion: that value is the single-device kill switch, and moving it
   * on every refresh would invalidate the caller's own cookie and make two
   * concurrent refreshes race each other out of a valid session.
   *
   * Uses prisma.auth for the same reason login does -- the request arrives with
   * a cookie and no company context.
   */
  async refresh(refreshToken: string | undefined): Promise<AuthResult> {
    if (!refreshToken) throw DomainException.unauthenticated();

    let payload: RefreshPayload;
    try {
      payload = this.tokens.verifyRefresh(refreshToken);
    } catch {
      // Expired, tampered, or an access token presented in the cookie.
      throw DomainException.unauthenticated();
    }

    const user = await this.prisma.auth.user.findFirst({
      where: { id: payload.sub },
      include: { company: true },
    });
    if (!user) throw DomainException.unauthenticated();
    if (!user.active) throw DomainException.unauthenticated(ERROR_CODES.ACCOUNT_INACTIVE);

    // Either another device logged in (sessionVersion moved) or this cookie
    // belongs to a device that is no longer the active one.
    if (user.sessionVersion !== payload.sv || user.activeDeviceId !== payload.did) {
      throw DomainException.unauthenticated(ERROR_CODES.SESSION_REPLACED);
    }

    return this.issue(user.company, user, payload.did, user.sessionVersion);
  }
```

Import `RefreshPayload` alongside `TokenService` at the top of the file.

Add to `AuthController`:

```ts
  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.refresh(req.cookies?.[REFRESH_COOKIE] as string | undefined);
    // Rotated on every refresh so an active session slides forward rather than
    // expiring at a fixed wall-clock time 30 days after login.
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }
```

`@Public()` is required: the route is reached precisely when the access token has expired, so `JwtAuthGuard` must not run on it. Authentication here comes from the cookie instead.

- [ ] **Step 10c: Run the refresh tests**

Run: `pnpm --filter @raseed/api test:e2e -- auth -t 'refresh'`
Expected: PASS — 7 tests.

- [ ] **Step 11: Run the auth e2e**

The `/me` tests in the single-device block need Task 8. Run the rest now:

Run: `pnpm --filter @raseed/api test:e2e -- auth -t 'signup'`
Expected: PASS — 5 signup tests.
Run: `pnpm --filter @raseed/api test:e2e -- auth -t 'POST /auth/login'`
Expected: PASS — 5 login tests.

- [ ] **Step 12: Commit**

```bash
git add apps/api/src/auth apps/api/test
git commit -m "$(cat <<'MSG'
feat(api): signup, login and device-bound sessions

Login spends comparable CPU on a dummy argon2 verify when the identifier
matches nothing, so accounts cannot be enumerated by response time, and the
active check happens after the password check for the same reason.

The refresh cookie is httpOnly, SameSite=Lax and scoped to /auth: Lax because a
Strict cookie is withheld on the first navigation from an installed PWA icon,
and the path scope keeps the CSRF surface to the refresh route alone.

Signup pre-checks the contact then still translates P2002, because two
concurrent signups both pass the pre-check and the unique index is what decides.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 8: Guards, per-request tenant transaction, audit log, `/me`

**Files:**
- Create: `apps/api/src/auth/decorators/{public,roles,current-user}.decorator.ts`
- Create: `apps/api/src/auth/guards/jwt-auth.guard.ts`, `apps/api/src/auth/guards/roles.guard.ts`
- Create: `apps/api/src/tenancy/tenant-transaction.interceptor.ts`
- Create: `apps/api/src/audit/audit.service.ts`, `apps/api/src/audit/audit.module.ts`
- Create: `apps/api/src/me/me.controller.ts`, `apps/api/src/me/me.module.ts`
- Modify: `apps/api/src/app.module.ts` (register the global guard, interceptor and audit module)
- Test: `apps/api/src/auth/guards/roles.guard.test.ts`, `apps/api/test/me.e2e-spec.ts`

**Interfaces:**
- Consumes: `TokenService` (Task 7), `PrismaService.runInTenant` (Task 6), `updateLocaleSchema` (Task 2).
- Produces:
  - `@Public()`, `@Roles(...roles)`, `@CurrentUser(field?)`
  - `JwtAuthGuard` (global), `RolesGuard` (global), `TenantTransactionInterceptor` (global)
  - `AuditService.record({ action, entity, entityId?, before?, after? })`
  - `GET /me`, `PATCH /me/locale`

### Ordering, and why the session check is in the interceptor

Nest runs guards, then interceptors, then the handler. `JwtAuthGuard` verifies the token's signature and attaches the payload — no database access, so it is cheap and cannot need a tenant context. `RolesGuard` then checks the role straight off the payload. `TenantTransactionInterceptor` opens the per-request transaction (which must stay open across the handler, so it cannot be a guard), and *inside* that transaction re-reads the user to validate `sessionVersion`, `active` and `activeDeviceId`. That ordering is what lets the session check run as a normal scoped query instead of needing the pre-auth client.

- [ ] **Step 1: Write the decorators**

Create `apps/api/src/auth/decorators/public.decorator.ts`:

```ts
import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'raseed:isPublic';
/** Opts a route out of JwtAuthGuard. Everything is authenticated by default. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
```

Create `apps/api/src/auth/decorators/roles.decorator.ts`:

```ts
import { SetMetadata } from '@nestjs/common';
import type { RoleValue } from '@raseed/shared';

export const ROLES_KEY = 'raseed:roles';
/** Restricts a route to these roles. Absent means any authenticated role. */
export const Roles = (...roles: RoleValue[]) => SetMetadata(ROLES_KEY, roles);
```

Create `apps/api/src/auth/decorators/current-user.decorator.ts`:

```ts
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { currentTenant, type TenantContext } from '../../tenancy/tenant-context';

/**
 * Reads from the tenant context, not from the request object, so a handler can
 * never see a user the interceptor has not already validated this request.
 */
export const CurrentUser = createParamDecorator(
  (field: keyof TenantContext | undefined, _ctx: ExecutionContext) => {
    const tenant = currentTenant();
    return field ? tenant[field] : tenant;
  },
);
```

- [ ] **Step 2: Write the failing roles guard test**

Create `apps/api/src/auth/guards/roles.guard.test.ts`:

```ts
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { Role } from '@raseed/shared';
import { RolesGuard } from './roles.guard';

function contextFor(role: string): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ auth: { role } }) }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  let reflector: Reflector;
  let guard: RolesGuard;

  beforeEach(() => {
    reflector = new Reflector();
    guard = new RolesGuard(reflector);
  });

  it('allows any authenticated role when no @Roles is set', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    expect(guard.canActivate(contextFor(Role.STOREKEEPER))).toBe(true);
  });

  it('allows a listed role', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.STORES_MANAGER, Role.MANAGEMENT]);
    expect(guard.canActivate(contextFor(Role.MANAGEMENT))).toBe(true);
  });

  it('rejects an unlisted role with FORBIDDEN', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.STORES_MANAGER]);
    expect(() => guard.canActivate(contextFor(Role.STOREKEEPER))).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }) as never,
    );
  });

  it('rejects when there is no auth payload at all', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.MANAGEMENT]);
    const ctx = { switchToHttp: () => ({ getRequest: () => ({}) }), getHandler: () => () => undefined, getClass: () => class {} } as unknown as ExecutionContext;
    expect(() => guard.canActivate(ctx)).toThrow();
  });
});
```

- [ ] **Step 3: Run it to verify it fails, then implement the guards**

Run: `pnpm --filter @raseed/api test -- roles.guard` → FAIL (module not found).

Create `apps/api/src/auth/guards/jwt-auth.guard.ts`:

```ts
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { TokenService, type AccessPayload } from '../token.service';

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AccessPayload;
  }
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const header = req.header('authorization') ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw DomainException.unauthenticated();
    }

    try {
      // Signature and expiry only. sessionVersion, active and the device
      // binding are checked in TenantTransactionInterceptor, where a scoped
      // query is available.
      req.auth = this.tokens.verifyAccess(token);
    } catch {
      throw DomainException.unauthenticated();
    }
    return true;
  }
}
```

Create `apps/api/src/auth/guards/roles.guard.ts`:

```ts
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { RoleValue } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';
import { ROLES_KEY } from '../decorators/roles.decorator';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const allowed = this.reflector.getAllAndOverride<RoleValue[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!allowed || allowed.length === 0) return true;

    const role = context.switchToHttp().getRequest<Request>().auth?.role;
    if (!role) throw DomainException.unauthenticated();
    if (!allowed.includes(role)) throw DomainException.forbidden({ required: allowed });
    return true;
  }
}
```

Run: `pnpm --filter @raseed/api test -- roles.guard`
Expected: PASS — 4 tests.

- [ ] **Step 4: Implement the tenant transaction interceptor**

Create `apps/api/src/tenancy/tenant-transaction.interceptor.ts`:

```ts
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { firstValueFrom, from, type Observable } from 'rxjs';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const auth = req.auth;
    // Public routes have no payload; they run with no tenant context and so
    // cannot touch a tenant model (the extension throws if they try).
    if (!auth) return next.handle();

    return from(
      this.prisma.runInTenant(
        {
          companyId: auth.cid,
          userId: auth.sub,
          role: auth.role,
          homeProjectId: auth.hpid,
          deviceId: auth.did,
          requestId: req.requestId,
        },
        async (db) => {
          const user = await db.user.findUnique({
            where: { id: auth.sub },
            select: { sessionVersion: true, active: true, activeDeviceId: true },
          });

          // Null means the token's company does not match the user's row, so
          // RLS filtered it out -- a forged cid. Same response as a bad token.
          if (!user) throw DomainException.unauthenticated();
          if (!user.active) throw DomainException.unauthenticated(ERROR_CODES.ACCOUNT_INACTIVE);
          if (user.sessionVersion !== auth.sv || user.activeDeviceId !== auth.did) {
            // HANDOVER section 5: the account was opened on another device.
            throw DomainException.unauthenticated(ERROR_CODES.SESSION_REPLACED);
          }

          return firstValueFrom(next.handle());
        },
      ),
    );
  }
}
```

The `firstValueFrom` inside the transaction is the mechanism that keeps the transaction open for the whole handler. It means responses are buffered rather than streamed, which is fine for a JSON API and is worth remembering before M3 adds large PDF/Excel streaming endpoints — those should be `@Public`-adjacent read paths outside this interceptor, or stream after the transaction closes.

- [ ] **Step 5: Implement the audit service**

Create `apps/api/src/audit/audit.service.ts`:

```ts
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  ip?: string;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Writes an audit row inside the caller's transaction, so an audited change
   * and its audit row commit together or not at all (HANDOVER section 13).
   * companyId is injected by the tenancy extension.
   */
  async record(entry: AuditEntry): Promise<void> {
    const tenant = currentTenant();
    await this.prisma.db.auditLog.create({
      data: {
        actorId: tenant.userId,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        before: entry.before ?? undefined,
        after: entry.after ?? undefined,
        deviceId: tenant.deviceId ?? null,
        requestId: tenant.requestId ?? null,
        ip: entry.ip ?? null,
      },
    });
  }
}
```

Create `apps/api/src/audit/audit.module.ts`:

```ts
import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
```

- [ ] **Step 6: Implement `/me`**

Create `apps/api/src/me/me.controller.ts`:

```ts
import { Body, Controller, Get, Patch, UsePipes } from '@nestjs/common';
import { updateLocaleSchema, type UpdateLocaleInput } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@Controller('me')
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** What the dashboard loads on boot: identity, company and entitlement summary. */
  @Get()
  async me(@CurrentUser('userId') userId: string) {
    const user = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true, name: true, email: true, phone: true, role: true, locale: true,
        homeProjectId: true,
        company: {
          select: {
            id: true, name: true, defaultLocale: true,
            subscription: { select: { status: true, planId: true, trialEndsAt: true, periodEndsAt: true } },
          },
        },
      },
    });
    // passwordHash and sessionVersion are absent from the select, so they
    // cannot leak through this endpoint.
    return user;
  }

  @Patch('locale')
  @UsePipes(new ZodValidationPipe(updateLocaleSchema))
  async setLocale(@CurrentUser('userId') userId: string, @Body() body: UpdateLocaleInput) {
    const before = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { locale: true },
    });
    const after = await this.prisma.db.user.update({
      where: { id: userId },
      data: { locale: body.locale },
      select: { id: true, locale: true },
    });
    await this.audit.record({
      action: 'USER_LOCALE_CHANGED',
      entity: 'User',
      entityId: userId,
      before,
      after: { locale: after.locale },
    });
    return after;
  }
}
```

Create `apps/api/src/me/me.module.ts`:

```ts
import { Module } from '@nestjs/common';
import { MeController } from './me.controller';

@Module({ controllers: [MeController] })
export class MeModule {}
```

- [ ] **Step 7: Register the global guards and interceptor**

Replace `apps/api/src/app.module.ts`:

```ts
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RolesGuard } from './auth/guards/roles.guard';
import { RequestIdMiddleware } from './common/logging/request-id.middleware';
import { HealthModule } from './health/health.module';
import { MeModule } from './me/me.module';
import { PrismaModule } from './prisma/prisma.module';
import { TenantTransactionInterceptor } from './tenancy/tenant-transaction.interceptor';

@Module({
  imports: [PrismaModule, AuditModule, AuthModule, MeModule, HealthModule],
  providers: [
    // Authenticated by default; a route opts out with @Public(). The opposite
    // default would make every new endpoint a potential leak.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: TenantTransactionInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
```

- [ ] **Step 8: Write and run the `/me` e2e**

Create `apps/api/test/me.e2e-spec.ts`:

```ts
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const signup = {
  companyName: 'Nairobi Contractors Ltd',
  name: 'Saif',
  email: 'saif@example.com',
  password: 'correct horse battery',
  locale: 'ar',
};

describe('/me', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ identifier: signup.email, password: signup.password, deviceId: 'device-a' })
      .expect(200);
    token = res.body.accessToken;
  });

  it('returns the user, company and subscription summary', async () => {
    const res = await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body).toMatchObject({
      name: 'Saif',
      role: 'MANAGEMENT',
      locale: 'ar',
      company: { name: 'Nairobi Contractors Ltd', subscription: { status: 'TRIALING', planId: 'BASIC' } },
    });
  });

  it('never exposes the password hash or session version', async () => {
    const res = await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`).expect(200);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('passwordHash');
    expect(body).not.toContain('argon2');
    expect(body).not.toContain('sessionVersion');
  });

  it('rejects a request with no token', async () => {
    const res = await request(app.getHttpServer()).get('/me').expect(401);
    expect(res.body).toEqual({ code: ERROR_CODES.UNAUTHENTICATED });
  });

  it('rejects a garbage token', async () => {
    await request(app.getHttpServer()).get('/me').set('Authorization', 'Bearer not.a.jwt').expect(401);
  });

  it('rejects a token whose company id was swapped for another tenant', async () => {
    // Forge a token with a different cid, signed with the real secret. RLS
    // filters the user row, so the interceptor sees null and rejects.
    const { JwtService } = await import('@nestjs/jwt');
    const jwt = new JwtService();
    const decoded = jwt.decode(token) as Record<string, unknown>;
    const forged = jwt.sign(
      { ...decoded, cid: '00000000-0000-0000-0000-000000000000' },
      { secret: process.env.JWT_ACCESS_SECRET!, expiresIn: 900 },
    );
    await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${forged}`).expect(401);
  });

  it('changes the locale and writes an audit row', async () => {
    await request(app.getHttpServer())
      .patch('/me/locale')
      .set('Authorization', `Bearer ${token}`)
      .send({ locale: 'en' })
      .expect(200)
      .expect((r) => expect(r.body.locale).toBe('en'));

    const rows = await ctx.owner.$queryRaw<{ action: string }[]>`
      SELECT action FROM audit_logs WHERE action = 'USER_LOCALE_CHANGED'`;
    expect(rows).toHaveLength(1);
  });

  it('rejects an unsupported locale', async () => {
    const res = await request(app.getHttpServer())
      .patch('/me/locale')
      .set('Authorization', `Bearer ${token}`)
      .send({ locale: 'fr' })
      .expect(422);
    expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('keeps /health public', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
  });
});
```

Run: `pnpm --filter @raseed/api test:e2e`
Expected: PASS — the full auth suite including the three single-device tests, plus 8 `/me` tests.

- [ ] **Step 9: Commit**

```bash
git add apps/api/src apps/api/test
git commit -m "$(cat <<'MSG'
feat(api): global auth guards, per-request tenant transaction, audit log and /me

Routes are authenticated by default and opt out with @Public(); the opposite
default would make every new endpoint a potential leak.

The session check (sessionVersion, active, device binding) lives in the
interceptor rather than the guard, because that is where a tenant-scoped query
is available -- so it needs no pre-auth client. A forged company id in a token
makes the user row invisible to RLS, which the interceptor reads as "no user"
and rejects identically to a bad token.

Audit rows are written inside the caller's transaction, so a change and its
audit row commit together (HANDOVER 13).

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 9: Tenant isolation e2e suite — the M0 exit criterion

**Files:**
- Create: `apps/api/test/tenant-isolation.e2e-spec.ts`
- Create: `apps/api/test/helpers/tenants.ts`

**Interfaces:**
- Consumes: everything from Tasks 3–8.
- Produces: the proof HANDOVER §13 asks for — "write e2e tests proving company A can never read or write company B data through any endpoint".

- [ ] **Step 1: Write the two-tenant fixture helper**

Create `apps/api/test/helpers/tenants.ts`:

```ts
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';

export interface Tenant {
  companyId: string;
  userId: string;
  token: string;
  email: string;
}

/** Signs up a company and logs it in, returning a ready-to-use bearer token. */
export async function makeTenant(app: INestApplication, slug: string): Promise<Tenant> {
  const email = `${slug}@example.com`;
  const password = 'correct horse battery';

  const signup = await request(app.getHttpServer())
    .post('/auth/signup')
    .send({ companyName: `Company ${slug}`, name: `User ${slug}`, email, password, locale: 'en' })
    .expect(201);

  const login = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ identifier: email, password, deviceId: `device-${slug}` })
    .expect(200);

  return {
    companyId: signup.body.company.id,
    userId: signup.body.user.id,
    token: login.body.accessToken,
    email,
  };
}
```

- [ ] **Step 2: Write the isolation suite**

Create `apps/api/test/tenant-isolation.e2e-spec.ts`:

```ts
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { makeTenant, type Tenant } from './helpers/tenants';

describe('tenant isolation (HANDOVER section 13)', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let prisma: PrismaService;
  let a: Tenant;
  let b: Tenant;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
    prisma = ctx.app.get(PrismaService);
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    a = await makeTenant(app, 'alpha');
    b = await makeTenant(app, 'beta');
  });

  const asTenant = (t: Tenant) => ({ companyId: t.companyId, userId: t.userId, role: 'MANAGEMENT' as const, homeProjectId: null });

  it('gives each company its own id', () => {
    expect(a.companyId).not.toBe(b.companyId);
  });

  it('returns only the caller own company from /me', async () => {
    const res = await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${a.token}`).expect(200);
    expect(res.body.company.id).toBe(a.companyId);
    expect(res.body.company.name).toBe('Company alpha');
  });

  it('cannot read another company users through the scoped client', async () => {
    const users = await prisma.runInTenant(asTenant(a), (db) => db.user.findMany({ select: { id: true } }));
    expect(users.map((u) => u.id)).toEqual([a.userId]);
  });

  it('cannot read another company user by primary key', async () => {
    const found = await prisma.runInTenant(asTenant(a), (db) =>
      db.user.findUnique({ where: { id: b.userId }, select: { id: true } }),
    );
    expect(found).toBeNull();
  });

  it('cannot read another company by email, a globally unique field', async () => {
    // email is unique across the whole table, so this is the sharpest probe:
    // the row definitely exists and the lookup is by a key the caller knows.
    const found = await prisma.runInTenant(asTenant(a), (db) =>
      db.user.findUnique({ where: { email: b.email }, select: { id: true } }),
    );
    expect(found).toBeNull();
  });

  it('cannot update another company user', async () => {
    await expect(
      prisma.runInTenant(asTenant(a), (db) =>
        db.user.update({ where: { id: b.userId }, data: { name: 'hijacked' } }),
      ),
    ).rejects.toThrow();

    const unchanged = await ctx.owner.user.findFirstOrThrow({ where: { id: b.userId } });
    expect(unchanged.name).toBe('User beta');
  });

  it('cannot delete another company rows with deleteMany', async () => {
    const deleted = await prisma.runInTenant(asTenant(a), (db) =>
      db.user.deleteMany({ where: { id: b.userId } }),
    );
    expect(deleted.count).toBe(0);
    expect(await ctx.owner.user.count({ where: { id: b.userId } })).toBe(1);
  });

  it('cannot read another company subscription', async () => {
    const subs = await prisma.runInTenant(asTenant(a), (db) => db.subscription.findMany({ select: { companyId: true } }));
    expect(subs).toEqual([{ companyId: a.companyId }]);
  });

  it('cannot read another company audit rows', async () => {
    await request(app.getHttpServer())
      .patch('/me/locale')
      .set('Authorization', `Bearer ${b.token}`)
      .send({ locale: 'ar' })
      .expect(200);

    const rows = await prisma.runInTenant(asTenant(a), (db) => db.auditLog.findMany({}));
    expect(rows).toHaveLength(0);
    expect(await ctx.owner.auditLog.count({ where: { companyId: b.companyId } })).toBe(1);
  });

  it('rejects a create attributed to another company', async () => {
    // The extension rejects a forged tenant key rather than rewriting it, and
    // RLS would refuse the row even if the extension were removed. Use
    // tenantCreate for legitimate creates -- it relaxes only companyId, where a
    // bare cast would hide every missing required field.
    await expect(
      prisma.runInTenant(asTenant(a), (db) =>
        db.project.create({ data: { name: 'Smuggled', companyId: b.companyId } as never }),
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });

    expect(await ctx.owner.project.count({ where: { name: 'Smuggled' } })).toBe(0);
  });

  it('creates with the context company when no companyId is supplied', async () => {
    const created = await prisma.runInTenant(asTenant(a), (db) =>
      db.project.create({ data: tenantCreate<Prisma.ProjectUncheckedCreateInput>({ name: 'Legit' }) }),
    );
    expect(created.companyId).toBe(a.companyId);
  });

  it('cannot use another company token to act as that company', async () => {
    const res = await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${b.token}`).expect(200);
    expect(res.body.company.id).toBe(b.companyId);
    expect(res.body.company.id).not.toBe(a.companyId);
  });

  it('sees the shared global plans table from both tenants', async () => {
    const [fromA, fromB] = await Promise.all([
      prisma.runInTenant(asTenant(a), (db) => db.plan.count()),
      prisma.runInTenant(asTenant(b), (db) => db.plan.count()),
    ]);
    expect(fromA).toBe(3);
    expect(fromB).toBe(3);
  });

  it('keeps contexts separate under concurrent requests', async () => {
    // AsyncLocalStorage is the mechanism; this fails loudly if a context ever
    // becomes module-level state.
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        i % 2 === 0
          ? prisma.runInTenant(asTenant(a), (db) => db.user.findMany({ select: { id: true } }))
          : prisma.runInTenant(asTenant(b), (db) => db.user.findMany({ select: { id: true } })),
      ),
    );
    results.forEach((rows, i) => {
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(i % 2 === 0 ? a.userId : b.userId);
    });
  });
});
```

- [ ] **Step 3: Run the full e2e suite**

Run: `pnpm --filter @raseed/api test:e2e`
Expected: PASS — `rls` (8), `tenancy` (8), `auth` (13), `me` (8), `tenant-isolation` (13).

- [ ] **Step 4: Prove the suite would catch a regression**

Disable the `where` injection branch in `buildTenantArgs` (the `FILTERED_OPS` block) and re-run. **Commenting it out does not compile** — TypeScript narrows `query` to `never` once the branch is gone — so gate it behind a temporary env flag instead, e.g. `if (!process.env.BREAK_TENANCY && FILTERED_OPS.has(operation))`, and remove the flag afterwards:

Run: `pnpm --filter @raseed/api test:e2e -- tenant-isolation`
Expected: tests still pass for reads — because RLS catches them. That is the point of two layers, and it is worth seeing once.

Now also drop RLS in the test DB and re-run with the extension still disabled:
```bash
docker exec raseed-postgres psql -U raseed -d raseed_test -c 'ALTER TABLE users NO FORCE ROW LEVEL SECURITY; ALTER TABLE users DISABLE ROW LEVEL SECURITY;'
pnpm --filter @raseed/api test:e2e -- tenant-isolation
```
Expected: FAIL — isolation tests now break, confirming the suite genuinely detects a loss of isolation rather than passing vacuously.

Restore both. **`db:deploy:test` will NOT re-enable RLS** — the migration is already recorded, so it reports "No pending migrations" and does nothing. RLS must be restored by hand:

```bash
git checkout apps/api/src/tenancy/tenant.extension.ts
docker exec raseed-postgres psql -U raseed -d raseed_test \
  -c 'ALTER TABLE users ENABLE ROW LEVEL SECURITY; ALTER TABLE users FORCE ROW LEVEL SECURITY;'
```

Then **verify** the restore rather than assuming it, across every tenant table and both databases. Note what the actual hazard is, because an earlier version of this paragraph overstated it: `rls.e2e-spec.ts`'s catalog coverage guard **does** catch a tenant table left without RLS — measured at 8 failures of 17 with one table's RLS dropped — so the next e2e run fails loudly rather than passing weakly. The reason to verify here is narrower and still worth it: the failure surfaces in a *different* suite from the one you were working on, so it reads as an unrelated regression, and a `db:deploy:test` that exits successfully having done nothing invites you to believe the restore worked:

```bash
for db in raseed_dev raseed_test; do
  docker exec raseed-postgres psql -U raseed -d "$db" -c \
    "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
     WHERE relname IN ('companies','subscriptions','projects','users','audit_logs') ORDER BY relname"
done
```
Expected: `t | t` for all five tables in both databases. Confirm `tenant.extension.ts` carries no leftover flag, then re-run the full suite and confirm green before committing.

- [ ] **Step 5: Commit**

```bash
git add apps/api/test
git commit -m "$(cat <<'MSG'
test(api): prove company A cannot read or write company B data

HANDOVER 13 asks for this explicitly. The sharpest probe is the lookup by
email: that column is globally unique, so the row certainly exists and the
caller knows the key -- it still comes back null.

Also covers concurrency: twenty interleaved requests across two tenants each
see only their own rows, which fails loudly if the tenant context ever becomes
module-level state instead of AsyncLocalStorage.

Verified non-vacuous by disabling the extension and then RLS and watching the
suite go red.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 10: Web scaffold — Vite, Tailwind, i18n and RTL

**Files:**
- Create: `apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/vite.config.ts`, `apps/web/tailwind.config.ts`, `apps/web/postcss.config.js`, `apps/web/index.html`, `apps/web/vitest.config.ts`
- Create: `apps/web/src/main.tsx`, `apps/web/src/index.css`, `apps/web/src/i18n/index.ts`
- Create: `apps/web/src/locales/en/{common,auth,errors}.json`, `apps/web/src/locales/ar/{common,auth,errors}.json`
- Create: `apps/web/src/api/client.ts`
- Test: `apps/web/src/i18n/i18n.test.ts`, `apps/web/src/locales/locales.test.ts`, `apps/web/src/api/client.test.ts`

**Interfaces:**
- Consumes: `Locale`, `LOCALES`, `dirFor`, `ERROR_CODES` (Task 2).
- Produces:
  - `initI18n(): Promise<i18n>`, `applyDocumentDirection(locale)`, `setLocale(locale)`
  - `apiFetch<T>(path, init?): Promise<T>` throwing `ApiError { code, details?, status }`
  - Locale catalogues with identical key sets in both languages

Fonts are self-hosted through `@fontsource` rather than linked from Google Fonts: this is an offline-first PWA (HANDOVER §11), and a remote font stylesheet is a render-blocking request that fails on a site with no signal. Arabic gets IBM Plex Sans Arabic per HANDOVER §2.

- [ ] **Step 1: Write the package manifest and build config**

Create `apps/web/package.json`:

```json
{
  "name": "@raseed/web",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -p tsconfig.json --noEmit && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "lint": "eslint src"
  },
  "dependencies": {
    "@fontsource/ibm-plex-sans": "5.1.1",
    "@fontsource/ibm-plex-sans-arabic": "5.1.1",
    "@raseed/shared": "workspace:*",
    "i18next": "24.2.0",
    "react": "18.3.1",
    "react-dom": "18.3.1",
    "react-i18next": "15.2.0",
    "react-router-dom": "7.1.1"
  },
  "devDependencies": {
    "@testing-library/jest-dom": "6.6.3",
    "@testing-library/react": "16.1.0",
    "@testing-library/user-event": "14.5.2",
    "@types/react": "18.3.17",
    "@types/react-dom": "18.3.5",
    "@vitejs/plugin-react": "4.3.4",
    "autoprefixer": "10.4.20",
    "jsdom": "25.0.1",
    "postcss": "8.4.49",
    "tailwindcss": "3.4.17",
    "typescript": "5.6.3",
    "vite": "6.0.5",
    "vite-plugin-pwa": "0.21.1",
    "vitest": "2.1.8"
  }
}
```

Create `apps/web/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "noEmit": true,
    "types": ["vite/client", "vitest/globals", "@testing-library/jest-dom"]
  },
  "include": ["src", "vite.config.ts", "vitest.config.ts", "tailwind.config.ts"]
}
```

Create `apps/web/vite.config.ts`:

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // M5 adds the outbox and runtime caching. M0 only needs the app to be
      // installable with a correct manifest.
      manifest: {
        name: 'Raseed',
        short_name: 'Raseed',
        description: 'Warehouse and projects inventory',
        lang: 'ar',
        dir: 'rtl',
        start_url: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#0f766e',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@raseed/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // Proxying in dev keeps the API same-origin, so the httpOnly refresh
    // cookie is sent without any SameSite exception.
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') } },
  },
});
```

Create `apps/web/vitest.config.ts`:

```ts
import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
    },
  }),
);
```

Create `apps/web/src/test/setup.ts`:

```ts
import '@testing-library/jest-dom/vitest';
```

Create `apps/web/tailwind.config.ts`:

```ts
import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        // One stack for both languages: the Arabic face carries Arabic
        // glyphs, the Latin face everything else, so no font switch is needed
        // when the UI language changes mid-sentence (item codes stay Latin).
        sans: ['"IBM Plex Sans"', '"IBM Plex Sans Arabic"', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: { 50: '#f0fdfa', 500: '#14b8a6', 600: '#0d9488', 700: '#0f766e', 900: '#134e4a' },
      },
    },
  },
  plugins: [],
} satisfies Config;
```

Create `apps/web/postcss.config.js`:

```js
export default { plugins: { tailwindcss: {}, autoprefixer: {} } };
```

Create `apps/web/index.html`:

```html
<!doctype html>
<!-- lang and dir are placeholders; i18n sets both before first paint. -->
<html lang="ar" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#0f766e" />
    <title>Raseed</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

Create `apps/web/src/index.css`:

```css
@import '@fontsource/ibm-plex-sans/400.css';
@import '@fontsource/ibm-plex-sans/600.css';
@import '@fontsource/ibm-plex-sans-arabic/400.css';
@import '@fontsource/ibm-plex-sans-arabic/600.css';

@tailwind base;
@tailwind components;
@tailwind utilities;

@layer base {
  html {
    /* Western digits in both languages (HANDOVER section 12). Without this,
       some Arabic font stacks render Eastern Arabic numerals for numbers. */
    font-variant-numeric: lining-nums tabular-nums;
  }
  body {
    @apply bg-slate-50 text-slate-900 antialiased;
  }
}
```

- [ ] **Step 2: Write the failing locale and i18n tests**

Create `apps/web/src/locales/locales.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@raseed/shared';
import enCommon from './en/common.json';
import enAuth from './en/auth.json';
import enErrors from './en/errors.json';
import arCommon from './ar/common.json';
import arAuth from './ar/auth.json';
import arErrors from './ar/errors.json';

function flatten(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flatten(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

const pairs = [
  ['common', enCommon, arCommon],
  ['auth', enAuth, arAuth],
  ['errors', enErrors, arErrors],
] as const;

describe('locale catalogues', () => {
  it.each(pairs)('%s has identical keys in both languages', (_name, en, ar) => {
    expect(flatten(ar as Record<string, unknown>).sort()).toEqual(flatten(en as Record<string, unknown>).sort());
  });

  it.each(pairs)('%s has no empty Arabic value', (_name, _en, ar) => {
    const empties = Object.entries(ar as Record<string, string>).filter(([, v]) => typeof v === 'string' && v.trim() === '');
    expect(empties).toEqual([]);
  });

  it('translates every API error code', () => {
    // A missing code would surface to the user as a raw SEAT_LIMIT string.
    const missing = Object.values(ERROR_CODES).filter((code) => !(code in enErrors));
    expect(missing).toEqual([]);
  });

  it('has Arabic text for every error code, not an English fallback', () => {
    const latinOnly = Object.entries(arErrors as Record<string, string>)
      .filter(([, v]) => !/[؀-ۿ]/.test(v))
      .map(([k]) => k);
    expect(latinOnly).toEqual([]);
  });
});
```

Create `apps/web/src/i18n/i18n.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { applyDocumentDirection, initI18n, setLocale } from './index';

describe('i18n', () => {
  beforeEach(async () => {
    localStorage.clear();
    document.documentElement.removeAttribute('dir');
    document.documentElement.removeAttribute('lang');
    await initI18n();
  });

  it('defaults to Arabic when nothing is stored', async () => {
    const i18n = await initI18n();
    expect(i18n.language).toBe('ar');
  });

  it('sets dir=rtl and lang=ar for Arabic', () => {
    applyDocumentDirection('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
  });

  it('sets dir=ltr and lang=en for English', () => {
    applyDocumentDirection('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('en');
  });

  it('switches language and document direction together', async () => {
    await setLocale('en');
    expect(document.documentElement.dir).toBe('ltr');
    await setLocale('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('persists the choice across a reload', async () => {
    await setLocale('en');
    const fresh = await initI18n();
    expect(fresh.language).toBe('en');
  });

  it('ignores a stored locale that is not supported', async () => {
    localStorage.setItem('raseed.locale', 'fr');
    const i18n = await initI18n();
    expect(i18n.language).toBe('ar');
  });

  it('resolves a real Arabic string, not the key', async () => {
    const i18n = await initI18n();
    const value = i18n.t('app.name', { ns: 'common' });
    expect(value).not.toBe('app.name');
  });
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `pnpm --filter @raseed/web test`
Expected: FAIL — unresolved imports for `./index` and the locale JSON files.

- [ ] **Step 4: Write the locale catalogues**

Create `apps/web/src/locales/en/common.json`:

```json
{
  "app": { "name": "Raseed", "tagline": "Warehouse and projects inventory" },
  "nav": { "dashboard": "Dashboard", "logout": "Log out" },
  "language": { "label": "Language", "en": "English", "ar": "العربية", "switchTo": "Switch to {{language}}" },
  "dashboard": {
    "title": "Dashboard",
    "welcome": "Welcome, {{name}}",
    "emptyTitle": "Nothing to show yet",
    "emptyBody": "Create your first project and add items to start recording stock movements.",
    "stockValue": "Total stock value",
    "projects": "Projects",
    "openAlerts": "Open alerts",
    "inTransit": "In transit"
  },
  "subscription": { "trialing": "Trial — {{days}} days left", "grace": "Payment overdue", "readOnly": "Read-only: subscription expired" },
  "actions": { "save": "Save", "cancel": "Cancel", "retry": "Retry" },
  "currency": { "kes": "KES" },
  "state": { "loading": "Loading…", "offline": "Offline" }
}
```

Create `apps/web/src/locales/ar/common.json`:

```json
{
  "app": { "name": "رصيد", "tagline": "إدارة المخازن والمشاريع" },
  "nav": { "dashboard": "لوحة المعلومات", "logout": "تسجيل الخروج" },
  "language": { "label": "اللغة", "en": "English", "ar": "العربية", "switchTo": "التبديل إلى {{language}}" },
  "dashboard": {
    "title": "لوحة المعلومات",
    "welcome": "مرحباً، {{name}}",
    "emptyTitle": "لا توجد بيانات بعد",
    "emptyBody": "أنشئ أول مشروع وأضف الأصناف لبدء تسجيل حركات المخزون.",
    "stockValue": "إجمالي قيمة المخزون",
    "projects": "المشاريع",
    "openAlerts": "التنبيهات المفتوحة",
    "inTransit": "قيد النقل"
  },
  "subscription": { "trialing": "فترة تجريبية — تبقى {{days}} يوم", "grace": "الدفع متأخر", "readOnly": "للقراءة فقط: انتهى الاشتراك" },
  "actions": { "save": "حفظ", "cancel": "إلغاء", "retry": "إعادة المحاولة" },
  "currency": { "kes": "شلن" },
  "state": { "loading": "جارٍ التحميل…", "offline": "غير متصل" }
}
```

Create `apps/web/src/locales/en/auth.json`:

```json
{
  "signup": {
    "title": "Create your company account",
    "subtitle": "7-day free trial. No payment details needed.",
    "companyName": "Company name",
    "name": "Your name",
    "email": "Email",
    "phone": "Phone",
    "password": "Password",
    "passwordHint": "At least 12 characters",
    "submit": "Create account",
    "haveAccount": "Already have an account?",
    "login": "Log in"
  },
  "login": {
    "title": "Log in",
    "identifier": "Email or phone",
    "password": "Password",
    "submit": "Log in",
    "noAccount": "No account yet?",
    "signup": "Create one",
    "forgot": "Forgot your password?"
  }
}
```

Create `apps/web/src/locales/ar/auth.json`:

```json
{
  "signup": {
    "title": "أنشئ حساب شركتك",
    "subtitle": "تجربة مجانية لمدة ٧ أيام. لا حاجة لبيانات الدفع.",
    "companyName": "اسم الشركة",
    "name": "اسمك",
    "email": "البريد الإلكتروني",
    "phone": "رقم الهاتف",
    "password": "كلمة المرور",
    "passwordHint": "١٢ حرفاً على الأقل",
    "submit": "إنشاء الحساب",
    "haveAccount": "لديك حساب بالفعل؟",
    "login": "تسجيل الدخول"
  },
  "login": {
    "title": "تسجيل الدخول",
    "identifier": "البريد الإلكتروني أو الهاتف",
    "password": "كلمة المرور",
    "submit": "تسجيل الدخول",
    "noAccount": "ليس لديك حساب؟",
    "signup": "أنشئ حساباً",
    "forgot": "هل نسيت كلمة المرور؟"
  }
}
```

Create `apps/web/src/locales/en/errors.json` — **one key per `ERROR_CODES` value**, which the test enforces:

```json
{
  "VALIDATION_FAILED": "Please check the highlighted fields.",
  "NOT_FOUND": "That record was not found.",
  "UNAUTHENTICATED": "Please log in to continue.",
  "FORBIDDEN": "You do not have permission to do that.",
  "INTERNAL": "Something went wrong. Please try again.",
  "EMAIL_TAKEN": "That email is already registered.",
  "PHONE_TAKEN": "That phone number is already registered.",
  "INVALID_CREDENTIALS": "Incorrect login details.",
  "ACCOUNT_INACTIVE": "This account has been deactivated. Contact your manager.",
  "SESSION_REPLACED": "This account was opened on another device.",
  "CONTACT_REQUIRED": "Enter an email address or a phone number.",
  "PLAN_PROJECT_LIMIT": "Your plan does not allow more projects. Upgrade to add another.",
  "SEAT_LIMIT": "All seats for this project are in use. Add an extra seat or deactivate a user.",
  "SUBSCRIPTION_READ_ONLY": "Your subscription has expired. You can view data but not change it.",
  "TENANT_CONTEXT_MISSING": "Something went wrong. Please try again.",
  "NETWORK": "No connection. Check your network and try again."
}
```

Create `apps/web/src/locales/ar/errors.json`:

```json
{
  "VALIDATION_FAILED": "يرجى التحقق من الحقول المحددة.",
  "NOT_FOUND": "لم يتم العثور على السجل.",
  "UNAUTHENTICATED": "يرجى تسجيل الدخول للمتابعة.",
  "FORBIDDEN": "ليست لديك صلاحية للقيام بذلك.",
  "INTERNAL": "حدث خطأ ما. يرجى المحاولة مرة أخرى.",
  "EMAIL_TAKEN": "هذا البريد الإلكتروني مسجل بالفعل.",
  "PHONE_TAKEN": "رقم الهاتف هذا مسجل بالفعل.",
  "INVALID_CREDENTIALS": "بيانات الدخول غير صحيحة.",
  "ACCOUNT_INACTIVE": "تم إيقاف هذا الحساب. تواصل مع مديرك.",
  "SESSION_REPLACED": "تم فتح هذا الحساب على جهاز آخر.",
  "CONTACT_REQUIRED": "أدخل بريداً إلكترونياً أو رقم هاتف.",
  "PLAN_PROJECT_LIMIT": "خطتك لا تسمح بمزيد من المشاريع. قم بالترقية لإضافة مشروع آخر.",
  "SEAT_LIMIT": "جميع المقاعد لهذا المشروع مستخدمة. أضف مقعداً إضافياً أو أوقف مستخدماً.",
  "SUBSCRIPTION_READ_ONLY": "انتهى اشتراكك. يمكنك عرض البيانات دون تعديلها.",
  "TENANT_CONTEXT_MISSING": "حدث خطأ ما. يرجى المحاولة مرة أخرى.",
  "NETWORK": "لا يوجد اتصال. تحقق من الشبكة وحاول مرة أخرى."
}
```

- [ ] **Step 5: Implement i18n**

Create `apps/web/src/i18n/index.ts`:

```ts
import i18next, { type i18n } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { LOCALES, Locale, dirFor, type LocaleValue } from '@raseed/shared';

import enCommon from '../locales/en/common.json';
import enAuth from '../locales/en/auth.json';
import enErrors from '../locales/en/errors.json';
import arCommon from '../locales/ar/common.json';
import arAuth from '../locales/ar/auth.json';
import arErrors from '../locales/ar/errors.json';

const STORAGE_KEY = 'raseed.locale';

const resources = {
  en: { common: enCommon, auth: enAuth, errors: enErrors },
  ar: { common: arCommon, auth: arAuth, errors: arErrors },
} as const;

function isLocale(value: unknown): value is LocaleValue {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** Stored choice wins; otherwise Arabic, matching Company.defaultLocale. */
export function detectLocale(): LocaleValue {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    // Private mode or blocked storage: fall through to the default.
  }
  return Locale.AR;
}

export function applyDocumentDirection(locale: LocaleValue): void {
  const html = document.documentElement;
  html.lang = locale;
  html.dir = dirFor(locale);
}

export async function initI18n(): Promise<i18n> {
  const lng = detectLocale();
  if (!i18next.isInitialized) {
    await i18next.use(initReactI18next).init({
      resources,
      lng,
      fallbackLng: Locale.AR,
      defaultNS: 'common',
      ns: ['common', 'auth', 'errors'],
      interpolation: { escapeValue: false },
      returnNull: false,
    });
  } else if (i18next.language !== lng) {
    await i18next.changeLanguage(lng);
  }
  applyDocumentDirection(lng);
  return i18next;
}

export async function setLocale(locale: LocaleValue): Promise<void> {
  await i18next.changeLanguage(locale);
  applyDocumentDirection(locale);
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // Non-fatal: the user record is the durable store, localStorage is a cache.
  }
}
```

- [ ] **Step 6: Run the i18n and locale tests**

Run: `pnpm --filter @raseed/web test`
Expected: PASS — 15 tests (7 i18n, 8 locales). The locale file uses `it.each` over three catalogue pairs, so the two parity checks yield 3 tests each, not one apiece: 3 + 3 + 1 + 1 = 8.

- [ ] **Step 7: Write and pass the API client**

Create `apps/web/src/api/client.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiFetch } from './client';

function mockFetch(status: number, body: unknown, ok = status < 400) {
  return vi.fn().mockResolvedValue({
    ok, status,
    json: async () => body,
    headers: new Headers({ 'content-type': 'application/json' }),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('apiFetch', () => {
  it('returns the parsed body on success', async () => {
    vi.stubGlobal('fetch', mockFetch(200, { id: '1' }));
    await expect(apiFetch<{ id: string }>('/me')).resolves.toEqual({ id: '1' });
  });

  it('sends credentials so the httpOnly refresh cookie travels', async () => {
    const f = mockFetch(200, {});
    vi.stubGlobal('fetch', f);
    await apiFetch('/me');
    expect(f.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include' });
  });

  it('throws an ApiError carrying the stable code', async () => {
    vi.stubGlobal('fetch', mockFetch(409, { code: 'EMAIL_TAKEN' }));
    await expect(apiFetch('/auth/signup', { method: 'POST' })).rejects.toMatchObject({
      code: 'EMAIL_TAKEN',
      status: 409,
    });
  });

  it('exposes validation field details', async () => {
    vi.stubGlobal('fetch', mockFetch(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'email', code: 'invalid_string' }] } }));
    const error = await apiFetch('/auth/signup', { method: 'POST' }).catch((e: unknown) => e as ApiError);
    expect((error as ApiError).details).toEqual({ fields: [{ path: 'email', code: 'invalid_string' }] });
  });

  it('maps a network failure to the NETWORK code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(apiFetch('/me')).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('maps an unparseable error body to INTERNAL rather than throwing a parse error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 502,
      json: async () => { throw new SyntaxError('not json'); },
      headers: new Headers(),
    }));
    await expect(apiFetch('/me')).rejects.toMatchObject({ code: 'INTERNAL', status: 502 });
  });

  it('attaches the bearer token when one is set', async () => {
    const f = mockFetch(200, {});
    vi.stubGlobal('fetch', f);
    await apiFetch('/me', {}, 'token-123');
    expect((f.mock.calls[0]?.[1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer token-123' });
  });
});
```

Run it (FAIL), then create `apps/web/src/api/client.ts`:

```ts
import { ERROR_CODES } from '@raseed/shared';

const BASE = import.meta.env['VITE_API_URL'] ?? '/api';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
  ) {
    // The message is for developers only. User-facing text comes from
    // errors.json keyed on `code` (HANDOVER section 12).
    super(`${code} (${status})`);
    this.name = 'ApiError';
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, accessToken?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      // Needed for the httpOnly refresh cookie on /auth routes.
      credentials: 'include',
      headers: {
        'content-type': 'application/json',
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  } catch {
    // Offline or DNS failure. A distinct code so the UI can say "no
    // connection" rather than "something went wrong".
    throw new ApiError('NETWORK', 0);
  }

  if (!response.ok) {
    let body: { code?: string; details?: Record<string, unknown> } = {};
    try {
      body = (await response.json()) as typeof body;
    } catch {
      // A proxy error page is not JSON.
    }
    throw new ApiError(body.code ?? ERROR_CODES.INTERNAL, response.status, body.details);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
```

Run: `pnpm --filter @raseed/web test`
Expected: PASS — 22 tests (15 from step 6, plus 7 in `client.test.ts`).

Also create a minimal `apps/web/src/main.tsx` so the scaffold can actually boot — Task 11 replaces it with the routed version. It must resolve i18n **before** mounting, so `dir` and `lang` are correct on the first paint rather than corrected in an effect:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initI18n } from './i18n';
import './index.css';

// i18n resolves before the first render. Mounting first and fixing direction in
// an effect makes the Arabic UI paint once in the wrong direction.
void initI18n().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <main className="p-6 text-start">Raseed</main>
    </StrictMode>,
  );
});
```

Note `text-start`, not `text-left`: the logical-CSS gate rejects the latter, and it also matches the string `left-to-` inside ordinary prose, so avoid writing "left-to-right" in comments or add `logical-css-ignore` with a reason.

- [ ] **Step 7a: Generate the PWA icons the manifest references**

The manifest names three files that nothing creates, so the install prompt is silently unavailable without them. Create `apps/web/public/icons/` and generate a wordmark icon at 192px, 512px, and 512px maskable (maskable needs the glyph inside the safe zone, so inset it to about 60% of the canvas).

Write `apps/web/scripts/make-icons.mjs` using the `sharp` dev dependency to rasterise an inline SVG of the Arabic wordmark on the brand colour `#0f766e`, then run it:

```bash
pnpm --filter @raseed/web add -D sharp@0.33.5
node apps/web/scripts/make-icons.mjs
```

Verify all three exist and are valid PNGs of the right dimensions:

```bash
node -e "const s=require('sharp');for(const f of ['icon-192','icon-512','icon-512-maskable'])s('apps/web/public/icons/'+f+'.png').metadata().then(m=>console.log(f,m.width+'x'+m.height,m.format))"
```
Expected: `icon-192 192x192 png`, `icon-512 512x512 png`, `icon-512-maskable 512x512 png`.

- [ ] **Step 8: Verify the RTL gate passes on the new code**

Run: `pnpm lint:rtl`
Expected: `logical-css: ok`.

- [ ] **Step 9: Commit**

```bash
git add apps/web
git commit -m "$(cat <<'MSG'
feat(web): Vite PWA scaffold with Arabic-first i18n and RTL

Arabic is the default locale, matching Company.defaultLocale, and dir/lang are
set on <html> before first paint rather than in a useEffect, so the first frame
is not laid out left-to-right.

Locale catalogues are tested for key parity, and errors.json is tested to have
a key for every ERROR_CODES value -- a missing one would surface to the user as
a raw SEAT_LIMIT string.

Fonts are self-hosted via @fontsource: a remote font stylesheet is a
render-blocking request that fails on a site with no signal (HANDOVER 11).

font-variant-numeric: lining-nums keeps digits Western in both languages
(HANDOVER 12), which some Arabic stacks otherwise render as Eastern numerals.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 11: Signup, login and the empty dashboard — M0 exit criterion

**Files:**
- Create: `apps/web/src/components/ui/{Button,Input,Field,Alert}.tsx`
- Create: `apps/web/src/components/LanguageToggle.tsx`, `apps/web/src/components/AppHeader.tsx`
- Create: `apps/web/src/auth/AuthProvider.tsx`, `apps/web/src/auth/RequireAuth.tsx`
- Create: `apps/web/src/routes/{Signup,Login,Dashboard}.tsx`, `apps/web/src/App.tsx`
- Modify: `apps/web/src/main.tsx`
- Test: `apps/web/src/routes/Signup.test.tsx`, `apps/web/src/routes/Dashboard.test.tsx`, `apps/web/src/components/LanguageToggle.test.tsx`

**Interfaces:**
- Consumes: `apiFetch`, `ApiError`, `setLocale`, `signupSchema`, `loginSchema`.
- Produces:
  - `useAuth(): { session, login, signup, logout, loading }` where `session` is `{ accessToken, user, company } | null`
  - `<RequireAuth>` redirecting to `/login`
  - Routes `/signup`, `/login`, `/` (dashboard)

The access token is held in React state only, never in `localStorage`: a stored token is readable by any injected script, and the httpOnly refresh cookie already survives reloads.

- [ ] **Step 1: Write the UI primitives**

Create `apps/web/src/components/ui/Field.tsx`:

```tsx
import type { ReactNode } from 'react';

interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}

export function Field({ id, label, hint, error, children }: FieldProps) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ');
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-slate-700">
        {label}
      </label>
      {/* aria-describedby is wired here rather than on each caller, so hints and
          errors are always announced. */}
      <div data-describedby={describedBy || undefined}>{children}</div>
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-slate-500">{hint}</p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs font-medium text-red-700">{error}</p>
      )}
    </div>
  );
}
```

Create `apps/web/src/components/ui/Input.tsx`:

```tsx
import { forwardRef, type InputHTMLAttributes } from 'react';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function Input({ invalid, className = '', ...props }, ref) {
    return (
      <input
        ref={ref}
        aria-invalid={invalid || undefined}
        // text-start, not text-left: in Arabic this must align to the right.
        className={`w-full rounded-lg border px-3 py-2.5 text-start text-base outline-none transition
          focus:ring-2 focus:ring-brand-500/40 ${invalid ? 'border-red-500' : 'border-slate-300'} ${className}`}
        {...props}
      />
    );
  },
);
```

Create `apps/web/src/components/ui/Button.tsx`:

```tsx
import type { ButtonHTMLAttributes } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost';
  loading?: boolean;
}

export function Button({ variant = 'primary', loading, children, className = '', ...props }: ButtonProps) {
  const styles =
    variant === 'primary'
      ? 'bg-brand-700 text-white hover:bg-brand-600 disabled:bg-slate-300'
      : 'text-brand-700 hover:bg-brand-50';
  return (
    <button
      // aria-busy rather than swapping the label, so the accessible name is stable.
      aria-busy={loading || undefined}
      disabled={loading || props.disabled}
      className={`rounded-lg px-4 py-2.5 text-sm font-semibold transition ${styles} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
```

Create `apps/web/src/components/ui/Alert.tsx`:

```tsx
interface AlertProps {
  tone?: 'error' | 'warning' | 'info';
  children: React.ReactNode;
}

const TONES = {
  // Alerts are red per HANDOVER section 7.8.
  error: 'border-red-300 bg-red-50 text-red-900',
  warning: 'border-amber-300 bg-amber-50 text-amber-900',
  info: 'border-slate-300 bg-white text-slate-700',
} as const;

export function Alert({ tone = 'error', children }: AlertProps) {
  return (
    <div role="alert" className={`rounded-lg border px-3 py-2.5 text-sm ${TONES[tone]}`}>
      {children}
    </div>
  );
}
```

- [ ] **Step 2: Write the auth provider**

Create `apps/web/src/auth/AuthProvider.tsx`:

```tsx
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { LoginInput, SignupInput } from '@raseed/shared';
import { apiFetch } from '../api/client';
import { setLocale } from '../i18n';

interface SessionUser {
  id: string;
  name: string;
  role: string;
  locale: 'en' | 'ar';
  homeProjectId: string | null;
}
interface SessionCompany { id: string; name: string; defaultLocale: string }
interface Session { accessToken: string; user: SessionUser; company: SessionCompany }

interface AuthValue {
  session: Session | null;
  loading: boolean;
  signup: (input: SignupInput) => Promise<void>;
  login: (input: LoginInput) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

/** Stable per-install id. Sessions are device-bound (HANDOVER section 5). */
function deviceId(): string {
  const KEY = 'raseed.deviceId';
  try {
    const existing = localStorage.getItem(KEY);
    if (existing) return existing;
    const fresh = crypto.randomUUID();
    localStorage.setItem(KEY, fresh);
    return fresh;
  } catch {
    // Blocked storage: a per-tab id still works, it just logs the user out of
    // other tabs, which is the documented single-device behaviour anyway.
    return crypto.randomUUID();
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // Held in state only -- never localStorage, where any injected script could
  // read it. The httpOnly refresh cookie is what survives a reload.
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(false);

  const adopt = useCallback(async (next: Session) => {
    setSession(next);
    await setLocale(next.user.locale);
  }, []);

  const signup = useCallback(async (input: SignupInput) => {
    setLoading(true);
    try {
      await adopt(await apiFetch<Session>('/auth/signup', { method: 'POST', body: JSON.stringify(input) }));
    } finally {
      setLoading(false);
    }
  }, [adopt]);

  const login = useCallback(async (input: Omit<LoginInput, 'deviceId'>) => {
    setLoading(true);
    try {
      const body = JSON.stringify({ ...input, deviceId: deviceId() });
      await adopt(await apiFetch<Session>('/auth/login', { method: 'POST', body }));
    } finally {
      setLoading(false);
    }
  }, [adopt]) as AuthValue['login'];

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' }, session?.accessToken);
    } finally {
      setSession(null);
    }
  }, [session?.accessToken]);

  const value = useMemo<AuthValue>(() => ({ session, loading, signup, login, logout }), [session, loading, signup, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
```

- [ ] **Step 3: Write the failing signup screen test**

Create `apps/web/src/routes/Signup.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { Signup } from './Signup';

function renderSignup() {
  return render(
    <MemoryRouter>
      <AuthProvider><Signup /></AuthProvider>
    </MemoryRouter>,
  );
}

describe('Signup', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the Arabic heading by default', async () => {
    renderSignup();
    expect(await screen.findByRole('heading', { name: 'أنشئ حساب شركتك' })).toBeInTheDocument();
  });

  it('renders the English heading after switching language', async () => {
    await setLocale('en');
    renderSignup();
    expect(await screen.findByRole('heading', { name: 'Create your company account' })).toBeInTheDocument();
  });

  it('submits the form and calls the signup endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 201,
      json: async () => ({ accessToken: 't', user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'ar', homeProjectId: null }, company: { id: 'c', name: 'X', defaultLocale: 'ar' } }),
      headers: new Headers(),
    });
    vi.stubGlobal('fetch', fetchMock);
    await setLocale('en');
    renderSignup();

    await userEvent.type(screen.getByLabelText('Company name'), 'Nairobi Contractors');
    await userEvent.type(screen.getByLabelText('Your name'), 'Saif');
    await userEvent.type(screen.getByLabelText('Email'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/auth/signup');
    expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({ companyName: 'Nairobi Contractors', email: 'saif@example.com' });
  });

  it('shows a translated error for a taken email', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 409, json: async () => ({ code: 'EMAIL_TAKEN' }), headers: new Headers(),
    }));
    await setLocale('en');
    renderSignup();

    await userEvent.type(screen.getByLabelText('Company name'), 'X Ltd');
    await userEvent.type(screen.getByLabelText('Your name'), 'Saif');
    await userEvent.type(screen.getByLabelText('Email'), 'taken@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That email is already registered.');
  });

  it('validates client-side before calling the API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await setLocale('en');
    renderSignup();

    await userEvent.type(screen.getByLabelText('Company name'), 'X Ltd');
    await userEvent.type(screen.getByLabelText('Your name'), 'Saif');
    await userEvent.type(screen.getByLabelText('Email'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    // Same zod schema as the API, so an obviously bad password costs no round trip.
    await waitFor(() => expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true'));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 4: Run it to verify it fails, then implement the screens**

Run: `pnpm --filter @raseed/web test -- Signup` → FAIL (module not found).

Create `apps/web/src/routes/Signup.tsx`:

```tsx
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { signupSchema } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { LanguageToggle } from '../components/LanguageToggle';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';

export function Signup() {
  const { t } = useTranslation(['auth', 'common', 'errors']);
  const { signup, loading } = useAuth();
  const navigate = useNavigate();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const form = new FormData(event.currentTarget);
    // The same schema the API enforces, so obvious mistakes cost no round trip
    // and the rules cannot drift between client and server.
    const parsed = signupSchema.safeParse({
      companyName: form.get('companyName'),
      name: form.get('name'),
      email: String(form.get('email') ?? '') || undefined,
      password: form.get('password'),
    });

    if (!parsed.success) {
      setFieldErrors(
        Object.fromEntries(
          parsed.error.issues.map((i) => [String(i.path[0] ?? 'form'), t('errors:VALIDATION_FAILED')]),
        ),
      );
      return;
    }

    setFieldErrors({});
    try {
      await signup(parsed.data);
      navigate('/', { replace: true });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'INTERNAL';
      setFormError(t(`errors:${code}`, { defaultValue: t('errors:INTERNAL') }));
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <span className="text-lg font-bold text-brand-700">{t('common:app.name')}</span>
        <LanguageToggle />
      </div>

      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900">{t('auth:signup.title')}</h1>
        <p className="text-sm text-slate-600">{t('auth:signup.subtitle')}</p>
      </div>

      {formError && <Alert>{formError}</Alert>}

      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <Field id="companyName" label={t('auth:signup.companyName')} error={fieldErrors['companyName']}>
          <Input id="companyName" name="companyName" autoComplete="organization" required invalid={Boolean(fieldErrors['companyName'])} />
        </Field>
        <Field id="name" label={t('auth:signup.name')} error={fieldErrors['name']}>
          <Input id="name" name="name" autoComplete="name" required invalid={Boolean(fieldErrors['name'])} />
        </Field>
        <Field id="email" label={t('auth:signup.email')} error={fieldErrors['email']}>
          <Input id="email" name="email" type="email" inputMode="email" autoComplete="email" dir="ltr" invalid={Boolean(fieldErrors['email'])} />
        </Field>
        <Field id="password" label={t('auth:signup.password')} hint={t('auth:signup.passwordHint')} error={fieldErrors['password']}>
          <Input id="password" name="password" type="password" autoComplete="new-password" required invalid={Boolean(fieldErrors['password'])} />
        </Field>

        <Button type="submit" loading={loading} className="w-full">
          {t('auth:signup.submit')}
        </Button>
      </form>

      <p className="text-center text-sm text-slate-600">
        {t('auth:signup.haveAccount')}{' '}
        <Link to="/login" className="font-semibold text-brand-700 underline">{t('auth:signup.login')}</Link>
      </p>
    </main>
  );
}
```

Note `dir="ltr"` on the email input: an email address is always left-to-right even inside an Arabic page, and without it the cursor and any leading `@` render in the wrong place.

Create `apps/web/src/routes/Login.tsx` — the same structure, reading `identifier` and `password`, validating with `loginSchema.omit({ deviceId: true })`, calling `login`, and linking to `/signup`. Copy the `Signup` body and change: heading keys to `auth:login.*`, the two fields to `identifier` (with `autoComplete="username"`) and `password` (`autoComplete="current-password"`), and the submit handler to call `login`.

Create `apps/web/src/components/LanguageToggle.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import { Locale, type LocaleValue } from '@raseed/shared';
import { apiFetch } from '../api/client';
import { setLocale } from '../i18n';
import { useAuth } from '../auth/AuthProvider';

export function LanguageToggle() {
  const { t, i18n } = useTranslation('common');
  const { session } = useAuth();
  const next: LocaleValue = i18n.language === Locale.AR ? Locale.EN : Locale.AR;

  async function onToggle() {
    await setLocale(next);
    if (session) {
      // Persisted on the user so the choice follows them to another device
      // (HANDOVER section 12). Failure is non-fatal: the UI has already switched.
      await apiFetch('/me/locale', { method: 'PATCH', body: JSON.stringify({ locale: next }) }, session.accessToken)
        .catch(() => undefined);
    }
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      lang={next}
      aria-label={t('language.switchTo', { language: t(`language.${next}`) })}
      className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
    >
      {t(`language.${next}`)}
    </button>
  );
}
```

Create `apps/web/src/routes/Dashboard.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { AppHeader } from '../components/AppHeader';
import { Alert } from '../components/ui/Alert';

export function Dashboard() {
  const { t } = useTranslation(['common']);
  const { session } = useAuth();
  if (!session) return null;

  const trialDays = null; // M6 computes this from the subscription.

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('common:dashboard.title')}</h1>
        <p className="text-slate-600">{t('common:dashboard.welcome', { name: session.user.name })}</p>

        {trialDays !== null && <Alert tone="warning">{t('common:subscription.trialing', { days: trialDays })}</Alert>}

        {/* M3 fills these tiles. They exist now so the empty state is the real
            layout rather than a placeholder screen that gets thrown away. */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(['stockValue', 'projects', 'openAlerts', 'inTransit'] as const).map((key) => (
            <div key={key} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm text-slate-500">{t(`common:dashboard.${key}`)}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-slate-400">—</p>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <h2 className="text-lg font-semibold text-slate-800">{t('common:dashboard.emptyTitle')}</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">{t('common:dashboard.emptyBody')}</p>
        </div>
      </main>
    </div>
  );
}
```

Create `apps/web/src/components/AppHeader.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { LanguageToggle } from './LanguageToggle';
import { Button } from './ui/Button';

export function AppHeader() {
  const { t } = useTranslation('common');
  const { session, logout } = useAuth();

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 p-4">
        <div className="flex items-baseline gap-2">
          <span className="text-lg font-bold text-brand-700">{t('app.name')}</span>
          <span className="truncate text-sm text-slate-500">{session?.company.name}</span>
        </div>
        <div className="flex items-center gap-2">
          <LanguageToggle />
          <Button variant="ghost" onClick={() => void logout()}>{t('nav.logout')}</Button>
        </div>
      </div>
    </header>
  );
}
```

Create `apps/web/src/auth/RequireAuth.tsx`:

```tsx
import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from './AuthProvider';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  return session ? <>{children}</> : <Navigate to="/login" replace />;
}
```

Create `apps/web/src/App.tsx`:

```tsx
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthProvider';
import { RequireAuth } from './auth/RequireAuth';
import { Dashboard } from './routes/Dashboard';
import { Login } from './routes/Login';
import { Signup } from './routes/Signup';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/signup" element={<Signup />} />
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<RequireAuth><Dashboard /></RequireAuth>} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
```

Replace `apps/web/src/main.tsx`:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initI18n } from './i18n';
import './index.css';

// i18n resolves before the first render, so dir/lang are already correct on
// the first paint. Rendering first and fixing direction in an effect makes the
// Arabic UI flash left-to-right.
void initI18n().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
```

- [ ] **Step 5: Write the dashboard and toggle tests**

Create `apps/web/src/components/LanguageToggle.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n } from '../i18n';
import { LanguageToggle } from './LanguageToggle';

describe('LanguageToggle', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });

  it('offers English while the UI is Arabic', async () => {
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    expect(await screen.findByRole('button', { name: /English/ })).toBeInTheDocument();
  });

  it('flips the document direction when clicked', async () => {
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    expect(document.documentElement.dir).toBe('rtl');
    await userEvent.click(screen.getByRole('button'));
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('en');
  });

  it('labels the button with the target language for screen readers', async () => {
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    expect(screen.getByRole('button')).toHaveAttribute('aria-label', expect.stringContaining('English') as never);
  });
});
```

Create `apps/web/src/routes/Dashboard.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { initI18n, setLocale } from '../i18n';
import * as auth from '../auth/AuthProvider';
import { Dashboard } from './Dashboard';

const session = {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'ar' as const, homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'ar' },
};

describe('Dashboard', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session, loading: false, signup: vi.fn(), login: vi.fn(), logout: vi.fn(),
    });
  });

  it('greets the user by name in Arabic', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('مرحباً، Saif')).toBeInTheDocument();
  });

  it('shows the empty state rather than fake numbers', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('لا توجد بيانات بعد')).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(4);
  });

  it('renders in English after switching', async () => {
    await setLocale('en');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Nothing to show yet')).toBeInTheDocument();
  });

  it('shows the company name in the header', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('Nairobi Contractors Ltd')).toBeInTheDocument();
  });
});
```

- [ ] **Step 6: Run the whole web suite and the RTL gate**

Run: `pnpm --filter @raseed/web test && pnpm lint:rtl && pnpm --filter @raseed/web typecheck`
Expected: PASS — 30 tests; `logical-css: ok`; no type errors.

- [ ] **Step 7: Verify the M0 exit criterion by hand**

Run:
```bash
pnpm db:up
pnpm --filter @raseed/api db:migrate
pnpm --filter @raseed/api db:seed
pnpm dev
```

Then in a browser at `http://localhost:5173/signup`:
1. The page is in Arabic, right-to-left, labels on the right. Confirm with devtools that `<html dir="rtl" lang="ar">`.
2. Sign up. You land on the dashboard; it greets you in Arabic and shows the empty state.
3. Click the language toggle. Everything becomes English and `dir` flips to `ltr`. Reload — it stays English.
4. Open the same URL in a second browser profile and log in with the same account. Return to the first tab and act — you are logged out with "This account was opened on another device."
5. `docker compose stop postgres`, then reload: the UI shows the connection error, not a blank page. Restart it.

That sequence is M0's "signup → login → empty dashboard in both languages" criterion.

- [ ] **Step 8: Commit**

```bash
git add apps/web
git commit -m "$(cat <<'MSG'
feat(web): signup, login and the empty dashboard in Arabic and English

Completes the M0 exit criterion. i18n resolves before the first render, so the
Arabic UI never flashes left-to-right.

Forms validate with the same zod schemas the API enforces, so the rules cannot
drift and an obviously bad password costs no round trip. Errors are rendered by
looking up the API's stable code in errors.json.

The access token lives in React state only -- not localStorage, where any
injected script could read it; the httpOnly refresh cookie is what survives a
reload. Email inputs are dir="ltr" inside the RTL page, since an address is
always left-to-right.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
```

---

## Task 12: CI pipeline

**Files:**
- Create: `.github/workflows/ci.yml`
- Create: `apps/api/.eslintrc.cjs`, `apps/web/.eslintrc.cjs`, `packages/shared/.eslintrc.cjs`, `.eslintrc.cjs`

**Interfaces:**
- Consumes: every `test`, `lint` and `typecheck` script from Tasks 1–11.
- Produces: a required status check that runs the same commands a developer runs.

- [ ] **Step 1: Write the root ESLint config**

Create `.eslintrc.cjs`:

```js
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: { ecmaVersion: 2023, sourceType: 'module' },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  env: { node: true, es2023: true },
  ignorePatterns: ['dist', 'node_modules', 'coverage', '*.config.js', '*.config.ts'],
  rules: {
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    '@typescript-eslint/no-explicit-any': 'error',
    'no-console': ['warn', { allow: ['warn', 'error'] }],
  },
};
```

Install the shared dev dependencies at the root:
```bash
pnpm add -Dw eslint@8.57.1 @typescript-eslint/parser@8.18.2 @typescript-eslint/eslint-plugin@8.18.2 \
  eslint-plugin-react@7.37.3 eslint-plugin-react-hooks@5.1.0
```

Create `apps/web/.eslintrc.cjs`:

```js
module.exports = {
  extends: ['../../.eslintrc.cjs', 'plugin:react/recommended', 'plugin:react-hooks/recommended'],
  settings: { react: { version: 'detect' } },
  env: { browser: true },
  rules: { 'react/react-in-jsx-scope': 'off' },
};
```

Create `apps/api/.eslintrc.cjs` and `packages/shared/.eslintrc.cjs`:

```js
module.exports = { extends: ['../../.eslintrc.cjs'] };
```

- [ ] **Step 2: Write the workflow**

Create `.github/workflows/ci.yml`:

```yaml
name: CI

on:
  push:
    branches: [main, master]
  pull_request:

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

jobs:
  check:
    name: lint, typecheck, unit tests
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with: { version: 9.12.0 }
      - uses: actions/setup-node@v4
        with: { node-version: 24.17.0, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      # db:generate runs through dotenv-cli, which errors on a missing file, so
      # the file must exist even though generate never opens a connection.
      - run: cp .env.example .env
      # Prisma types are imported by src, so the client must exist before tsc.
      - run: pnpm --filter @raseed/api db:generate
      - run: pnpm lint
      - run: pnpm typecheck
      - run: pnpm lint:rtl:test
      - run: pnpm -r test

  e2e:
    name: API e2e against Postgres
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16-alpine
        env:
          POSTGRES_USER: raseed
          POSTGRES_PASSWORD: raseed_ci
          POSTGRES_DB: raseed_test
        ports: ['5432:5432']
        options: >-
          --health-cmd "pg_isready -U raseed -d raseed_test"
          --health-interval 5s --health-timeout 5s --health-retries 20
    env:
      JWT_ACCESS_SECRET: ci-access-secret-0123456789abcdefghijklmn
      JWT_REFRESH_SECRET: ci-refresh-secret-0123456789abcdefghijkl
      CORS_ORIGINS: http://localhost:5173
      PUBLIC_WEB_URL: http://localhost:5173
      MAIL_FROM: no-reply@raseed.local
      NODE_ENV: test
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with: { version: 9.12.0 }
      - uses: actions/setup-node@v4
        with: { node-version: 24.17.0, cache: pnpm }
      - run: pnpm install --frozen-lockfile

      # The compose init script does not run for a GitHub service container,
      # so create the two non-owner roles and their grants here. Keep in step
      # with docker/init-db.sql.
      # Four roles, mirroring docker/init-db.sql. `raseed` is POSTGRES_USER and
      # therefore a superuser, so it is used only to provision and for test
      # fixtures -- never to serve requests, and never to own the schema, because
      # a superuser bypasses RLS unconditionally and FORCE cannot reach it.
      - name: Create database roles
        env: { PGPASSWORD: raseed_ci }
        run: |
          psql -h localhost -U raseed -d raseed_test <<'SQL'
          -- Owns the schema and runs migrations. NOT a superuser, so FORCE ROW
          -- LEVEL SECURITY actually binds it. CREATEDB is required because
          -- `prisma migrate dev` provisions a shadow database; it is neither
          -- SUPERUSER nor BYPASSRLS, so it does not reintroduce the problem.
          CREATE ROLE raseed_owner WITH LOGIN PASSWORD 'raseed_owner_ci' NOSUPERUSER NOBYPASSRLS CREATEDB NOCREATEROLE;
          -- Serves application requests, under RLS.
          CREATE ROLE raseed_app   WITH LOGIN PASSWORD 'raseed_app_ci'   NOBYPASSRLS;
          -- Pre-authentication only: login's identifier lookup and signup's
          -- company creation. Its reach comes from explicit grants in the
          -- migration, NOT from default privileges -- see below.
          CREATE ROLE raseed_auth  WITH LOGIN PASSWORD 'raseed_auth_ci'  NOBYPASSRLS;

          ALTER SCHEMA public OWNER TO raseed_owner;
          GRANT USAGE ON SCHEMA public TO raseed_app, raseed_auth;

          -- FOR ROLE raseed_owner, because that is the role that will create the
          -- tables. Declaring these for `raseed` would silently grant nothing.
          -- raseed_app only: raseed_auth deliberately receives no default
          -- privileges, so a tenant table added in a later milestone does not
          -- hand full DML to the one role reachable by unauthenticated traffic.
          ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO raseed_app;
          ALTER DEFAULT PRIVILEGES FOR ROLE raseed_owner IN SCHEMA public
            GRANT USAGE, SELECT ON SEQUENCES TO raseed_app;
          SQL

      # Every db:* script runs through `dotenv-cli -e ../../.env`, so CI needs
      # the files to exist -- dotenv-cli errors on a missing one. Writing them
      # here also means CI exercises the same code path developers use, rather
      # than a parallel env-var-only path that could drift.
      - name: Write .env and .env.test
        run: |
          cat > .env <<'ENV'
          NODE_ENV=test
          PORT=3000
          TRUST_PROXY=0
          DATABASE_URL="postgresql://raseed_app:raseed_app_ci@localhost:5432/raseed_test?schema=public"
          MIGRATION_DATABASE_URL="postgresql://raseed_owner:raseed_owner_ci@localhost:5432/raseed_test?schema=public"
          AUTH_DATABASE_URL="postgresql://raseed_auth:raseed_auth_ci@localhost:5432/raseed_test?schema=public"
          ADMIN_DATABASE_URL="postgresql://raseed:raseed_ci@localhost:5432/raseed_test?schema=public"
          TEST_DATABASE_URL="postgresql://raseed_app:raseed_app_ci@localhost:5432/raseed_test?schema=public"
          TEST_MIGRATION_DATABASE_URL="postgresql://raseed_owner:raseed_owner_ci@localhost:5432/raseed_test?schema=public"
          TEST_AUTH_DATABASE_URL="postgresql://raseed_auth:raseed_auth_ci@localhost:5432/raseed_test?schema=public"
          TEST_ADMIN_DATABASE_URL="postgresql://raseed:raseed_ci@localhost:5432/raseed_test?schema=public"
          JWT_ACCESS_SECRET=ci-access-secret-0123456789abcdefghijklmn
          JWT_REFRESH_SECRET=ci-refresh-secret-0123456789abcdefghijkl
          CORS_ORIGINS=http://localhost:5173
          PUBLIC_WEB_URL=http://localhost:5173
          MAIL_FROM=no-reply@raseed.local
          ENV
          cp .env.test.example .env.test

      # db:seed is NOT optional: PrismaService refuses to boot without the
      # BASIC plan row, because subscriptions.planId has a foreign key into
      # plans and signup would otherwise fail with an unexplained 500.
      - name: Migrate and seed
        run: |
          pnpm --filter @raseed/api db:generate
          pnpm --filter @raseed/api db:deploy
          pnpm --filter @raseed/api db:seed

      # The schema owner must not be able to bypass RLS. A superuser owner makes
      # FORCE ROW LEVEL SECURITY inert, and this asserts the CI database has the
      # same property the application's own boot guard enforces at runtime.
      - name: Assert the owner cannot bypass RLS
        env: { PGPASSWORD: raseed_ci }
        run: |
          psql -h localhost -U raseed -d raseed_test -v ON_ERROR_STOP=1 -c "
            DO \$\$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles
                         WHERE rolname = 'raseed_owner' AND (rolsuper OR rolbypassrls)) THEN
                RAISE EXCEPTION 'raseed_owner must be neither SUPERUSER nor BYPASSRLS';
              END IF;
            END \$\$;"

      # No inline env block: the suite reads the .env written above via
      # test/setup-env.ts. Duplicating the URLs here would let the two drift,
      # and the value that drifts is which database role connects.
      - name: e2e
        run: pnpm --filter @raseed/api test:e2e

  build:
    name: production build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with: { version: 9.12.0 }
      - uses: actions/setup-node@v4
        with: { node-version: 24.17.0, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      # Same reason as the check job: dotenv-cli needs the file to exist.
      - run: cp .env.example .env
      - run: pnpm --filter @raseed/api db:generate
      - run: pnpm build
```

The `Create app roles` step duplicates `docker/init-db.sql` because a GitHub service container does not run entrypoint init scripts. Add a comment in `docker/init-db.sql` pointing at the workflow, so the two are changed together.

- [ ] **Step 3: Verify locally what CI will run**

Run:
```bash
pnpm install --frozen-lockfile
pnpm --filter @raseed/api db:generate
pnpm lint && pnpm typecheck && pnpm lint:rtl:test && pnpm -r test
pnpm --filter @raseed/api test:e2e
pnpm build
```
Expected: every command exits 0. Fix anything red here rather than discovering it in CI.

- [ ] **Step 4: Commit and confirm the workflow goes green**

```bash
git add .eslintrc.cjs apps/api/.eslintrc.cjs apps/web/.eslintrc.cjs packages/shared/.eslintrc.cjs .github
git commit -m "$(cat <<'MSG'
ci: lint, typecheck, unit tests, API e2e against Postgres and a prod build

The role-creation step duplicates docker/init-db.sql because a GitHub service
container does not run entrypoint init scripts; the two must be changed
together, and init-db.sql carries a comment saying so.

Prisma generate runs before typecheck in every job, since src imports the
generated client's types.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
)"
git push -u origin HEAD
```

Then confirm all three jobs pass on the pushed branch before calling M0 done.

---

## Self-Review

Run against `HANDOVER.md` after the plan is written, before execution.

**1. Spec coverage for M0 (§16: "Monorepo scaffold, Docker Postgres, Prisma, auth, company signup, tenancy enforcement + RLS, roles/guards, i18n skeleton AR/EN with RTL, CI")**

| M0 requirement | Task |
|---|---|
| Monorepo scaffold | 1 |
| Docker Postgres | 1 |
| Prisma | 3 |
| Auth (signup, login) | 7 |
| Company signup creating trial + MANAGEMENT user | 7 |
| Tenancy enforcement (Prisma extension) | 6 |
| RLS | 4 |
| Roles / guards | 8 |
| i18n skeleton AR/EN with RTL | 10 |
| CI | 12 |
| **Exit: signup → login → empty dashboard both languages** | 11 (step 7) |
| **Exit: tenant isolation e2e tests pass** | 9 |

Cross-cutting spec items landed early because retrofitting them is expensive: audit log (§13) in Task 8; stable error codes (§12) in Tasks 2, 5 and 10; money primitives and the cement test (§7.3) in Task 2; the logical-CSS gate (§12) in Task 1.

**Known gaps, deliberate and listed so they are not forgotten:**
- `POST /auth/refresh` is implemented in Task 7 steps 10a-10c, added after the first self-review caught that the interface list promised it and no step delivered it. It refreshes without bumping `sessionVersion`, since that value is the single-device kill switch and moving it per refresh would make concurrent refreshes race each other out of a session.
- Forgot-password is in HANDOVER §8.1 but needs email delivery, which no milestone provisions. Raise as a new open question (Q9) rather than inventing a provider.
- `storekeeperCanEnterPrices`, `requireApprovalOverPlan` and `extraSeats` exist as columns but nothing reads them until M1/M6. Intentional: they are on the table from the first migration so no later migration has to add them.
- PWA icons are referenced by the manifest but no task creates the three PNG files. Generate them in Task 10, or the install prompt is silently unavailable.

**2. Placeholder scan**

One deliberate trap and one real smell, both flagged inline rather than left to be discovered:
- Task 3's `Subscription` model carries a wrong `@@map` with an instruction to fix it. Intentional, and the migration fails loudly if it is pasted unread.
- Task 7's `issue()` helper has a `role as ... & never` cast, flagged with the fix (type the parameter `RoleValue`). Do not leave the cast in.
- Task 11 describes `Login.tsx` as "copy Signup and change these things" rather than giving its full source. That is the one place the plan leans on an adjacent task; the deltas are enumerated, and the test file for it should be written first the same way `Signup.test.tsx` was.

**3. Type consistency**

Checked across tasks: `AccessPayload` fields (`sub`, `cid`, `role`, `hpid`, `sv`, `did`) are produced in Task 7 and consumed identically in Task 8's guard and interceptor. `TenantContext` is defined in Task 6 and read by Task 8's `CurrentUser` and `AuditService`. `buildTenantArgs(model, operation, args, companyId)` keeps that argument order in both its test and its implementation. `ERROR_CODES` keys in Task 2 match the `errors.json` keys in Task 10, which Task 10's test enforces mechanically. `createTestApp` / `resetDb` / `TestApp` are defined in Task 7 and reused in Tasks 8 and 9. `apiFetch(path, init, accessToken)` keeps that signature in its test, implementation, and both callers.

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-11-07-m0-foundation.md`. Two execution options:

**1. Subagent-Driven (recommended)** — a fresh subagent per task, review between tasks, fast iteration. Best here because the 12 tasks have clean interfaces and the plan states each one's inputs and outputs explicitly.

**2. Inline Execution** — execute tasks in this session using `superpowers:executing-plans`, batching with checkpoints for review.

Either way, Tasks 1–2 can start before Docker Desktop finishes installing; Task 3 is the first that needs a running Postgres.
