# 19 Code Quality and Architecture

## Monorepo
- [ ] pnpm workspaces: `apps/api`, `apps/web`, `packages/shared` as specified
- [ ] pnpm recursive scripts for build, test, lint across packages (Turborepo optional for caching)
- [ ] Node and pnpm versions pinned (`.nvmrc`, `packageManager`)
- [ ] Shared package has no runtime dependency on API or web code

## TypeScript
- [ ] `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` where practical
- [ ] No `any`; `unknown` with narrowing
- [ ] Shared Zod schemas are the single source of types for DTOs
- [ ] Enums (roles, movement types, error codes, statuses) defined once in shared

## API architecture (NestJS)
- [ ] Module per domain: auth, tenancy, catalog, projects, users, movements, valuation, transfers, plans-vs-actual, assets, alerts, reports, imports, exports, subscriptions, payments, audit, platform-admin, sync
- [ ] Controllers thin; business rules in services; valuation as pure functions
- [ ] No Prisma calls from controllers
- [ ] Transactions handled through one helper that also sets tenant context
- [ ] Domain events (movement posted, transfer received, price set) used to trigger alerts and replays rather than scattered calls
- [ ] Config validated at boot

## Web architecture (React + Vite)
- [ ] Feature folders mirror API domains
- [ ] Server state through one API layer (`apps/web/src/api`); local UI state in components
- [ ] Offline data layer (Dexie + outbox) isolated behind one module
- [ ] Permission checks in the UI use the same permission matrix as the API (shared)
- [ ] No business calculations in the client beyond pre-validation (spec: formulas protected)

## Linting and formatting
- [ ] ESLint with TypeScript, React, React Hooks, jsx-a11y, import rules
- [ ] ESLint 8 is end-of-life: plan the move to ESLint 9 flat config
- [ ] Rule or check banning hardcoded UI strings and physical direction utilities
- [ ] Prettier with Tailwind plugin
- [ ] Pre-commit hooks (lint-staged); CI fails on warnings

## Database and migrations
- [ ] Prisma migrations committed; no `db push` outside local prototyping
- [ ] Every migration reviewed for locking and backward compatibility (checklist 20)
- [ ] RLS policies, triggers, and role grants managed in migrations (raw SQL migrations as needed)

## Documentation
- [ ] `README.md`: setup, scripts, environments, architecture overview
- [ ] `CLAUDE.md`: points to handover, decisions, and these checklists
- [ ] `docs/DECISIONS.md` ADRs kept current (spec requirement)
- [ ] `docs/reports.md` calculation definitions
- [ ] `docs/runbooks/` operational procedures
- [ ] `docs/glossary-ar-en.md` domain terms

## Verify before done
- [ ] `tsc --noEmit` clean across workspaces
- [ ] Lint clean with zero warnings
- [ ] knip output: no unused files, exports, or dependencies
- [ ] Fresh clone to running app following README only
