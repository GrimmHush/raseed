import { releaseMigrationEnv } from './migrate-release';

/** FR-I3 (D-132): the release migration runs in a UTC session, whatever the server, database or role zone. */
describe('migrate-release (db:release)', () => {
  it('pins MIGRATION_DATABASE_URL, the URL prisma migrate deploy connects with (directUrl), to a UTC session', () => {
    const env = releaseMigrationEnv({ MIGRATION_DATABASE_URL: 'postgresql://owner:pw@db:5432/raseed?schema=public', DATABASE_URL: 'postgresql://app:pw@db:5432/raseed', OTHER: 'x' });
    expect(env.MIGRATION_DATABASE_URL).toBe('postgresql://owner:pw@db:5432/raseed?schema=public&options=-c%20TimeZone%3DUTC');
    // Nothing else changes.
    expect(env.DATABASE_URL).toBe('postgresql://app:pw@db:5432/raseed');
    expect(env.OTHER).toBe('x');
  });

  it('refuses a missing MIGRATION_DATABASE_URL, without echoing any URL', () => {
    expect(() => releaseMigrationEnv({ DATABASE_URL: 'postgresql://app:secret@db/raseed' })).toThrow('MIGRATION_DATABASE_URL is not set');
    expect(() => releaseMigrationEnv({ MIGRATION_DATABASE_URL: '' })).toThrow('MIGRATION_DATABASE_URL is not set');
  });

  it('db:release runs this wrapper, never prisma migrate deploy directly', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pkg = require('../package.json') as { scripts: Record<string, string> };
    expect(pkg.scripts['db:release']).toBe('node dist/scripts/migrate-release.js && node dist/prisma/seed.js');
  });
});
