import { config } from 'dotenv';
import { assertLocalSeedDatabase } from '../../scripts/seed-guard';
import baseGlobalSetup from '../global-setup';

/** The TEST_* URLs test/setup-env.ts later copies into the app's names: every connection seed:large opens. */
export const SEED_LARGE_TEST_KEYS = [
  'TEST_DATABASE_URL',
  'TEST_ADMIN_DATABASE_URL',
  'TEST_AUTH_DATABASE_URL',
  'TEST_PLATFORM_DATABASE_URL',
  'TEST_MIGRATION_DATABASE_URL',
] as const;

/**
 * seed:large's global setup (jest-seed.config.js). The e2e global setup it wraps writes the plan rows on
 * TEST_ADMIN_DATABASE_URL before any spec runs, so the local-database guard (scripts/seed-guard.ts) runs here first,
 * on the URLs as .env gives them, before that or anything else connects.
 */
export async function guardedSeedSetup(env: NodeJS.ProcessEnv, base: () => Promise<void>): Promise<void> {
  assertLocalSeedDatabase(env, SEED_LARGE_TEST_KEYS);
  await base();
}

export default async function seedGlobalSetup(): Promise<void> {
  config({ path: `${__dirname}/../../../../.env` });
  await guardedSeedSetup(process.env, baseGlobalSetup);
}
