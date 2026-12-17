import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertLocalSeedDatabase } from './seed-guard';

/**
 * `pnpm --filter @raseed/api seed:demo` (M16 Task 18, audit-18 B8): a demo company per language (English and
 * Arabic) with the data every screen shows, through the RUNNING API at http://localhost:3000. It reuses the browser
 * suite's seed, e2e/helpers/seed-screens.ts: users in every role, items with receipts, issues and a voided receipt,
 * an edit request, a transfer in transit, an assigned asset, an import job, a plan line and a custom field.
 *
 * Start the API first (`pnpm dev`); the seed writes to the database in DATABASE_URL (from the root .env) and,
 * for the plan upgrade and an edit-window back-date, through ADMIN_DATABASE_URL. The local-database guard runs on
 * both before anything connects, then the API's /health must report that same database
 * (e2e/assert-test-database.ts), so a server started on another database is refused before the first write.
 * Limit: that check compares the database NAME only, not the host, so an API on another host whose database is also
 * called `raseed_test` would pass it. `seed:demo` cannot confirm where the API's database lives.
 */

export const SEED_DEMO_KEYS = ['DATABASE_URL', 'ADMIN_DATABASE_URL'] as const;
const API = 'http://localhost:3000';

export interface DemoCompany {
  companyName: string;
  founder: { email: string; password: string };
  storesManager: { email: string; password: string };
  storekeeper: { email: string; password: string };
  accountant: { email: string; password: string };
}

export interface SeedDemoDeps {
  /** Refuses unless the API at `apiBase` reports the database `databaseUrl` names. */
  assertApiDatabase: (apiBase: string, databaseUrl: string) => Promise<void>;
  seed: (lang: 'en' | 'ar', label: string) => Promise<DemoCompany>;
}

export async function seedDemo(env: NodeJS.ProcessEnv, deps: SeedDemoDeps): Promise<{ database: string; companies: DemoCompany[] }> {
  const database = assertLocalSeedDatabase(env, SEED_DEMO_KEYS);
  // seed-screens.ts reads the browser suite's names for the same two URLs.
  env['TEST_DATABASE_URL'] = env['DATABASE_URL'];
  env['TEST_ADMIN_DATABASE_URL'] = env['ADMIN_DATABASE_URL'];
  await deps.assertApiDatabase(API, env['DATABASE_URL']!);
  const companies: DemoCompany[] = [];
  for (const lang of ['en', 'ar'] as const) companies.push(await deps.seed(lang, 'demo'));
  return { database, companies };
}

/**
 * The e2e helpers are ESM at the repo root (`.ts` imports, `import.meta`, @playwright/test), outside this
 * CommonJS package, so they are loaded at run time by URL; tsx compiles them. The root typecheck covers them.
 */
async function loadDeps(): Promise<SeedDemoDeps> {
  const e2e = (file: string) => pathToFileURL(path.resolve(__dirname, '../../../e2e', file)).href;
  const { assertTestDatabase } = (await import(e2e('assert-test-database.ts'))) as { assertTestDatabase: SeedDemoDeps['assertApiDatabase'] };
  const { seedScreens } = (await import(e2e('helpers/seed-screens.ts'))) as { seedScreens: SeedDemoDeps['seed'] };
  return { assertApiDatabase: (apiBase, url) => assertTestDatabase(apiBase, url), seed: seedScreens };
}

/**
 * The guard first, then the load: `load` (loadDeps) imports the e2e helpers, which must not run (or load) for a refused
 * database. Exported with `load` injectable so the order is tested (M18, carry T-seed: seed-guard.test.ts).
 */
export async function run(env: NodeJS.ProcessEnv, load: () => Promise<SeedDemoDeps> = loadDeps): Promise<{ database: string; companies: DemoCompany[] }> {
  assertLocalSeedDatabase(env, SEED_DEMO_KEYS);
  return seedDemo(env, await load());
}

async function main(): Promise<void> {
  const { database, companies } = await run(process.env);
  const who = (role: string, c: { email: string; password: string }) => `  ${role.padEnd(15)} ${c.email} / ${c.password}\n`;
  process.stdout.write(`seed:demo: two demo companies in ${database} (local only):\n`);
  for (const c of companies) {
    process.stdout.write(`${c.companyName}\n`);
    process.stdout.write(who('management', c.founder) + who('stores manager', c.storesManager) + who('storekeeper', c.storekeeper) + who('accountant', c.accountant));
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
