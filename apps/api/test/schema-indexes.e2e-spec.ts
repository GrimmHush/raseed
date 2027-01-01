import { readFileSync } from 'node:fs';
import { config } from 'dotenv';
import { PrismaClient, type Prisma } from '@prisma/client';
import { likePrefix } from '../src/search/like';
import { movementsQuery, transfersQuery } from '../src/search/search.service';

/**
 * M16 Task 1 (migration 20261215180000_m16_carryover): the indexes deferred from M15. Each is asserted on its
 * `indexdef`, so a column order or a sort direction that no longer matches the query it serves fails here.
 * - import_jobs (companyId, reversedById): the NoAction reversedBy foreign key to users (D-132).
 * - assets (companyId, name, id): the assets keyset page, (name, id) ascending inside RLS (D-129).
 * - companies (createdAt DESC, id): the platform companies keyset page, (createdAt DESC, id ASC) (D-129).
 * Invoices page on number DESC through the existing unique (companyId, number), asserted too so a later change to
 * either is noticed.
 * M16 Task 6 (migration 20261215190000_m16_legal_acceptance): the partial platform_audit_logs (company_id) index the
 * resolve-marker lookup uses (PlatformDirectoryService.listUnappliedResolutions: action = PAYMENT_UNAPPLIED_RESOLVED
 * and company_id = $1). SQL only: Prisma cannot model the WHERE.
 * M17 Task 1 (migration 20261216100000_m17_carryover): the createdBy and committedBy foreign keys to users are
 * NoAction too, so each gets its (companyId, userId) index (audit build 9); and the project_item_settings version
 * sequence (M17-m): raseed_app may use it, and it starts above every existing version (M17-s).
 * M24 Task 8 (migration 20261220120000_m24_explain_indexes, D-195): two partial movements indexes, SQL only, each
 * asserted on its predicate and on being usable by the statement it serves as raseed_app under RLS.
 * M38 (migration 20270101210000_m38_movement_list_indexes, D-241): the two orders of GET /movements.
 * M25 Task 2 (migration 20261221100000_m25_drop_docno_search_indexes, D-195): the two M23-b docNo expression indexes are
 * gone because, as raseed_app under RLS, they cannot serve the search; the last describe pins both halves of that.
 */
