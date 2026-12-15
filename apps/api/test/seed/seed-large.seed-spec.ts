import { seedLarge } from '../../scripts/seed-large';
import { createTestApp } from '../helpers/app';
import { buildLargeTenant } from '../perf/large-tenant';

/**
 * The runner of `pnpm --filter @raseed/api seed:large` (scripts/seed-large.ts), not a test: jest-seed.config.js is the
 * only config that matches it, so neither `test:e2e` nor `test:perf` nor CI runs it.
 */
it('seeds one large tenant into the local database', async () => {
  const { database, built } = await seedLarge(process.env, { createApp: () => createTestApp(), build: buildLargeTenant });
  process.stdout.write(
    `seed:large: ${database}: company ${built.tenant.slug} (${built.itemIds.length} items, ${built.projectIds.length} projects, ` +
      `${built.movements} movements). Sign in as ${built.tenant.email} with the test password (test/helpers/tenants.ts).\n`,
  );
});
