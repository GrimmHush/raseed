import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';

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

  // M17 (audit A1): the resolve-marker lookup binds `action` as a parameter (Prisma sends $1, $2), and a partial index
  // WHERE action = 'PAYMENT_UNAPPLIED_RESOLVED' is only provable from a literal. RESULT, recorded by this test: a
  // CUSTOM plan (parameter values known; what an unnamed or the first executions of a prepared statement get, and what
  // plan_cache_mode = auto keeps while it is cheaper, here by far) uses the partial index; a forced GENERIC plan cannot,
  // and falls back to the (at) index with a filter. So the index is not wasted, but it depends on custom plans: if this
  // lookup is ever seen scanning the platform trail, plan_cache_mode or a literal predicate is the first thing to check.
  describe('the partial resolve-marker index under custom and generic plans (M17, A1)', () => {
    const explain = async (mode: 'force_custom_plan' | 'force_generic_plan'): Promise<string> =>
      admin.$transaction(async (tx) => {
        // One connection for SET / PREPARE / EXPLAIN. enable_seqscan = off: the question is whether the index CAN be
        // used, not what the planner prefers on a small table.
        await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
        await tx.$executeRawUnsafe(`SET LOCAL plan_cache_mode = ${mode}`);
        const stmt = `m17_a1_${mode}`;
        await tx.$executeRawUnsafe(
          `PREPARE ${stmt}(text, uuid) AS SELECT "at", "details" FROM platform_audit_logs WHERE "action" = $1 AND "company_id" = $2 ORDER BY "at" ASC, "id" ASC`,
        );
        try {
          const rows = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
            `EXPLAIN EXECUTE ${stmt}('PAYMENT_UNAPPLIED_RESOLVED', '00000000-0000-4000-8000-000000000001')`,
          );
          return rows.map((r) => r['QUERY PLAN']).join('\n');
        } finally {
          await tx.$executeRawUnsafe(`DEALLOCATE ${stmt}`);
        }
      });

    it('a custom plan uses platform_audit_logs_company_id_unapplied_resolved_idx', async () => {
      expect(await explain('force_custom_plan')).toContain('platform_audit_logs_company_id_unapplied_resolved_idx');
    });

    it('a forced generic plan cannot (recorded result: it filters through the (at) index instead)', async () => {
      expect(await explain('force_generic_plan')).not.toContain('platform_audit_logs_company_id_unapplied_resolved_idx');
    });
  });
});
