import { config } from 'dotenv';

config({ path: `${__dirname}/../../../.env` });

// Point every connection at the test database. Loud failure beats quietly
// running the suite -- which truncates tables -- against the dev database.
const required = ['TEST_DATABASE_URL', 'TEST_MIGRATION_DATABASE_URL', 'TEST_AUTH_DATABASE_URL', 'TEST_ADMIN_DATABASE_URL'] as const;
for (const key of required) {
  if (!process.env[key]) throw new Error(`${key} must be set to run the e2e suite`);
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.MIGRATION_DATABASE_URL = process.env.TEST_MIGRATION_DATABASE_URL;
process.env.AUTH_DATABASE_URL = process.env.TEST_AUTH_DATABASE_URL;
process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;
