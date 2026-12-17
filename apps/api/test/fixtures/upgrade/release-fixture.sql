-- The CI upgrade job's data (ruling M18-f step 4, D-165): loaded into a database built from the `release` branch's
-- migrations, before this checkout's migrations run on top of it. NOT a migration (it lives outside
-- prisma/migrations, so lint:migrations never reads it), and never run anywhere but the job's throwaway service
-- container.
--
-- Written against the RELEASE schema: `git show origin/release:apps/api/prisma/schema.prisma` (M13 when written,
-- 2026-12-17). When `release` moves, rewrite it against the new release schema (docs/runbooks/release-qa.md §A):
-- a column the release does not have fails the load, and a table a new migration alters needs a row here.
--
-- Content rule: at least one row in every table a migration between release and this checkout alters, backfills or
-- constrains, so each backfill and each new constraint meets data, not an empty table. Read from the migrations
-- 20261214100000 .. 20261217120000:
--   plans                 m15_plan_prices backfills plan_prices from the price columns; m16_carryover drops NOT NULL
--   subscriptions         m15_plan_prices / m15_previous_period_start / m15_earlier_period_starts backfill the period
--                         starts (one row has its paid period still to come, so the earlierPeriodStarts branch runs);
--                         m17_carryover adds cancelsAt
--   companies             m15_country_attempt_outcomes backfills country (KE for Africa/Nairobi only; one of each);
--                         m15_edit_versions adds version
--   users                 m14_last_sign_in, m14_tenant_mfa, m16_legal_acceptance, m17_carryover add columns
--   projects, categories, items                   m15_edit_versions adds version; m15_import_job_tags adds importJobId
--   movements, plan_lines, assets                 m15_import_job_tags adds importJobId, its FK and trigger;
--                                                 m15_movement_value_trigger / m16_carryover add the value rules
--   project_item_settings m15_edit_versions adds version; m17_carryover sizes its sequence from max(version)
--   import_jobs           m15_import_job_tags replaces committed_iff_status and adds reversed_iff_status (one
--                         COMMITTED row, one VALIDATED)
--   sync_commands         m15_sync_type_dispatch replaces sync_commands_type_known
--   payment_attempts      m15_country_attempt_outcomes adds method and UNIQUE (companyId, id)
--   payments              m17c_terms_refunds adds UNIQUE (companyId, id) and the refunds trigger reads it
--   platform_audit_logs   m16_legal_acceptance adds a partial index
--   invoices, audit_logs  no migration touches them; kept because the plan names them and payments need invoices
-- Two companies: A is ACTIVE (monthly, renewed early), B is CANCELLED (annual).
--
-- Loaded as raseed_owner (NOBYPASSRLS, so FORCE ROW LEVEL SECURITY binds it), in one transaction, with the tenant set
-- per company. Every id and updatedAt is written: Prisma fills them client-side, so they have no database default.
-- Dates are relative to now(), so the paid period of company A is still to come whenever the job runs. Names are
-- synthetic; the password hashes are not hashes.

SET TIME ZONE 'UTC';
SET client_encoding = 'UTF8';

-- ---------------------------------------------------------------------------
-- The price list. Not tenant data (no RLS). Prices differ from apps/api/prisma/seed.ts on purpose: after the upgrade,
-- each plan's baseline plan_prices row must carry THESE prices (copied by the m15 backfill, createdBy 'migration'),
-- which the seed's create-only write must not replace (release-fixture-check.sql).
-- ---------------------------------------------------------------------------
INSERT INTO "plans" ("id", "monthlyPriceKes", "annualPriceKes", "maxProjects", "seatsPerProject", "extraSeatPriceKes",
                     "extraProjectPriceKes", "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd", "extraProjectPriceUsd")
VALUES ('BASIC', 9500, 95000, 1, 3, 1900, 4900, 71, 710, 14, 39),
       ('PROFESSIONAL', 17500, 175000, 3, 3, 1900, 4900, 131, 1310, 14, 39),
       ('ENTERPRISE', 29500, 295000, 5, 3, 1900, 4900, 221, 2210, 14, 39);

-- ---------------------------------------------------------------------------
-- Company A: Africa/Nairobi, ACTIVE monthly, paid a period ahead (periodEndsAt 45 days out, so the backfilled
-- periodStartsAt is still to come and earlierPeriodStarts gets the period in progress).
-- ---------------------------------------------------------------------------
SELECT set_config('app.current_company_id', 'a0000000-0000-4000-8000-000000000001', false);

INSERT INTO "companies" ("id", "name", "timezone", "currency", "nextInvoiceNumber", "createdAt", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000001', 'Upgrade Fixture A', 'Africa/Nairobi', 'KES', 2,
        now() - INTERVAL '90 days', now());

