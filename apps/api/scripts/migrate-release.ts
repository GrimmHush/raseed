import { spawnSync } from 'node:child_process';
import { withUtcSession } from '../src/prisma/utc-session';

/**
 * FR-I3 (D-119, D-132): the release command's migration step, `npm run db:release` (Railway's pre-deploy command).
 * Runs `prisma migrate deploy` with MIGRATION_DATABASE_URL (the schema's `directUrl`, which Migrate connects with)
 * carrying `options=-c TimeZone=UTC`, so a migration that compares a `TIMESTAMP(3)` column with `now()` sees UTC
 * whatever the server, database or role default is. The FR-I3 probe proved Prisma 6.1's schema engine honours that
 * URL option (a database defaulting to UTC+14 recorded `UTC`, source `client`) and ignores PGTZ.
 *
 * Exits with prisma's exit code. Never prints a URL.
 */
export function releaseMigrationEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const url = env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('MIGRATION_DATABASE_URL is not set');
  return { ...env, MIGRATION_DATABASE_URL: withUtcSession(url) };
}

function main(): number {
  let env: NodeJS.ProcessEnv;
  try {
    env = releaseMigrationEnv(process.env);
  } catch (error) {
    console.error(`db:release: ${(error as Error).message}`);
    return 1;
  }
  const cli = require.resolve('prisma/build/index.js');
  const run = spawnSync(process.execPath, [cli, 'migrate', 'deploy'], { stdio: 'inherit', env });
  if (run.error) {
    console.error(`db:release: could not start prisma (${run.error.name})`);
    return 1;
  }
  return run.status ?? 1;
}

if (require.main === module) process.exit(main());
