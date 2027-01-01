-- The CI upgrade job's data (ruling M18-f step 4, D-165): loaded into a database built from the `release` branch's
-- migrations, before this checkout's migrations run on top of it. NOT a migration (it lives outside
-- prisma/migrations, so lint:migrations never reads it), and never run anywhere but the job's throwaway service
-- container.
--
-- Written against the RELEASE schema: `git show origin/release:apps/api/prisma/schema.prisma`, as tagged
-- release-2027-01-01 (M37; 65 migrations, newest 20270101120000_m37_auto_item_codes). Updated on 2027-01-01: it added one
-- column and no table, so company A makes its new items' codes ("autoItemCodes") and company B keeps the default (off).
-- The releases before it were 2026-12-26.2 (M35, "nextChanges" on company B's ended Paddle subscription), 2026-12-26
-- (M35, "nextInterval" on the same row), 2026-12-25.2 (M34, three columns), 2026-12-23.2 (M31, the three provider_* tables), 2026-12-22.2 (M27 and the
-- legal texts), 2026-12-20 (M25 and M26), 2026-12-19 (M21 to M24) and 2026-12-18 (M14 to M20), and the first was the M13
-- release of 2026-12-17. When `release`
-- moves, rewrite it again
-- (docs/runbooks/release-qa.md "### Gates" item 1): a column the release does not have fails the load, and a table a
-- new migration alters needs a row here.
--
-- What it models: a production database as the release left it. Since the M14 to M20 migrations ran on release
-- BEFORE this file loads (step 3 of scripts/ci/upgrade-from-release.sh), their backfills met empty tables here; so
-- every value those backfills wrote in production is written here directly, as they would have written it:
--   plan_prices           the three epoch baselines copied from the plans price columns (createdBy 'migration',
--                         m15_plan_prices). The plans price columns keep their values: they are nullable since
--                         m16_carryover and are dropped by D-144's contract half, the next migration expected to meet
--                         them (scripts/ci/drift-allow.txt).
--   subscriptions         periodStartsAt = periodEndsAt minus one interval (m15_plan_prices); earlierPeriodStarts by
--                         m15_earlier_period_starts' rule (A: the period in progress; B: empty); cancelsAt NULL
--   companies             country KE for Africa/Nairobi only (m15_country_attempt_outcomes)
--   project_item_settings version from project_item_settings_version_seq, as the app writes it (m17_carryover)
--   item_balances        "checkpointStamp" equals "updatedAt" and the ledger's checkpoint is written, as the release's
--                         full replay leaves them (M24, D-195): the checkpoint is trusted
-- and the columns and tables the release added carry what the running app writes into them.
--
-- Content rule: at least one row in every table a migration after this release may alter, so a later backfill or
-- constraint meets data, not an empty table. Every one of the release schema's 45 tables has a row here (keep step 4
-- of scripts/ci/upgrade-from-release.sh, which asserts them, and this list in step):
--   plans, plan_prices, companies, subscriptions, users, projects, categories, items, movements, item_balances,
--   ledger_checkpoints (M24), transfers, transfer_lines, edit_requests, project_list_entries, plan_lines,
--   project_item_settings, assets, asset_assignments, field_definitions, import_jobs, sync_commands, invoices,
--   payments, payment_attempts, payment_events, platform_admins, password_reset_tokens, email_verification_tokens,
--   rate_limit_buckets, audit_logs, platform_audit_logs; added since M13: user_mfa (m14), billing_notices (m15),
--   payment_attempt_outcomes (m15), terms_versions, terms_acceptances, terms_banner_states (m16), terms_email_sends,
--   payment_refunds (m17c), company_activity_weeks, company_milestones (m18), provider_subscriptions,
--   provider_transactions, provider_adjustments (m31).
--   release-fixture-check.sql asserts the tables a later migration is most likely to meet.
-- Limits: the transfer holds no TRANSFER_OUT/TRANSFER_IN movement (no movement names its line), no edit request is
-- approved (so no movement names one), and the one checkpoint sits after the ledger's second row, where a checkpoint
-- interval of 2 would put it (the app's default is 256, longer than this ledger).
-- Two companies: A is ACTIVE (monthly, renewed early, MFA on its manager), B is CANCELLED (annual).
--
-- Loaded as raseed_owner (NOBYPASSRLS, so FORCE ROW LEVEL SECURITY binds it), in one transaction (so now() is one
-- instant throughout), with the tenant set per company. Every id and updatedAt is written: Prisma fills them
-- client-side, so they have no database default. Dates are relative to now(), so the paid period of company A is
-- still to come whenever the job runs. Names are synthetic; the password hashes are not hashes and the MFA secret is
-- not ciphertext.

SET TIME ZONE 'UTC';
SET client_encoding = 'UTF8';

-- ---------------------------------------------------------------------------
-- The price list. Not tenant data (no RLS). Prices differ from apps/api/prisma/seed.ts on purpose: after the upgrade,
-- each plan's baseline plan_prices row must still carry THESE prices (createdBy 'migration'), which the seed's
-- create-only write must not replace (release-fixture-check.sql).
-- ---------------------------------------------------------------------------
INSERT INTO "plans" ("id", "monthlyPriceKes", "annualPriceKes", "maxProjects", "seatsPerProject", "extraSeatPriceKes",
                     "extraProjectPriceKes", "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd", "extraProjectPriceUsd")
VALUES ('BASIC', 9500, 95000, 1, 3, 1900, 4900, 71, 710, 14, 39),
       ('PROFESSIONAL', 17500, 175000, 3, 3, 1900, 4900, 131, 1310, 14, 39),
       ('ENTERPRISE', 29500, 295000, 5, 3, 1900, 4900, 221, 2210, 14, 39);

-- m15_plan_prices' backfill, as it ran in production: each plan's prices copied to an epoch baseline. raseed_owner
-- owns plan_prices, so plan_prices_created_now keeps the createdAt written here.
INSERT INTO "plan_prices" ("id", "planId", "effectiveFrom", "monthlyPriceKes", "annualPriceKes", "extraSeatPriceKes",
                           "extraProjectPriceKes", "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd",
                           "extraProjectPriceUsd", "createdAt", "createdBy")
SELECT ('c0000000-0000-4000-8000-0000000001' || to_char(row_number() OVER (ORDER BY "id"), 'FM00'))::uuid, "id",
       TIMESTAMPTZ '1970-01-01T00:00:00Z', "monthlyPriceKes", "annualPriceKes", "extraSeatPriceKes",
       "extraProjectPriceKes", "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd", "extraProjectPriceUsd",
       now() - INTERVAL '3 days', 'migration'
FROM "plans";

-- A published terms version (platform-global, no RLS). raseed_owner owns terms_versions, so its triggers keep the
-- publishedAt written here and skip the publishing rules; the row still meets every CHECK.
INSERT INTO "terms_versions" ("version", "publishedAt", "effectiveAt", "isMaterial", "summaryEn", "summaryAr",
                              "bodyEn", "bodyAr", "createdBy")
VALUES ('2026-12-16', TIMESTAMPTZ '2026-12-16T09:00:00Z', TIMESTAMPTZ '2026-12-16T09:00:00Z', false,
        'Fixture terms summary', 'ملخص الشروط', 'Fixture terms body.', 'نص الشروط.', 'platform:fixture@upgrade.invalid');

-- ---------------------------------------------------------------------------
-- Company A: Africa/Nairobi (country KE), ACTIVE monthly, paid a period ahead: periodEndsAt 45 days out, so
-- periodStartsAt (one month earlier) is still to come and earlierPeriodStarts holds the period in progress.
-- ---------------------------------------------------------------------------
SELECT set_config('app.current_company_id', 'a0000000-0000-4000-8000-000000000001', false);

INSERT INTO "companies" ("id", "name", "timezone", "currency", "country", "nextInvoiceNumber", "signupSource",
                         "autoItemCodes", "createdAt", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000001', 'Upgrade Fixture A', 'Africa/Nairobi', 'KES', 'KE', 2, 'REFERRAL',
        true, now() - INTERVAL '90 days', now());

INSERT INTO "subscriptions" ("id", "companyId", "planId", "interval", "status", "trialEndsAt", "periodEndsAt",
                             "periodStartsAt", "earlierPeriodStarts", "extraProjects", "createdAt", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'PROFESSIONAL', 'MONTHLY',
        'ACTIVE', now() - INTERVAL '76 days', now() + INTERVAL '45 days',
        now() + INTERVAL '45 days' - INTERVAL '1 month',
        ARRAY[(now() + INTERVAL '45 days' - INTERVAL '2 months')::timestamp(3)], 1, now() - INTERVAL '90 days', now());

INSERT INTO "projects" ("id", "companyId", "name", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'Site One', now()),
       ('a0000000-0000-4000-8000-000000000019', 'a0000000-0000-4000-8000-000000000001', 'Site Three', now());

-- The manager signed up under the 2026-12-16 terms and turned MFA on; the storekeeper has neither.
INSERT INTO "users" ("id", "companyId", "homeProjectId", "role", "name", "email", "passwordHash", "locale",
                     "lastLoginAt", "lastLoginDeviceId", "lastLoginDevice", "lastLoginIp", "emailVerifiedAt",
                     "mfaEnabled", "termsVersion", "termsAcceptedAt", "privacyVersion", "termsAcceptedCapacity",
                     "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'MANAGEMENT', 'Fixture Manager A', 'manager-a@upgrade.invalid',
        'not-a-real-hash', 'en', now() - INTERVAL '1 day', 'device-m', 'Fixture Browser', '192.0.2.10',
        now() - INTERVAL '89 days', true, '2026-12-16', TIMESTAMPTZ '2026-12-16T10:00:00Z', '2026-12-16', 'Director',
        now()),
       ('a0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'STOREKEEPER', 'Fixture Storekeeper A', NULL,
        'not-a-real-hash', 'ar', NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, now());

INSERT INTO "user_mfa" ("userId", "companyId", "totpSecretEnc", "totpEnabledAt", "totpLastStep", "recoveryCodeHashes",
                        "createdAt", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'not-real-ciphertext',
        now() - INTERVAL '2 days', 59000000, ARRAY['not-a-hash-1', 'not-a-hash-2'], now() - INTERVAL '2 days', now());

INSERT INTO "terms_acceptances" ("id", "companyId", "userId", "version", "method", "acceptedAt", "ip")
VALUES ('a0000000-0000-4000-8000-000000000014', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000004', '2026-12-16', 'CONTINUED_USE', TIMESTAMPTZ '2026-12-16T10:00:00Z',
        '192.0.2.10');

INSERT INTO "categories" ("id", "companyId", "nameEn", "nameAr", "version", "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'Cement', NULL, 1, now());

-- Before the items: an item may carry the ITEMS job that created it (m15_import_job_tags).
INSERT INTO "import_jobs" ("id", "companyId", "kind", "projectId", "status", "fileName", "fileSha256", "rowsSha256",
                           "date1904", "rowCount", "rows", "issues", "summary", "createdById", "committedById",
                           "committedAt")
VALUES ('a0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 'ITEMS', NULL, 'COMMITTED',
        'items.xlsx', repeat('a', 64), repeat('b', 64), false, 1, '[]', '[]', '{}',
        'a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000004', now() - INTERVAL '80 days'),
       ('a0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 'OPENING_BALANCES',
        'a0000000-0000-4000-8000-000000000003', 'VALIDATED', 'opening.xlsx', repeat('c', 64), repeat('d', 64), false,
        0, '[]', '[]', NULL, 'a0000000-0000-4000-8000-000000000004', NULL, NULL);

-- Imported by the COMMITTED ITEMS job and edited twice since (version 2).
INSERT INTO "items" ("id", "companyId", "code", "nameEn", "categoryId", "unit", "minQty", "version", "importJobId",
                     "updatedAt")
VALUES ('a0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 'CEM-01', 'Cement 50kg',
        'a0000000-0000-4000-8000-000000000006', 'bag', 5, 2, 'a0000000-0000-4000-8000-000000000008', now());

-- A priced receipt, a receipt still waiting for its price, and an issue. None was imported.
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

-- The ledger's balance as the release's full replay leaves it. 100 at 650, 30 out, 20 still pending at zero: 90 at
-- (70 x 650) / 90 = 505.5556, valued at 90 x 505.5556 = 45500.00. "checkpointStamp" equals "updatedAt" (the replay
-- writes both in one statement, valuation.service.ts), which is what makes the ledger's checkpoints trusted.
INSERT INTO "item_balances" ("projectId", "itemId", "companyId", "qty", "avgCost", "value", "createdAt", "updatedAt",
                             "checkpointStamp")
VALUES ('a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000007',
        'a0000000-0000-4000-8000-000000000001', 90, 505.5556, 45500.00, now() - INTERVAL '70 days',
        now() - INTERVAL '10 days', now() - INTERVAL '10 days');

-- The replay's state after the ledger's second contributing row (the issue, rowsFolded 2), as a checkpoint interval of
-- 2 writes it: 70 on hand at 650, no pending receipt yet. The row's position is that movement's own occurredAt and
-- createdAt, read back so they cannot drift from it. avgCost is Decimal#toFixed(), every digit.
INSERT INTO "ledger_checkpoints" ("movementId", "companyId", "projectId", "itemId", "occurredAt", "movementCreatedAt",
                                  "rowsFolded", "qty", "avgCost", "pricePendingCount", "createdAt")
SELECT "id", "companyId", "projectId", "itemId", "occurredAt", "createdAt", 2, 70, '650', 0, now() - INTERVAL '10 days'
FROM "movements"
WHERE "id" = 'a0000000-0000-4000-8000-00000000000c';

INSERT INTO "sync_commands" ("companyId", "id", "userId", "deviceId", "type", "resultId")
VALUES ('a0000000-0000-4000-8000-000000000001', 'cmd-0001', 'a0000000-0000-4000-8000-000000000005', 'device-1',
        'RECEIPT', 'a0000000-0000-4000-8000-00000000000a');

INSERT INTO "plan_lines" ("id", "companyId", "projectId", "itemId", "block", "plannedQty", "updatedAt")
VALUES ('a0000000-0000-4000-8000-00000000000d', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000007', 'B1', 400, now());

-- The version comes from the global sequence, as every app write takes it (m17_carryover).
INSERT INTO "project_item_settings" ("companyId", "projectId", "itemId", "minQty", "version")
VALUES ('a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003',
        'a0000000-0000-4000-8000-000000000007', 10, nextval('project_item_settings_version_seq'));

INSERT INTO "assets" ("id", "companyId", "name", "category", "unitPrice", "totalQty", "updatedAt")
VALUES ('a0000000-0000-4000-8000-00000000000e', 'a0000000-0000-4000-8000-000000000001', 'Mixer', 'Plant', 85000, 2,
        now());

-- One unit out on site, one returned (returnedAt and condition together: asset_assignments_return_consistent).
INSERT INTO "asset_assignments" ("id", "companyId", "assetId", "qty", "projectId", "personName", "issuedAt",
                                 "expectedReturn", "returnedAt", "condition", "notes", "returnNotes", "issuedById",
                                 "returnedById")
VALUES ('a0000000-0000-4000-8000-00000000001f', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-00000000000e', 1, 'a0000000-0000-4000-8000-000000000003', NULL,
        now() - INTERVAL '30 days', (now() + INTERVAL '30 days')::date, NULL, NULL, 'Fixture issue', NULL,
        'a0000000-0000-4000-8000-000000000005', NULL),
       ('a0000000-0000-4000-8000-000000000020', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-00000000000e', 1, NULL, 'Fixture Foreman', now() - INTERVAL '40 days', NULL,
        now() - INTERVAL '35 days', 'GOOD', NULL, 'Fixture return', 'a0000000-0000-4000-8000-000000000005',
        'a0000000-0000-4000-8000-000000000005');

-- A dispatched transfer of the cement between the two sites, and a pending request to void the issue.
INSERT INTO "transfers" ("id", "companyId", "fromProjectId", "toProjectId", "status", "occurredAt", "dispatchedById",
                         "docNo", "note", "updatedAt")
VALUES ('a0000000-0000-4000-8000-00000000001a', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000019', 'DISPATCHED',
        now() - INTERVAL '2 days', 'a0000000-0000-4000-8000-000000000005', 'TRF-1', 'Fixture transfer', now());

INSERT INTO "transfer_lines" ("id", "companyId", "transferId", "itemId", "sentQty", "receivedQty", "unitCost")
VALUES ('a0000000-0000-4000-8000-00000000001b', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-00000000001a', 'a0000000-0000-4000-8000-000000000007', 10, NULL, 650);

INSERT INTO "edit_requests" ("id", "companyId", "projectId", "movementId", "kind", "status", "proposed", "reason",
                             "requestedById", "updatedAt")
VALUES ('a0000000-0000-4000-8000-00000000001c', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-00000000000c', 'VOID', 'PENDING', NULL,
        'Fixture: issued to the wrong block', 'a0000000-0000-4000-8000-000000000005', now());

-- One a manager rejected, and whose storekeeper has seen the answer (M34, D-219).
INSERT INTO "edit_requests" ("id", "companyId", "projectId", "movementId", "kind", "status", "proposed", "reason",
                             "requestedById", "decidedById", "decidedAt", "decisionNote", "decisionSeenAt", "updatedAt")
VALUES ('a0000000-0000-4000-8000-00000000002c', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-00000000000c', 'VOID', 'REJECTED', NULL,
        'Fixture: entered twice', 'a0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000004',
        now() - INTERVAL '2 days', 'Fixture: it was issued twice', now() - INTERVAL '1 day', now() - INTERVAL '1 day');

INSERT INTO "project_list_entries" ("id", "companyId", "projectId", "kind", "value")
VALUES ('a0000000-0000-4000-8000-00000000001d', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000003', 'BLOCK', 'B1');

INSERT INTO "field_definitions" ("id", "companyId", "entity", "key", "labelEn", "labelAr", "type", "required",
                                 "options", "sortOrder", "updatedAt")
VALUES ('a0000000-0000-4000-8000-00000000001e', 'a0000000-0000-4000-8000-000000000001', 'ITEM', 'grade', 'Grade',
        NULL, 'SELECT', false, ARRAY['A', 'B'], 1, now());

-- A reset link still to be used, and an address-verification link that was used (digests are 64 hex characters, not
-- digests of anything). expiresAt must be after createdAt, so both are written.
INSERT INTO "password_reset_tokens" ("id", "companyId", "userId", "tokenHash", "expiresAt", "usedAt", "createdAt")
VALUES ('a0000000-0000-4000-8000-000000000021', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000004', repeat('e', 64), now() + INTERVAL '25 minutes', NULL,
        now() - INTERVAL '5 minutes');

INSERT INTO "email_verification_tokens" ("id", "companyId", "userId", "tokenHash", "email", "expiresAt", "usedAt",
                                         "createdAt")
VALUES ('a0000000-0000-4000-8000-000000000022', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000004', repeat('f', 64), 'manager-a@upgrade.invalid',
        now() - INTERVAL '87 days', now() - INTERVAL '89 days', now() - INTERVAL '89 days' - INTERVAL '1 hour');

INSERT INTO "invoices" ("id", "companyId", "number", "kind", "status", "amountKes", "effect", "description",
                        "createdAt", "paidAt", "provider", "providerRef")
VALUES ('a0000000-0000-4000-8000-00000000000f', 'a0000000-0000-4000-8000-000000000001', 1, 'SUBSCRIPTION', 'PAID',
        17500, '{"kind": "SUBSCRIPTION", "planId": "PROFESSIONAL", "interval": "MONTHLY"}',
        'Professional, monthly', now() - INTERVAL '16 days', now() - INTERVAL '15 days', 'fake', 'fixture-ref-1');

-- A failed card attempt (its outcome recorded), then the M-Pesa attempt that paid.
INSERT INTO "payment_attempts" ("id", "companyId", "invoiceId", "provider", "providerRef", "method", "createdAt")
VALUES ('a0000000-0000-4000-8000-000000000013', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-00000000000f', 'fake', 'fixture-ref-0', 'CARD', now() - INTERVAL '16 days'),
       ('a0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-00000000000f', 'fake', 'fixture-ref-1', 'MPESA', now() - INTERVAL '15 days');

INSERT INTO "payment_attempt_outcomes" ("attemptId", "companyId", "outcome", "reason", "source", "recordedAt")
VALUES ('a0000000-0000-4000-8000-000000000013', 'a0000000-0000-4000-8000-000000000001', 'FAILED', 'card_declined',
        'VERIFY', now() - INTERVAL '16 days');

INSERT INTO "payments" ("id", "companyId", "invoiceId", "amountKes", "method", "provider", "providerRef",
                        "providerEventId", "paidAt")
VALUES ('a0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-00000000000f', 17500, 'MPESA', 'fake', 'fixture-ref-1', 'fixture-event-1',
        now() - INTERVAL '15 days');

-- A part refund that leaves access alone (payment_refunds_within_payment: 2000 of 17500).
INSERT INTO "payment_refunds" ("id", "companyId", "paymentId", "amountKes", "reason", "note", "endAccess",
                               "providerRef", "at", "recordedBy")
VALUES ('a0000000-0000-4000-8000-000000000015', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000011', 2000, 'WRONG_PLAN', 'Fixture part refund', 'NONE', 'fixture-refund-1',
        now() - INTERVAL '5 days', 'platform:fixture@upgrade.invalid');

-- The sent-log of a billing email, and a terms email that went out under a TERMS_CHANGE notice. Since the
-- 2026-12-22 release (M27, 20261223100000_m27_notice_kinds) also the two new kinds, as the billing sweep writes them:
-- a PAYMENT_FAILED notice keyed by the failed attempt's id, and a MAINTENANCE notice keyed by the window's two UTC
-- instants (maintenanceKey), each with capDay NULL.
INSERT INTO "billing_notices" ("id", "companyId", "kind", "key", "capDay", "planPriceId", "reservedAt", "sentAt",
                               "recipients")
VALUES ('a0000000-0000-4000-8000-000000000016', 'a0000000-0000-4000-8000-000000000001', 'PAYMENT_RECEIVED',
        'a0000000-0000-4000-8000-000000000011', NULL, NULL, now() - INTERVAL '15 days', now() - INTERVAL '15 days', 1),
       ('a0000000-0000-4000-8000-000000000017', 'a0000000-0000-4000-8000-000000000001', 'TERMS_CHANGE',
        '2026-12-16', NULL, NULL, now() - INTERVAL '2 days', now() - INTERVAL '2 days', 1),
       ('a0000000-0000-4000-8000-000000000023', 'a0000000-0000-4000-8000-000000000001', 'PAYMENT_FAILED',
        'a0000000-0000-4000-8000-000000000013', NULL, NULL, now() - INTERVAL '16 days', now() - INTERVAL '16 days', 1),
       ('a0000000-0000-4000-8000-000000000024', 'a0000000-0000-4000-8000-000000000001', 'MAINTENANCE',
        '2026-12-21T18:00:00.000Z/2026-12-21T20:00:00.000Z', NULL, NULL, now() - INTERVAL '2 days',
        now() - INTERVAL '2 days', 2);

INSERT INTO "terms_email_sends" ("id", "companyId", "noticeId", "userId", "version", "locale", "providerMessageId",
                                 "sendStatus", "deliveryStatus", "deliveryAt", "createdAt", "attempts",
                                 "lastAttemptAt")
VALUES ('a0000000-0000-4000-8000-000000000018', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000017', 'a0000000-0000-4000-8000-000000000004', '2026-12-16', 'en',
        'fixture-message-1', 'SENT', 'delivered', now() - INTERVAL '2 days', now() - INTERVAL '2 days', 1,
        now() - INTERVAL '2 days');

-- Paddle (m31): a subscription with a change still open, an abandoned checkout, a paid one with 16% VAT, and a refund of
-- part of it. One company would not hold these beside a period paid in shillings; the rows are here for their shape.
INSERT INTO "provider_subscriptions" ("id", "companyId", "provider", "subscriptionId", "customerId", "status", "items",
                                      "nextBilledAt", "cancelsAt", "canceledAt", "lastEventAt", "createdAt",
                                      "pendingChange", "pendingAt")
VALUES ('a0000000-0000-4000-8000-000000000025', 'a0000000-0000-4000-8000-000000000001', 'paddle', 'sub_fixture_1',
        'ctm_fixture_1', 'active', '[{"productId": "pro_fixture_professional", "quantity": 1}]',
        now() + INTERVAL '20 days', NULL, NULL, now() - INTERVAL '10 days', now() - INTERVAL '10 days',
        '{"id": "fixture-change-1", "change": {"kind": "LOWER"}, "target": {"planId": "PROFESSIONAL", "interval": "MONTHLY", "extraSeats": 0, "extraProjects": 0}}',
        now() - INTERVAL '1 minute');

INSERT INTO "provider_transactions" ("id", "companyId", "provider", "status", "reference", "transactionId",
                                     "subscriptionId", "origin", "requested", "invoiceNumber", "currency", "netMinor",
                                     "taxMinor", "totalMinor", "periodStartsAt", "periodEndsAt", "paidAt", "cardType",
                                     "cardLast4", "createdAt")
VALUES ('a0000000-0000-4000-8000-000000000026', 'a0000000-0000-4000-8000-000000000001', 'paddle', 'OPEN',
        'fixture-paddle-ref-1', NULL, NULL, NULL,
        '{"planId": "BASIC", "interval": "MONTHLY", "extraSeats": 0, "extraProjects": 0}', NULL, NULL, NULL, NULL, NULL,
        NULL, NULL, NULL, NULL, NULL, now() - INTERVAL '11 days'),
       ('a0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-000000000001', 'paddle', 'COMPLETED',
        'fixture-paddle-ref-2', 'txn_fixture_1', 'sub_fixture_1', 'api',
        '{"planId": "PROFESSIONAL", "interval": "MONTHLY", "extraSeats": 0, "extraProjects": 0}', 'fixture-1001', 'USD',
        13100, 2096, 15196, now() - INTERVAL '10 days', now() + INTERVAL '20 days', now() - INTERVAL '10 days',
        'visa', '4242', now() - INTERVAL '10 days');

INSERT INTO "provider_adjustments" ("id", "companyId", "provider", "adjustmentId", "transactionRowId", "action", "status",
                                    "currency", "taxMinor", "totalMinor", "lastEventAt", "createdAt")
VALUES ('a0000000-0000-4000-8000-000000000028', 'a0000000-0000-4000-8000-000000000001', 'paddle', 'adj_fixture_1',
        'a0000000-0000-4000-8000-000000000027', 'refund', 'approved', 'USD', 160, 1160, now() - INTERVAL '5 days',
        now() - INTERVAL '5 days');

INSERT INTO "audit_logs" ("id", "companyId", "actorId", "action", "entity", "entityId", "before", "after")
VALUES ('a0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000004', 'ITEM_CREATED', 'Item', 'a0000000-0000-4000-8000-000000000007', NULL,
        '{"code": "CEM-01"}');

-- The metrics rollup (m18): last week's row and the activation milestones.
INSERT INTO "company_activity_weeks" ("companyId", "weekStart", "status", "planId", "interval", "activeProjects",
                                      "activeUsers", "activeStorekeepers", "movements", "movementsViaQueue",
                                      "importsCommitted", "refundedKes", "syncApplied", "syncRejected", "computedAt")
VALUES ('a0000000-0000-4000-8000-000000000001', (date_trunc('week', now()) - INTERVAL '7 days')::date, 'ACTIVE',
        'PROFESSIONAL', 'MONTHLY', 1, 2, 1, 2, 1, 0, 2000, 5, 1, now() - INTERVAL '1 day');

INSERT INTO "company_milestones" ("companyId", "firstProjectAt", "firstUserCreatedAt", "firstMovementAt",
                                  "activatedAt")
VALUES ('a0000000-0000-4000-8000-000000000001', now() - INTERVAL '90 days', now() - INTERVAL '89 days',
        now() - INTERVAL '70 days', now() - INTERVAL '70 days');

-- ---------------------------------------------------------------------------
-- Company B: Africa/Cairo (country stays NULL), CANCELLED annual plan that ended 20 days ago (periodStartsAt a year
-- before that, no earlier starts, no scheduled cancel).
-- ---------------------------------------------------------------------------
SELECT set_config('app.current_company_id', 'b0000000-0000-4000-8000-000000000001', false);

INSERT INTO "companies" ("id", "name", "timezone", "currency", "createdAt", "updatedAt")
VALUES ('b0000000-0000-4000-8000-000000000001', 'Upgrade Fixture B', 'Africa/Cairo', 'EGP',
        now() - INTERVAL '400 days', now());

INSERT INTO "subscriptions" ("id", "companyId", "planId", "interval", "status", "trialEndsAt", "periodEndsAt",
                             "periodStartsAt", "earlierPeriodStarts", "graceEndsAt", "cancelledAt", "cancelsAt",
                             "createdAt", "updatedAt")
VALUES ('b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'BASIC', 'ANNUAL',
        'CANCELLED', now() - INTERVAL '386 days', now() - INTERVAL '20 days',
        now() - INTERVAL '20 days' - INTERVAL '1 year', ARRAY[]::timestamp(3)[], now() - INTERVAL '15 days',
        now() - INTERVAL '15 days', NULL, now() - INTERVAL '400 days', now());

-- B had asked for monthly billing, a larger plan and one extra project from its next renewal (m35), and cancelled before it came.
INSERT INTO "provider_subscriptions" ("id", "companyId", "provider", "subscriptionId", "customerId", "status", "items",
                                      "nextBilledAt", "cancelsAt", "canceledAt", "lastEventAt", "nextInterval",
                                      "nextChanges", "createdAt")
VALUES ('b0000000-0000-4000-8000-000000000025', 'b0000000-0000-4000-8000-000000000001', 'paddle', 'sub_fixture_2',
        'ctm_fixture_2', 'canceled', '[{"productId": "pro_fixture_basic", "quantity": 1}]', NULL, NULL,
        now() - INTERVAL '20 days', now() - INTERVAL '20 days', 'MONTHLY',
        '{"planId": "PROFESSIONAL", "extraProjects": 1}', now() - INTERVAL '385 days');

INSERT INTO "projects" ("id", "companyId", "name", "status", "updatedAt")
VALUES ('b0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', 'Site Two', 'ARCHIVED', now());

INSERT INTO "users" ("id", "companyId", "homeProjectId", "role", "name", "email", "passwordHash", "updatedAt")
VALUES ('b0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000001',
        'b0000000-0000-4000-8000-000000000003', 'MANAGEMENT', 'Fixture Manager B', 'manager-b@upgrade.invalid',
        'not-a-real-hash', now());

-- B's manager has seen the terms banner twice and not dismissed it.
INSERT INTO "terms_banner_states" ("id", "companyId", "userId", "version", "firstSeenAt", "lastSeenAt", "seenCount")
VALUES ('b0000000-0000-4000-8000-000000000013', 'b0000000-0000-4000-8000-000000000001',
        'b0000000-0000-4000-8000-000000000004', '2026-12-16', now() - INTERVAL '2 days', now() - INTERVAL '1 day', 2);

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

INSERT INTO "company_milestones" ("companyId", "firstProjectAt", "firstUserCreatedAt", "firstMovementAt",
                                  "activatedAt")
VALUES ('b0000000-0000-4000-8000-000000000001', now() - INTERVAL '400 days', NULL, now() - INTERVAL '399 days', NULL);

SELECT set_config('app.current_company_id', '', false);

-- ---------------------------------------------------------------------------
-- Platform-global, no RLS: a resolve marker the m16 partial index covers; the operator account; the webhook event
-- the payment above came in on; one rate-limit counter (the key is a digest, not a plaintext identifier).
-- ---------------------------------------------------------------------------
INSERT INTO "platform_admins" ("id", "email", "name", "passwordHash")
VALUES ('c0000000-0000-4000-8000-000000000002', 'admin@upgrade.invalid', 'Fixture Admin', 'not-a-real-hash');

INSERT INTO "payment_events" ("provider", "eventId", "reference", "outcome", "updatedAt")
VALUES ('fake', 'fixture-event-1', 'fixture-ref-1', 'paid', now() - INTERVAL '15 days');

INSERT INTO "rate_limit_buckets" ("key", "hits", "expires_at", "blocked_until")
VALUES (repeat('a', 64), 3, now() + INTERVAL '1 hour', NULL);

INSERT INTO "platform_audit_logs" ("id", "action", "company_id", "details")
VALUES ('c0000000-0000-4000-8000-000000000001', 'PAYMENT_UNAPPLIED_RESOLVED', 'a0000000-0000-4000-8000-000000000001',
        '{"paymentId": "a0000000-0000-4000-8000-000000000011"}');
