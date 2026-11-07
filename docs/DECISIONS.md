# Decisions (lightweight ADRs)

Every non-obvious choice made while building goes here, newest first.
Format: **D-NNN — Title** / Date / Status / Context / Decision / Consequences.

Open questions from `HANDOVER.md` section 18 are tracked at the bottom until answered.

---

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

---

## D-002 — Product name is "Raseed"; domain deferred

**Date:** 2026-11-07
**Status:** Accepted

**Context.** Open question Q7 needed an answer before package names, the PWA manifest and
the email sender could be written. Saif confirmed the product name is **Raseed**
(Arabic رصيد, "balance") and that no domain is registered yet.

**Decision.** Scope packages as `@raseed/api`, `@raseed/web`, `@raseed/shared`. App title
comes from the i18n catalogues (`en: "Raseed"`, `ar: "رصيد"`), never a hardcoded string.
Because no domain exists, every absolute URL and the mail sender address come from
environment variables (`PUBLIC_WEB_URL`, `MAIL_FROM`) with local-dev defaults
(`http://localhost:5173`, `no-reply@raseed.local`). No domain is baked into source.

**Consequences.** Registering the domain later is a change to deployment environment
variables and the two manifest icon URLs — not a code change. The package scope `@raseed/*`
is independent of the domain, so it stays correct whatever domain is bought.

---

## D-001 — Local development database runs in Docker Compose

**Date:** 2026-11-07
**Status:** Accepted

**Context.** `HANDOVER.md` section 2 fixes local dev on Docker Compose (Postgres).
The development machine had neither Docker nor a native Postgres installed, and
Windows 11 Home requires WSL2 before Docker Desktop will run.

**Decision.** Keep the spec as written. `docker-compose.yml` at the repo root provides
Postgres 16 with two databases (`inventory_dev`, `inventory_test`). WSL2 + Docker
Desktop are documented as developer prerequisites in the README rather than worked
around.

**Consequences.** Prod (Railway Postgres) and local dev run the same major version.
The Jest e2e suite gets a disposable database it may truncate freely. Cost: a
one-time admin install + reboot per developer machine.

---

## Open questions (HANDOVER.md section 18)

Each carries the working assumption used until Saif answers. Code written against an
assumption must reference the question id in a comment so it is findable later.

| Id | Question | Working assumption | Blocks |
|---|---|---|---|
| Q1 | Do MANAGEMENT / STORES_MANAGER users consume one of a project's 3 seats? | Yes — every user consumes a seat in exactly one home project; company-wide roles still get cross-project visibility. (Stated in HANDOVER 18.) | M1 seat enforcement |
| Q2 | ACCOUNTANT scope: one project or all? | Assigned project(s), via an explicit join table so either answer is supportable without a schema change. | M1 roles |
| Q3 | Multiple stores per project? | One store per project in v1. `Movement.projectId` is the store key; a future `storeId` would be an additive migration. | M1 ledger |
| Q4 | Payment provider: Paystack, IntaSend or Pesapal? | Unresolved. `PaymentProvider` interface written first; no provider implemented until answered. | M6 |
| Q5 | Expiry: per-receipt date, or full lot/batch FEFO? | Per-receipt `expiryDate` only (HANDOVER 7.2). Batch tracking deferred. | M3 alerts |
| Q6 | RETURN_FROM_SITE valuation: original issue cost or current average? | Current project average cost at the time of return — simpler and always computable. Documented in the valuation engine; revisit if the client wants issue-cost traceability. | M2 valuation |
| Q7 | Product name and domain? | **Answered** 2026-11-07: name is Raseed; domain still unregistered — see D-002. | — |
| Q8 | VAT / KRA eTIMS invoicing for subscription invoices? | Invoices store a nullable `taxAmountKes` and `taxRef` from the start so eTIMS can be added without a data migration. | M6 billing |
