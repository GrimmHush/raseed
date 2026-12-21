# Raseed Checklists

Quality and best-practice checklists for Raseed, the multi-tenant warehouse and project inventory SaaS (NestJS 10 + Prisma 6 + PostgreSQL 16 API, React 18 + Vite 6 + Tailwind 3 PWA with Dexie, Caddy web image, Paystack, Railway target). Put this folder at `docs/checklists/` and reference it from `CLAUDE.md`.

## Relationship to the handover spec

`HANDOVER.md` at the repo root (the build brief), with `docs/DECISIONS.md` and the milestone close-outs, defines **what** Raseed does: business rules, roles, plans, valuation, transfers. These checklists define **how well** it must be built. If a checklist item conflicts with the handover, the handover wins on business rules; raise the conflict in `docs/DECISIONS.md` and ask.

## How Claude Code should use these

1. Read every checklist before starting a milestone. Each milestone (M0 to M7) should leave the relevant items done, not deferred.
2. Build items in from the start. Tenancy, i18n, security, and decimal money cannot be retrofitted cheaply.
3. A checklist is complete only when its **Verify before done** section has been run and evidence reported (test output, scores, screenshots, query plans).
4. Mark non-applicable items `N/A` with a one-line reason. Never delete items.
5. Items marked **[owner]** need a decision from Saif or the business partner. Collect them in `docs/DECISIONS.md`; do not invent answers.
6. Items marked **[v1]** block the pilot launch. Unmarked items should be done before general availability.

## Checklists

Start with `00-AUDIT-2026-12-22.md`, the third full pass (after M26 was released): every open line classed as Decided, Recurring, Owner, In flight or To build, with the next milestones proposed. `00-AUDIT-2026-12-18.md` is the second (after M21): the pilot gate, the gaps to GA and the owner's list. `00-AUDIT.md` is the first: the status of every checklist against the code as of 2026-12-07 (after M7), with gaps 29–37 added on 2026-12-10 from the business partner's feedback. Items added then are tagged *(added 2026-12-10, partner feedback)*.

| # | File | Covers |
|---|------|--------|
| 01 | `01-product-ux-and-app-design.md` | Entry flows, tables, dashboards, states, feedback, design system |
| 02 | `02-accessibility.md` | WCAG 2.2 AA for an app: forms, tables, dialogs, charts, toasts |
| 03 | `03-frontend-performance.md` | Bundle, code splitting, long lists, rendering, IndexedDB |
| 04 | `04-backend-and-database-performance.md` | Indexes, queries, pagination, p95 targets, jobs, pooling |
| 05 | `05-devices-browsers-and-pwa-install.md` | Low-end Android, iOS PWA limits, install, browsers |
| 06 | `06-internationalization-and-rtl.md` | Arabic/English, RTL, numbers, dates, PDFs, translations |
| 07 | `07-offline-first-and-sync.md` | Service worker, outbox, idempotency, conflicts, storage limits |
| 08 | `08-authentication-and-sessions.md` | Passwords, tokens, refresh rotation, single device, reset, 2FA |
| 09 | `09-authorization-and-multi-tenancy.md` | Roles, guards, RLS, IDOR, plan limits, platform admin |
| 10 | `10-application-security.md` | OWASP Top 10 / API Top 10, headers, uploads, PDF rendering, secrets |
| 11 | `11-data-integrity-and-financial-correctness.md` | Decimals, append-only ledger, replay, concurrency, idempotency |
| 12 | `12-api-design.md` | REST conventions, errors, validation, pagination, OpenAPI |
| 13 | `13-billing-and-subscriptions.md` | State machine, payments, webhooks, M-Pesa, proration, invoices, tax |
| 14 | `14-imports-exports-and-reports.md` | Excel import, exports, CSV injection, Arabic PDFs, async jobs |
| 15 | `15-privacy-legal-and-compliance.md` | Kenya DPA, ODPC, terms, DPA with customers, retention, eTIMS |
| 16 | `16-observability-and-reliability.md` | Logs, errors, metrics, alerts, uptime, SLOs, status page |
| 17 | `17-backups-and-disaster-recovery.md` | Backups, restore drills, PITR, RPO/RTO, tenant-level recovery |
| 18 | `18-testing-and-qa.md` | Unit, e2e, tenancy tests, property tests, E2E, load, manual QA |
| 19 | `19-code-quality-and-architecture.md` | Monorepo, module boundaries, typing, ADRs, docs |
| 20 | `20-devops-ci-cd-and-environments.md` | CI, environments, migrations, deploys, rollbacks, Railway |
| 21 | `21-onboarding-support-and-customer-success.md` | Trial activation, guides, help, support channels, changelog |
| 22 | `22-product-analytics.md` | Activation, retention, feature usage, privacy-safe tracking |
| 23 | `23-marketing-site-and-launch.md` | Landing page, pricing page, SEO, launch readiness |
| 24 | `24-ongoing-operations-and-maintenance.md` | Weekly to yearly upkeep, tenant ops, dependency hygiene |

Best practices current as of December 2026 (WCAG 2.2, OWASP Top 10 2025, OWASP API Security Top 10 2023, Core Web Vitals LCP/INP/CLS).

## Release gates

- **Pilot (first tenant, migrated data):** every `[v1]` item done and verified.
- **General availability (public signups and billing):** every item done or marked N/A with reason.