INSERT INTO "subscriptions" ("id", "companyId", "planId", "interval", "status", "trialEndsAt", "periodEndsAt",
                             "extraProjects", "createdAt", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'PROFESSIONAL', 'MONTHLY',
        'ACTIVE', now() - INTERVAL '76 days', now() + INTERVAL '45 days', 1, now() - INTERVAL '90 days', now());

INSERT INTO "projects" ("id", "companyId", "name", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'Site One', now());

INSERT INTO "users" ("id", "companyId", "homeProjectId", "role", "name", "email", "passwordHash", "locale",
                     "lastLoginAt", "emailVerifiedAt", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'MANAGEMENT', 'Fixture Manager A', 'manager-a@upgrade.invalid',
        'not-a-real-hash', 'en', now() - INTERVAL '1 day', now() - INTERVAL '89 days', now()),
       ('a0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'STOREKEEPER', 'Fixture Storekeeper A', NULL,
        'not-a-real-hash', 'ar', NULL, NULL, now());

INSERT INTO "categories" ("id", "companyId", "nameEn", "nameAr", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'Cement', NULL, now());

INSERT INTO "items" ("id", "companyId", "code", "nameEn", "categoryId", "unit", "minQty", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 'CEM-01', 'Cement 50kg',
        'a0000000-0000-4000-8000-000000000006', 'bag', 5, now());

INSERT INTO "import_jobs" ("id", "companyId", "kind", "projectId", "status", "fileName", "fileSha256", "rowsSha256",
                           "date1904", "rowCount", "rows", "issues", "summary", "createdById", "committedById",
                           "committedAt")
VALUES ('a0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 'ITEMS', NULL, 'COMMITTED',
        'items.xlsx', repeat('a', 64), repeat('b', 64), false, 1, '[]', '[]', '{}',
        'a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000004', now() - INTERVAL '80 days'),
       ('a0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 'OPENING_BALANCES',
        'a0000000-0000-4000-8000-000000000003', 'VALIDATED', 'opening.xlsx', repeat('c', 64), repeat('d', 64), false,
        0, '[]', '[]', NULL, 'a0000000-0000-4000-8000-000000000004', NULL, NULL);

-- A priced receipt, a receipt still waiting for its price, and an issue.
INSERT INTO "movements" ("id", "companyId", "projectId", "itemId", "type", "direction", "qty", "unitPrice",
                         "pricePending", "unitCost", "totalValue", "occurredAt", "createdById", "supplier", "docNo",
                         "clientCommandId")
VALUES ('a0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000007', 'RECEIPT', 'IN', 100, 650,
        false, 650, 65000, now() - INTERVAL '70 days', 'a0000000-0000-4000-8000-000000000005', 'Fixture Supplier',
        'GRN-1', 'cmd-0001'),
       ('a0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000007', 'RECEIPT', 'IN', 20, NULL,
        true, NULL, NULL, now() - INTERVAL '10 days', 'a0000000-0000-4000-8000-000000000005', NULL, NULL, NULL),
       ('a0000000-0000-4000-8000-00000000000c', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000007', 'ISSUE', 'OUT', 30, NULL,
        false, 650, 19500, now() - INTERVAL '60 days', 'a0000000-0000-4000-8000-000000000005', NULL, NULL, NULL);

INSERT INTO "sync_commands" ("companyId", "id", "userId", "deviceId", "type", "resultId")
VALUES ('a0000000-0000-4000-8000-000000000001', 'cmd-0001', 'a0000000-0000-4000-8000-000000000005', 'device-1',
        'RECEIPT', 'a0000000-0000-4000-8000-00000000000a');

