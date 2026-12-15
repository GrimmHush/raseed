import type { TestApp } from '../test/helpers/app';
import type { LargeTenant } from '../test/perf/large-tenant';
import { assertLocalSeedDatabase } from './seed-guard';

/**
 * `pnpm --filter @raseed/api seed:large` (M16 Task 18, audit-18 B8): one large tenant for trying the app at the
 * checklist 04 size, built by the load test's `buildLargeTenant` (test/perf/large-tenant.ts): 2,000 items, 10
 * projects and 50,000 movements by default; `SEED_LARGE_ITEMS`, `SEED_LARGE_PROJECTS` and `SEED_LARGE_MOVEMENTS`
 * change them. It adds a tenant with a fresh slug and never resets the database.
 *
 * It runs under Jest (test/seed/seed-large.seed-spec.ts, jest-seed.config.js) because tsx cannot boot the Nest app
 * (esbuild emits no decorator metadata), so test/setup-env.ts points it at the TEST database. The local-database
 * guard runs twice: in the config's global setup (test/seed/global-setup.ts) on the TEST_* URLs, before the e2e
 * global setup writes the plan rows, which is the first connection; and here on the effective URLs before the app
 * is created. A non-local or non-raseed database is refused before any connection.
 */

/** Every connection the Nest app and the builder open. */
export const SEED_LARGE_KEYS = ['DATABASE_URL', 'ADMIN_DATABASE_URL', 'AUTH_DATABASE_URL', 'PLATFORM_DATABASE_URL'] as const;
export const SEED_LARGE_OPTIONAL_KEYS = ['MIGRATION_DATABASE_URL'] as const;

export interface SeedLargeDeps {
  createApp: () => Promise<TestApp>;
  build: (ctx: TestApp, opts: { items?: number; projects?: number; movements?: number }) => Promise<LargeTenant>;
}

const count = (v: string | undefined): number | undefined => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`seed:large sizes must be positive whole numbers, not "${v}"`);
  return n;
};

export async function seedLarge(env: NodeJS.ProcessEnv, deps: SeedLargeDeps): Promise<{ database: string; built: LargeTenant }> {
  const database = assertLocalSeedDatabase(env, SEED_LARGE_KEYS, SEED_LARGE_OPTIONAL_KEYS);
  const opts = { items: count(env['SEED_LARGE_ITEMS']), projects: count(env['SEED_LARGE_PROJECTS']), movements: count(env['SEED_LARGE_MOVEMENTS']) };
  const ctx = await deps.createApp();
  try {
    return { database, built: await deps.build(ctx, opts) };
  } finally {
    await ctx.close();
  }
}