describe('indexes the keyset pages and foreign keys use (M16, D-129, D-132)', () => {
  let admin: PrismaClient;

  beforeAll(() => {
    config({ path: `${__dirname}/../../../.env` });
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
  });

  afterAll(async () => {
    await admin.$disconnect();
  });

  const indexdef = async (name: string) => {
    const rows = await admin.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = ${name}`;
    return rows[0]?.indexdef ?? null;
  };

  it.each([
    ['import_jobs_companyId_reversedById_idx', 'ON public.import_jobs USING btree ("companyId", "reversedById")'],
    ['assets_companyId_name_id_idx', 'ON public.assets USING btree ("companyId", name, id)'],
    ['companies_createdAt_id_idx', 'ON public.companies USING btree ("createdAt" DESC, id)'],
    ['import_jobs_companyId_createdById_idx', 'ON public.import_jobs USING btree ("companyId", "createdById")'],
    ['import_jobs_companyId_committedById_idx', 'ON public.import_jobs USING btree ("companyId", "committedById")'],
    ['invoices_companyId_number_key', 'ON public.invoices USING btree ("companyId", number)'],
    [
      'platform_audit_logs_company_id_unapplied_resolved_idx',
      "ON public.platform_audit_logs USING btree (company_id) WHERE ((action)::text = 'PAYMENT_UNAPPLIED_RESOLVED'::text)",
    ],
    [
      'movements_companyId_expiryDate_receipt_idx',
      `ON public.movements USING btree ("companyId", "expiryDate") WHERE ((type = 'RECEIPT'::"MovementType") AND (NOT voided) AND ("expiryDate" IS NOT NULL))`,
    ],
    ['movements_companyId_documentId_idx', 'ON public.movements USING btree ("companyId", "documentId")'],
    [
      'movements_companyId_projectId_itemId_void_idx',
      `ON public.movements USING btree ("companyId", "projectId", "itemId") WHERE (type = 'VOID'::"MovementType")`,
    ],
    ['movements_companyId_occurredAt_createdAt_id_idx', 'ON public.movements USING btree ("companyId", "occurredAt", "createdAt", id)'],
    [
      'movements_companyId_projectId_occurredAt_createdAt_id_idx',
      'ON public.movements USING btree ("companyId", "projectId", "occurredAt", "createdAt", id)',
    ],
  ])('%s', async (name, on) => {
    expect(await indexdef(name)).toMatch(new RegExp(` INDEX "?${name}"? ${on.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  });

  it('project_item_settings_version_seq: raseed_app may use it and its next value exceeds every version (M17-s)', async () => {
    const [{ priv } = { priv: false }] = await admin.$queryRaw<{ priv: boolean }[]>`
      SELECT has_sequence_privilege('raseed_app', 'project_item_settings_version_seq', 'USAGE') AS priv`;
    expect(priv).toBe(true);
    const [{ priv: sel } = { priv: false }] = await admin.$queryRaw<{ priv: boolean }[]>`
      SELECT has_sequence_privilege('raseed_app', 'project_item_settings_version_seq', 'SELECT') AS priv`;
    expect(sel).toBe(true);
    // The admin role bypasses RLS, so max(version) sees every tenant's rows.
    const [{ max } = { max: -1 }] = await admin.$queryRaw<{ max: number }[]>`
      SELECT COALESCE(max("version"), 0)::int AS max FROM project_item_settings`;
    const [{ next } = { next: -1 }] = await admin.$queryRaw<{ next: number }[]>`
      SELECT nextval('project_item_settings_version_seq')::int AS next`;
    expect(next).toBeGreaterThan(max);
  });

  /** Thrown to roll a seeding transaction back once the plan is captured. */
  class RollBack extends Error {
    constructor(readonly plan: string) {
      super('roll back the seeded rows');
    }
  }

  // M17 (audit A1): the resolve-marker lookup binds `action` as a parameter (Prisma sends $1, $2), and a partial index
  // WHERE action = 'PAYMENT_UNAPPLIED_RESOLVED' is only provable from a literal. RESULT, recorded by this test: a
  // CUSTOM plan (parameter values known; what an unnamed or the first executions of a prepared statement get, and what
  // plan_cache_mode = auto keeps while it is cheaper, here by far) uses the partial index; a forced GENERIC plan cannot,
  // and falls back to the (at) index with a filter. So the index is not wasted, but it depends on custom plans: if this
  // lookup is ever seen scanning the platform trail, plan_cache_mode or a literal predicate is the first thing to check.
  describe('the partial resolve-marker index under custom and generic plans (M17, A1)', () => {
    // M29: on a near-empty trail both indexes cost the same and the planner took either (it failed a CI run). So, as for the
    // M24 indexes below, rows are seeded and analysed inside the transaction, which is then rolled back.
    const explain = async (mode: 'force_custom_plan' | 'force_generic_plan'): Promise<string> => {
      try {
        await admin.$transaction(async (tx) => {
          await tx.$executeRaw`INSERT INTO platform_audit_logs (id, action, company_id, at)
            SELECT gen_random_uuid(), 'INDEX_PROBE', gen_random_uuid(), now() - n * interval '1 minute'
            FROM generate_series(1, 4000) AS n`;
          await tx.$executeRawUnsafe('ANALYZE platform_audit_logs');
          // One connection for SET / PREPARE / EXPLAIN. enable_seqscan = off: the question is whether the index CAN be
          // used, not what the planner prefers on a small table.
          await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
          await tx.$executeRawUnsafe(`SET LOCAL plan_cache_mode = ${mode}`);
          const stmt = `m17_a1_${mode}`;
          await tx.$executeRawUnsafe(
            `PREPARE ${stmt}(text, uuid) AS SELECT "at", "details" FROM platform_audit_logs WHERE "action" = $1 AND "company_id" = $2 ORDER BY "at" ASC, "id" ASC`,
          );
          let plan: string;
          try {
            const rows = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
              `EXPLAIN EXECUTE ${stmt}('PAYMENT_UNAPPLIED_RESOLVED', '00000000-0000-4000-8000-000000000001')`,
            );
            plan = rows.map((r) => r['QUERY PLAN']).join('\n');
          } finally {
            await tx.$executeRawUnsafe(`DEALLOCATE ${stmt}`);
          }
          throw new RollBack(plan);
        });
      } catch (error) {
        if (error instanceof RollBack) return error.plan;
        throw error;
      }
      throw new Error('the seeding transaction committed');
    };

    it('a custom plan uses platform_audit_logs_company_id_unapplied_resolved_idx', async () => {
      expect(await explain('force_custom_plan')).toContain('platform_audit_logs_company_id_unapplied_resolved_idx');
    });

    it('a forced generic plan cannot (recorded result: it filters through the (at) index instead)', async () => {
      expect(await explain('force_generic_plan')).not.toContain('platform_audit_logs_company_id_unapplied_resolved_idx');
    });
  });

  // M24 Task 8: each partial movements index under the statement it serves, run as raseed_app with the tenant GUC set
  // (so the RLS policy's qual is in the plan, as in production). Both predicates are literals in the SQL the service
  // sends (type, voided, "expiryDate" IS NOT NULL), so both a custom and a generic plan can prove the index's WHERE,
  // unlike the M17 resolve-marker lookup above. Each statement is the movements read of its caller, written as the
  // service writes it: the expiry alert's dated live receipts (AlertsService, the movements side of its join), and a
  // ledger's VOIDs that the item card's segment read probes for every row (ValuationService.readSegments, the
  // `reversed` EXISTS, which the planner runs as one pass over the ledger's VOIDs).
  // M24 final review (CI run 2): on a near-empty movements table every index whose leading columns match costs the
  // same, so the planner picked movements_companyId_itemId_idx for the VOID statement and the case failed. Each case now
  // seeds, as the admin role inside its own transaction, one ledger of 4,000 receipts (20 of them dated) and 5 VOIDs,
  // runs ANALYZE movements, then explains as raseed_app; the transaction is rolled back, so nothing is left behind
  // (ANALYZE's row estimate in pg_class is written in place and outlives the rollback; that only describes rows the
  // table still physically holds until vacuum). On that data each partial index is the cheapest path: the probe of these
  // exact statements on the local test database chose it in both plan modes with enable_seqscan on and off, and with the
  // two indexes dropped the same plans named other indexes. enable_seqscan = off stays, so the case is about which
  // index serves the statement, not about the table's size.
  describe('the M24 partial movements indexes as raseed_app, custom and generic plans (M24 Task 8)', () => {
    const company = '00000000-0000-4000-8000-000000000024';
    const project = '00000000-0000-4000-8000-000000000025';
    const item = '00000000-0000-4000-8000-000000000026';
    const user = '00000000-0000-4000-8000-000000000027';
    const category = '00000000-0000-4000-8000-000000000028';
    const statements = {
      expiry: {
        index: 'movements_companyId_expiryDate_receipt_idx',
        types: '(uuid, date)',
        sql: `SELECT m."id", m."projectId", m."itemId", m."qty" FROM "movements" m
          WHERE m."companyId" = $1::uuid AND m."type" = 'RECEIPT' AND m."voided" = false
            AND m."expiryDate" IS NOT NULL AND m."expiryDate" <= $2::date`,
        args: `('${company}', '2026-12-31')`,
      },
      void: {
        index: 'movements_companyId_projectId_itemId_void_idx',
        types: '(uuid, uuid, uuid)',
        sql: `SELECT v."voidsMovementId" FROM "movements" v
          WHERE v."companyId" = $1::uuid AND v."projectId" = $2::uuid AND v."itemId" = $3::uuid
            AND v."type" = 'VOID' AND NOT v."voided"`,
        args: `('${company}', '${project}', '${item}')`,
      },
      // M38 (D-241): the first page of GET /movements, company-wide. Read in the index's order, so it needs no sort.
      newest: {
        index: 'movements_companyId_occurredAt_createdAt_id_idx',
        types: '(uuid)',
        sql: `SELECT m."id", m."type", m."qty" FROM "movements" m
          WHERE m."companyId" = $1::uuid
          ORDER BY m."occurredAt" DESC, m."createdAt" DESC, m."id" DESC LIMIT 51`,
        args: `('${company}')`,
      },
    } as const;

    const explain = async (which: keyof typeof statements, mode: 'force_custom_plan' | 'force_generic_plan'): Promise<string> => {
      try {
        await admin.$transaction(
          async (tx) => {
            // The seed, as the admin role (it bypasses RLS and the append-only grants), raw SQL as in
            // test/helpers/ledger-fixture.ts.
            await tx.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt")
              VALUES (${company}::uuid, 'M24 index probe', 'en', now(), now())`;
            await tx.$executeRaw`INSERT INTO projects (id, "companyId", name, status, "extraSeats",
                "storekeeperCanEnterPrices", "requireApprovalOverPlan", "createdAt", "updatedAt")
              VALUES (${project}::uuid, ${company}::uuid, 'Site', 'ACTIVE', 0, false, false, now(), now())`;
            await tx.$executeRaw`INSERT INTO users (id, "companyId", role, name, email, "passwordHash", "createdAt", "updatedAt")
              VALUES (${user}::uuid, ${company}::uuid, 'STORES_MANAGER', 'Probe', 'm24-index-probe@fixture.test', 'x', now(), now())`;
            await tx.$executeRaw`INSERT INTO categories (id, "companyId", "nameEn", "createdAt", "updatedAt")
              VALUES (${category}::uuid, ${company}::uuid, 'Cement', now(), now())`;
            await tx.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "categoryId", unit, "createdAt", "updatedAt")
              VALUES (${item}::uuid, ${company}::uuid, 'CEM-1', 'Cement', ${category}::uuid, 'bag', now(), now())`;
            // 4,000 receipts on one ledger; every 200th carries an expiry date (20 dated receipts).
            await tx.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty,
                "unitPrice", "occurredAt", "createdById", "expiryDate")
              SELECT gen_random_uuid(), ${company}::uuid, ${project}::uuid, ${item}::uuid, 'RECEIPT', 'IN', 1, 10,
                timestamp '2026-01-01' + n * interval '1 minute', ${user}::uuid,
                CASE WHEN n % 200 = 0 THEN date '2026-06-01' + (n / 200) ELSE NULL END
              FROM generate_series(1, 4000) AS n`;
            // 5 live VOIDs of undated receipts, and the receipts they reverse marked voided.
            await tx.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty,
                "occurredAt", "createdById", "voidsMovementId", reason)
              SELECT gen_random_uuid(), r."companyId", r."projectId", r."itemId", 'VOID', 'OUT', r.qty, r."occurredAt",
                r."createdById", r.id, 'Index probe'
              FROM (SELECT * FROM movements WHERE "companyId" = ${company}::uuid AND "expiryDate" IS NULL
                    ORDER BY "occurredAt" LIMIT 5) r`;
            await tx.$executeRaw`UPDATE movements SET voided = true WHERE id IN (
              SELECT "voidsMovementId" FROM movements WHERE "companyId" = ${company}::uuid AND type = 'VOID')`;
            await tx.$executeRawUnsafe('ANALYZE movements');

            const { types, sql, args } = statements[which];
            await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
            await tx.$executeRawUnsafe(`SET LOCAL plan_cache_mode = ${mode}`);
            await tx.$executeRawUnsafe('SET LOCAL ROLE raseed_app');
            await tx.$executeRaw`SELECT set_config('app.current_company_id', ${company}, true)`;
            const stmt = `m24_t8_${which}_${mode}`;
            await tx.$executeRawUnsafe(`PREPARE ${stmt}${types} AS ${sql}`);
            const rows = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(`EXPLAIN EXECUTE ${stmt}${args}`);
            // PREPARE is session state, not transactional, so the rollback would keep it: deallocate it first.
            await tx.$executeRawUnsafe(`DEALLOCATE ${stmt}`);
            throw new RollBack(rows.map((r) => r['QUERY PLAN']).join('\n'));
          },
          { timeout: 60_000 },
        );
      } catch (e) {
        if (e instanceof RollBack) return e.plan;
        throw e;
      }
      throw new Error('the seeding transaction committed; it must roll back');
    };

    it.each([
      ['expiry', 'force_custom_plan'],
      ['expiry', 'force_generic_plan'],
      ['void', 'force_custom_plan'],
      ['void', 'force_generic_plan'],
    ] as const)('%s, %s: the plan uses its partial index', async (which, mode) => {
      expect(await explain(which, mode)).toContain(statements[which].index);
    });

    it.each(['force_custom_plan', 'force_generic_plan'] as const)('newest first, %s: the plan walks the index and sorts nothing (M38)', async (mode) => {
      const plan = await explain('newest', mode);
      expect(plan).toContain(statements.newest.index);
      expect(plan).not.toContain('Sort');
    });
  });

  // M25 Task 2: the global search's document-number queries (SearchService, exported as transfersQuery and
  // movementsQuery so this explains the text production runs), as raseed_app with the tenant GUC set, in the M24 Task 8
  // recipe above: seed as admin in a transaction that is rolled back (a near-empty table plans differently), ANALYZE,
  // enable_seqscan = off, SET LOCAL ROLE raseed_app, set the tenant, PREPARE, EXPLAIN EXECUTE.
  // Parameter types: Prisma binds a JS string as text and a JS integer as bigint, and the SQL casts the company with
  // `$1::uuid`, so the statement is prepared as (text, text, bigint), not (uuid, ...), and executed with the builder's
  // own `.values`. Only a minority of rows carry a docNo (every 12th; production: 168 of 1,983).
  // "With the M23-b indexes": the two CREATE INDEX statements are read from the M23-b migration file at test time, so
  // they are its text exactly; DDL is transactional, so creating them here works after the drop too. As the app role
  // under RLS the planner may still pick such an index as a small companyId index, but `lower("docNo") LIKE` can
  // never be an Index Cond (lower(text) and textlike are not leakproof): it stays a Filter. That is why they went.
  // That the migration dropped them is its own case, last.
  describe('document-number search under RLS (M25 Task 2)', () => {
    const company = '00000000-0000-4000-8000-000000000124';
    const project = '00000000-0000-4000-8000-000000000125';
    const project2 = '00000000-0000-4000-8000-000000000129';
    const item = '00000000-0000-4000-8000-000000000126';
    const user = '00000000-0000-4000-8000-000000000127';
    const category = '00000000-0000-4000-8000-000000000128';
    const m23bIndexes = readFileSync(`${__dirname}/../prisma/migrations/20261219100000_m23b_docno_search/migration.sql`, 'utf8')
      .split('\n')
      .filter((line) => !line.startsWith('--'))
      .join('\n')
      .split(';')
      .map((statement) => statement.trim())
      .filter(Boolean);
    const statements = {
      movements: { table: 'movements', build: movementsQuery },
      transfers: { table: 'transfers', build: transfersQuery },
    } as const;

    const literal = (v: unknown): string => (typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : String(v));

    const explain = async (
      which: keyof typeof statements,
      mode: 'force_custom_plan' | 'force_generic_plan',
    ): Promise<string> => {
      const query: Prisma.Sql = statements[which].build(company, likePrefix('dn-'));
      try {
        await admin.$transaction(
          async (tx) => {
            await tx.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt")
              VALUES (${company}::uuid, 'M25 docNo probe', 'en', now(), now())`;
            await tx.$executeRaw`INSERT INTO projects (id, "companyId", name, status, "extraSeats",
                "storekeeperCanEnterPrices", "requireApprovalOverPlan", "createdAt", "updatedAt")
              VALUES (${project}::uuid, ${company}::uuid, 'Site', 'ACTIVE', 0, false, false, now(), now()),
                     (${project2}::uuid, ${company}::uuid, 'Site 2', 'ACTIVE', 0, false, false, now(), now())`;
            await tx.$executeRaw`INSERT INTO users (id, "companyId", role, name, email, "passwordHash", "createdAt", "updatedAt")
              VALUES (${user}::uuid, ${company}::uuid, 'STORES_MANAGER', 'Probe', 'm25-docno-probe@fixture.test', 'x', now(), now())`;
            await tx.$executeRaw`INSERT INTO categories (id, "companyId", "nameEn", "createdAt", "updatedAt")
              VALUES (${category}::uuid, ${company}::uuid, 'Cement', now(), now())`;
            await tx.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "categoryId", unit, "createdAt", "updatedAt")
              VALUES (${item}::uuid, ${company}::uuid, 'CEM-1', 'Cement', ${category}::uuid, 'bag', now(), now())`;
            // 4,000 receipts, every 12th with a document number (333 of them); 4,000 transfers likewise.
            await tx.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty,
                "unitPrice", "occurredAt", "createdById", "docNo")
              SELECT gen_random_uuid(), ${company}::uuid, ${project}::uuid, ${item}::uuid, 'RECEIPT', 'IN', 1, 10,
                timestamp '2026-01-01' + n * interval '1 minute', ${user}::uuid,
                CASE WHEN n % 12 = 0 THEN 'DN-' || n ELSE NULL END
              FROM generate_series(1, 4000) AS n`;
            await tx.$executeRaw`INSERT INTO transfers (id, "companyId", "fromProjectId", "toProjectId", status, "occurredAt",
                "dispatchedById", "docNo", "createdAt", "updatedAt")
              SELECT gen_random_uuid(), ${company}::uuid, ${project}::uuid, ${project2}::uuid, 'DISPATCHED',
                timestamp '2026-01-01' + n * interval '1 minute', ${user}::uuid,
                CASE WHEN n % 12 = 0 THEN 'DN-' || n ELSE NULL END, now(), now()
              FROM generate_series(1, 4000) AS n`;
            await tx.$executeRawUnsafe('ANALYZE movements');
            await tx.$executeRawUnsafe('ANALYZE transfers');
            for (const ddl of m23bIndexes) await tx.$executeRawUnsafe(ddl);

            await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
            await tx.$executeRawUnsafe(`SET LOCAL plan_cache_mode = ${mode}`);
            await tx.$executeRawUnsafe('SET LOCAL ROLE raseed_app');
            await tx.$executeRaw`SELECT set_config('app.current_company_id', ${company}, true)`;
            // Unique per run: PREPARE is session state, not transactional, so a leftover would break the next case.
            const stmt = `m25_t2_${which}_${mode}_${Date.now()}`;
            await tx.$executeRawUnsafe(`PREPARE ${stmt}(text, text, bigint) AS ${query.text}`);
            try {
              const rows = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
                `EXPLAIN EXECUTE ${stmt}(${query.values.map(literal).join(', ')})`,
              );
              throw new RollBack(rows.map((r) => r['QUERY PLAN']).join('\n'));
            } finally {
              // Best effort: after a failed EXPLAIN the transaction is aborted and this fails too, which the unique name covers.
              await tx.$executeRawUnsafe(`DEALLOCATE ${stmt}`).catch(() => undefined);
            }
          },
          { timeout: 60_000 },
        );
      } catch (e) {
        if (e instanceof RollBack) return e.plan;
        throw e;
      }
      throw new Error('the seeding transaction committed; it must roll back');
    };

    const cases = [
      ['movements', 'force_custom_plan'],
      ['movements', 'force_generic_plan'],
      ['transfers', 'force_custom_plan'],
      ['transfers', 'force_generic_plan'],
    ] as const;

    it.each(cases)('%s, %s, with the M23-b indexes: the docNo match is a Filter, never an Index Cond', async (which, mode) => {
      const plan = await explain(which, mode);
      expect(plan).toContain(statements[which].table);
      expect(plan).toMatch(/Filter: .*lower\(/);
      const indexConds = plan.split('\n').filter((line) => line.includes('Index Cond:'));
      expect(indexConds.length).toBeGreaterThan(0);
      for (const line of indexConds) expect(line).not.toMatch(/docNo|lower\(/);
    });

    // The state after migration 20261221100000_m25_drop_docno_search_indexes. The cases above create the indexes inside
    // their own transaction, which is rolled back (DDL is transactional), so they never leave one behind.
    it('the M23-b docNo indexes are gone', async () => {
      for (const name of ['movements_companyId_docNo_search_idx', 'transfers_companyId_docNo_search_idx']) {
        const def = await indexdef(name);
        if (def !== null) {
          throw new Error(
            `${name} exists: the M25 migration drops it. Under RLS lower("docNo") LIKE cannot use it; a new index on docNo needs the leakproof check in D-195.`,
          );
        }
      }
    });
  });
});