INSERT INTO "plan_lines" ("id", "companyId", "projectId", "itemId", "block", "plannedQty", "updatedAt")
VALUES ('a0000000-0000-4000-8000-00000000000d', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000007', 'B1', 400, now());

INSERT INTO "project_item_settings" ("companyId", "projectId", "itemId", "minQty")
VALUES ('a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003',
        'a0000000-0000-4000-8000-000000000007', 10);

INSERT INTO "assets" ("id", "companyId", "name", "category", "unitPrice", "totalQty", "updatedAt")
VALUES ('a0000000-0000-4000-8000-00000000000e', 'a0000000-0000-4000-8000-000000000001', 'Mixer', 'Plant', 85000, 2,
        now());

INSERT INTO "invoices" ("id", "companyId", "number", "kind", "status", "amountKes", "effect", "description",
                        "createdAt", "paidAt", "provider", "providerRef")
VALUES ('a0000000-0000-4000-8000-00000000000f', 'a0000000-0000-4000-8000-000000000001', 1, 'SUBSCRIPTION', 'PAID',
        17500, '{"kind": "SUBSCRIPTION", "planId": "PROFESSIONAL", "interval": "MONTHLY"}',
        'Professional, monthly', now() - INTERVAL '16 days', now() - INTERVAL '15 days', 'fake', 'fixture-ref-1');

INSERT INTO "payment_attempts" ("id", "companyId", "invoiceId", "provider", "providerRef")
VALUES ('a0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-00000000000f', 'fake', 'fixture-ref-1');

INSERT INTO "payments" ("id", "companyId", "invoiceId", "amountKes", "method", "provider", "providerRef",
                        "providerEventId", "paidAt")
VALUES ('a0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-00000000000f', 17500, 'MPESA', 'fake', 'fixture-ref-1', 'fixture-event-1',
        now() - INTERVAL '15 days');

INSERT INTO "audit_logs" ("id", "companyId", "actorId", "action", "entity", "entityId", "before", "after")
VALUES ('a0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000004', 'ITEM_CREATED', 'Item', 'a0000000-0000-4000-8000-000000000007', NULL,
        '{"code": "CEM-01"}');

-- ---------------------------------------------------------------------------
-- Company B: Africa/Cairo (country stays NULL), CANCELLED annual plan that ended 20 days ago.
-- ---------------------------------------------------------------------------
SELECT set_config('app.current_company_id', 'b0000000-0000-4000-8000-000000000001', false);

INSERT INTO "companies" ("id", "name", "timezone", "currency", "createdAt", "updatedAt")
VALUES ('b0000000-0000-4000-8000-000000000001', 'Upgrade Fixture B', 'Africa/Cairo', 'EGP',
        now() - INTERVAL '400 days', now());

INSERT INTO "subscriptions" ("id", "companyId", "planId", "interval", "status", "trialEndsAt", "periodEndsAt",
                             "graceEndsAt", "cancelledAt", "createdAt", "updatedAt")
VALUES ('b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'BASIC', 'ANNUAL',
        'CANCELLED', now() - INTERVAL '386 days', now() - INTERVAL '20 days', now() - INTERVAL '15 days',
        now() - INTERVAL '15 days', now() - INTERVAL '400 days', now());

INSERT INTO "projects" ("id", "companyId", "name", "status", "updatedAt")
VALUES ('b0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', 'Site Two', 'ARCHIVED', now());

INSERT INTO "users" ("id", "companyId", "homeProjectId", "role", "name", "email", "passwordHash", "updatedAt")
VALUES ('b0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000001',
        'b0000000-0000-4000-8000-000000000003', 'MANAGEMENT', 'Fixture Manager B', 'manager-b@upgrade.invalid',
        'not-a-real-hash', now());

INSERT INTO "categories" ("id", "companyId", "nameEn", "nameAr", "updatedAt")
VALUES ('b0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000001', NULL, 'حديد', now());

INSERT INTO "items" ("id", "companyId", "code", "nameAr", "categoryId", "unit", "updatedAt")
VALUES ('b0000000-0000-4000-8000-000000000007', 'b0000000-0000-4000-8000-000000000001', 'STL-12', 'حديد 12',
        'b0000000-0000-4000-8000-000000000006', 'ton', now());

INSERT INTO "movements" ("id", "companyId", "projectId", "itemId", "type", "direction", "qty", "unitPrice",
                         "unitCost", "totalValue", "occurredAt", "createdById")
VALUES ('b0000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-000000000001',
        'b0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000007', 'OPENING_BALANCE', 'IN', 3,
        41000, 41000, 123000, now() - INTERVAL '399 days', 'b0000000-0000-4000-8000-000000000004');

INSERT INTO "audit_logs" ("id", "companyId", "actorId", "action", "entity", "entityId", "after")
VALUES ('b0000000-0000-4000-8000-000000000012', 'b0000000-0000-4000-8000-000000000001',
        'b0000000-0000-4000-8000-000000000004', 'SUBSCRIPTION_CANCELLED', 'Subscription',
        'b0000000-0000-4000-8000-000000000002', '{"status": "CANCELLED"}');

SELECT set_config('app.current_company_id', '', false);

-- ---------------------------------------------------------------------------
-- Platform-global, no RLS: a resolve marker the m16 partial index covers.
-- ---------------------------------------------------------------------------
INSERT INTO "platform_audit_logs" ("id", "action", "company_id", "details")
VALUES ('c0000000-0000-4000-8000-000000000001', 'PAYMENT_UNAPPLIED_RESOLVED', 'a0000000-0000-4000-8000-000000000001',
        '{"paymentId": "a0000000-0000-4000-8000-000000000011"}');
