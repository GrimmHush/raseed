import { assertLocalSeedDatabase } from './seed-guard';

/**
 * The guard `pnpm db:reset` runs before it destroys anything (M19 T8, D-183). `db:reset` drops the local Docker
 * volume and re-applies every migration with `migrate deploy` to both databases, so it first checks that the URLs
 * `db:deploy` and `db:deploy:test` would read are local and name the right database: `raseed_dev` for the first,
 * `raseed_test` for the second. Pure apart from `main`: the same host and database rules as the seeds
 * (`seed-guard.ts`), and errors name the variable, never the URL.
 */
export const RESET_MODES = { dev: 'raseed_dev', test: 'raseed_test' } as const;
export type ResetMode = keyof typeof RESET_MODES;
export const RESET_KEYS = ['DATABASE_URL', 'MIGRATION_DATABASE_URL'] as const;

/** The database `env` points `db:deploy` (dev) or `db:deploy:test` (test) at; throws unless it is the local one. */
export function assertResetTarget(env: NodeJS.ProcessEnv, mode: string): string {
  if (mode !== 'dev' && mode !== 'test') throw new Error(`db-reset-guard: mode must be dev or test, got "${mode}"`);
  let database: string;
  try {
    database = assertLocalSeedDatabase(env, RESET_KEYS);
  } catch (error) {
    // seed-guard's text ends "refusing to seed"; this guard guards a reset.
    throw new Error((error instanceof Error ? error.message : String(error)).replace(/refusing to seed$/, 'refusing to reset').replace(/^(\w+) must be set to seed$/, '$1 must be set to reset'));
  }
  if (database !== RESET_MODES[mode]) {
    throw new Error(`${RESET_KEYS.join(' and ')} name "${database}" for ${mode}, not ${RESET_MODES[mode]}; refusing to reset`);
  }
  return database;
}

if (require.main === module) {
  try {
    process.stdout.write(`db:reset: ${assertResetTarget(process.env, process.argv[2] ?? '')} is local\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
