import { assertResetTarget } from './db-reset-guard';

const url = (host: string, db: string, query = '') => `postgresql://u:secret-pw@${host}:5433/${db}?schema=public${query}`;
const env = (host: string, db: string, migrationDb = db): NodeJS.ProcessEnv => ({
  DATABASE_URL: url(host, db),
  MIGRATION_DATABASE_URL: url(host, migrationDb),
});

describe('db:reset guard (M19 T8)', () => {
  it('accepts the local dev and test databases', () => {
    expect(assertResetTarget(env('localhost', 'raseed_dev'), 'dev')).toBe('raseed_dev');
    expect(assertResetTarget(env('127.0.0.1', 'raseed_test'), 'test')).toBe('raseed_test');
  });

  it('refuses a non-local host, and a host smuggled in the query', () => {
    expect(() => assertResetTarget(env('db.example.com', 'raseed_dev'), 'dev')).toThrow(/not a localhost database.*refusing to reset$/);
    expect(() => assertResetTarget(env('proxy.rlwy.net', 'raseed_dev'), 'dev')).toThrow(/localhost/);
    expect(() => assertResetTarget({ ...env('localhost', 'raseed_dev'), DATABASE_URL: url('localhost', 'raseed_dev', '&host=db.example.com') }, 'dev')).toThrow(/localhost/);
  });

  it('refuses a database that is not the mode\'s, and one that is neither', () => {
    expect(() => assertResetTarget(env('localhost', 'raseed_test'), 'dev')).toThrow(/not raseed_dev/);
    expect(() => assertResetTarget(env('localhost', 'raseed_dev'), 'test')).toThrow(/not raseed_test/);
    expect(() => assertResetTarget(env('localhost', 'postgres'), 'dev')).toThrow(/raseed_test or raseed_dev/);
    expect(() => assertResetTarget(env('localhost', 'production'), 'test')).toThrow(/refusing/);
  });

  it('refuses when the two URLs name different databases, or one is missing', () => {
    expect(() => assertResetTarget(env('localhost', 'raseed_dev', 'raseed_test'), 'dev')).toThrow(/same database/);
    expect(() => assertResetTarget({ DATABASE_URL: url('localhost', 'raseed_dev') }, 'dev')).toThrow(/MIGRATION_DATABASE_URL must be set to reset/);
  });

  it('refuses an unknown mode, and never prints the password', () => {
    expect(() => assertResetTarget(env('localhost', 'raseed_dev'), '')).toThrow(/mode must be dev or test/);
    let message = '';
    try {
      assertResetTarget(env('db.example.com', 'raseed_dev'), 'dev');
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).not.toContain('secret-pw');
    expect(message).toContain('DATABASE_URL');
    expect(message).not.toMatch(/refusing to seed/);
  });
});
