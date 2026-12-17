import { assertLocalSeedDatabase, seedDatabaseName } from './seed-guard';
import { guardedSeedSetup } from '../test/seed/global-setup';
import { run as runSeedDemo, seedDemo, type SeedDemoDeps } from './seed-demo';
import { seedLarge, type SeedLargeDeps } from './seed-large';

// M16 Task 18 (audit-18 B8): seed:demo and seed:large write only to a local raseed_test or raseed_dev database.
const url = (host: string, name: string, query = '') => `postgresql://raseed:s3cret-pw@${host}/${name}?schema=public${query}`;

describe('seed guard: a seed refuses any database but a local raseed_test or raseed_dev', () => {
  it.each([
    ['localhost:5433', 'raseed_dev'],
    ['localhost', 'raseed_test'],
    ['127.0.0.1:5432', 'raseed_dev'],
    ['[::1]:5433', 'raseed_test'],
    ['LOCALHOST:5433', 'raseed_dev'], // WHATWG URL does not lowercase the host of a non-special scheme
  ])('accepts %s/%s', (host, name) => {
    expect(seedDatabaseName('DATABASE_URL', url(host, name))).toBe(name);
  });

  it('refuses a non-local host even when the name is allowed', () => {
    expect(() => seedDatabaseName('DATABASE_URL', url('db.railway.internal:5432', 'raseed_dev'))).toThrow(/not a localhost database/);
  });

  it('refuses a non-allowed database name even on localhost', () => {
    expect(() => seedDatabaseName('DATABASE_URL', url('localhost:5433', 'railway'))).toThrow(/names "railway", not raseed_test or raseed_dev/);
  });

  it.each([
    ['a host that only starts with localhost', url('localhost.evil.com', 'raseed_dev')],
    ['user info that says localhost', 'postgresql://localhost@remote.example.com/raseed_dev'],
    ['a host= query parameter', url('localhost', 'raseed_dev', '&host=remote.example.com')],
    ['a hostaddr= query parameter', url('localhost', 'raseed_dev', '&hostaddr=10.0.0.5')],
    ['two hosts', 'postgresql://u:p@localhost,remote.example.com/raseed_dev'],
  ])('refuses %s', (_label, bad) => {
    expect(() => seedDatabaseName('DATABASE_URL', bad)).toThrow(/not a localhost database/);
  });

  it.each([
    ['an unset URL', undefined, /must be set/],
    ['an empty URL', '', /must be set/],
    ['an unparsable URL', 'not a url', /not a database URL/],
    ['a URL that is not PostgreSQL', 'mysql://u:p@localhost/raseed_dev', /not a PostgreSQL URL/],
  ])('refuses %s', (_label, bad, message) => {
    expect(() => seedDatabaseName('DATABASE_URL', bad)).toThrow(message);
  });

  it('never prints the URL or its password', () => {
    for (const bad of [url('remote.example.com', 'raseed_dev'), url('localhost', 'prod')]) {
      expect(() => seedDatabaseName('ADMIN_DATABASE_URL', bad)).toThrow(/^ADMIN_DATABASE_URL /);
      try {
        seedDatabaseName('ADMIN_DATABASE_URL', bad);
      } catch (e) {
        expect((e as Error).message).not.toContain('s3cret-pw');
      }
    }
  });

  it('checks every key, and refuses keys that name different databases', () => {
    const env = { DATABASE_URL: url('localhost', 'raseed_dev'), ADMIN_DATABASE_URL: url('localhost', 'raseed_test') };
    expect(() => assertLocalSeedDatabase(env, ['DATABASE_URL', 'ADMIN_DATABASE_URL'])).toThrow(/do not all name the same database/);
    expect(() => assertLocalSeedDatabase({ ...env, ADMIN_DATABASE_URL: url('remote', 'raseed_dev') }, ['DATABASE_URL', 'ADMIN_DATABASE_URL'])).toThrow(
      /^ADMIN_DATABASE_URL is not a localhost database/,
    );
    expect(() => assertLocalSeedDatabase({ DATABASE_URL: url('localhost', 'raseed_dev') }, ['DATABASE_URL', 'ADMIN_DATABASE_URL'])).toThrow(
      /^ADMIN_DATABASE_URL must be set/,
    );
    const optional = { DATABASE_URL: url('localhost', 'raseed_dev'), MIGRATION_DATABASE_URL: url('remote', 'raseed_dev') };
    expect(() => assertLocalSeedDatabase(optional, ['DATABASE_URL'], ['MIGRATION_DATABASE_URL'])).toThrow(/^MIGRATION_DATABASE_URL /);
    expect(assertLocalSeedDatabase({ DATABASE_URL: url('localhost', 'raseed_dev') }, ['DATABASE_URL'], ['MIGRATION_DATABASE_URL'])).toBe('raseed_dev');
  });
});

describe('the seeds run the guard before any connection', () => {
  const local = (name: string) => ({
    DATABASE_URL: url('localhost', name),
    ADMIN_DATABASE_URL: url('localhost', name),
    AUTH_DATABASE_URL: url('localhost', name),
    PLATFORM_DATABASE_URL: url('localhost', name),
  });

  const keys = (list: readonly string[], name: string) => Object.fromEntries(list.map((k) => [k, url('localhost', name)]));
  // Every URL each seed opens, written out here rather than read from the seed's own list, so dropping a key from
  // that list fails its rows: each key alone bad, the rest good.
  const DEMO_URLS = ['DATABASE_URL', 'ADMIN_DATABASE_URL'];
  const LARGE_URLS = ['DATABASE_URL', 'ADMIN_DATABASE_URL', 'AUTH_DATABASE_URL', 'PLATFORM_DATABASE_URL', 'MIGRATION_DATABASE_URL'];
  const LARGE_SETUP_URLS = LARGE_URLS.map((k) => `TEST_${k}`);
  const oneBad = (list: readonly string[]) =>
    list.flatMap((key) => [
      [`${key} non-local`, { ...keys(list, 'raseed_test'), [key]: url('db.railway.internal', 'raseed_test') }],
      [`${key} naming another database`, { ...keys(list, 'raseed_test'), [key]: url('localhost', 'raseed') }],
    ]) as [string, NodeJS.ProcessEnv][];

  it.each(oneBad(LARGE_URLS))('seed:large refuses %s without creating the app', async (_label, env) => {
    const deps: SeedLargeDeps = { createApp: jest.fn(), build: jest.fn() };
    await expect(seedLarge(env, deps)).rejects.toThrow(/refusing to seed/);
    expect(deps.createApp).not.toHaveBeenCalled();
    expect(deps.build).not.toHaveBeenCalled();
  });

  it('seed:large creates the app and builds once the guard passes, and closes the app', async () => {
    const close = jest.fn();
    const built = { tenant: {}, projectIds: [], itemIds: [], hotItemId: '', movements: 0, hotMovements: 0 };
    const deps = { createApp: jest.fn().mockResolvedValue({ close }), build: jest.fn().mockResolvedValue(built) };
    const env = { ...local('raseed_test'), SEED_LARGE_ITEMS: '30', SEED_LARGE_MOVEMENTS: '300' };
    await expect(seedLarge(env, deps as unknown as SeedLargeDeps)).resolves.toEqual({ database: 'raseed_test', built });
    expect(deps.build).toHaveBeenCalledWith(expect.anything(), { items: 30, projects: undefined, movements: 300 });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each(oneBad(DEMO_URLS))('seed:demo refuses %s without asking the API or seeding', async (_label, env) => {
    const deps: SeedDemoDeps = { assertApiDatabase: jest.fn(), seed: jest.fn() };
    await expect(seedDemo({ ...env }, deps)).rejects.toThrow(/refusing to seed/);
    expect(deps.assertApiDatabase).not.toHaveBeenCalled();
    expect(deps.seed).not.toHaveBeenCalled();
  });

  it.each(oneBad(DEMO_URLS))('M18 (carry T-seed): seed:demo\'s entry point refuses %s before it loads the e2e helpers', async (_label, env) => {
    const load = jest.fn();
    await expect(runSeedDemo({ ...env }, load)).rejects.toThrow(/refusing to seed/);
    expect(load).not.toHaveBeenCalled();
  });

  it('control: on a local database the entry point loads the helpers once and seeds', async () => {
    const env: NodeJS.ProcessEnv = { DATABASE_URL: url('localhost:5433', 'raseed_dev'), ADMIN_DATABASE_URL: url('127.0.0.1:5433', 'raseed_dev') };
    const company = { companyName: 'c', founder: { email: 'e', password: 'p' } };
    const deps = { assertApiDatabase: jest.fn().mockResolvedValue(undefined), seed: jest.fn().mockResolvedValue(company) };
    const load = jest.fn().mockResolvedValue(deps);
    await expect(runSeedDemo(env, load)).resolves.toMatchObject({ database: 'raseed_dev' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(deps.seed).toHaveBeenCalledTimes(2);
  });

  it('seed:demo checks the API is on the same database, then seeds both languages', async () => {
    const env: NodeJS.ProcessEnv = { DATABASE_URL: url('localhost:5433', 'raseed_dev'), ADMIN_DATABASE_URL: url('127.0.0.1:5433', 'raseed_dev') };
    const company = { companyName: 'c', founder: { email: 'e', password: 'p' } };
    const deps = { assertApiDatabase: jest.fn().mockResolvedValue(undefined), seed: jest.fn().mockResolvedValue(company) };
    const result = await seedDemo(env, deps as unknown as SeedDemoDeps);
    expect(result.database).toBe('raseed_dev');
    expect(deps.assertApiDatabase).toHaveBeenCalledWith('http://localhost:3000', env['DATABASE_URL']);
    expect(deps.seed.mock.calls).toEqual([['en', 'demo'], ['ar', 'demo']]);
    expect(env['TEST_ADMIN_DATABASE_URL']).toBe(env['ADMIN_DATABASE_URL']);
  });

  it('seed:demo stops before seeding when the API is on another database', async () => {
    const env = { DATABASE_URL: url('localhost', 'raseed_dev'), ADMIN_DATABASE_URL: url('localhost', 'raseed_dev') };
    const deps: SeedDemoDeps = { assertApiDatabase: jest.fn().mockRejectedValue(new Error('connected to "raseed_test"')), seed: jest.fn() };
    await expect(seedDemo(env, deps)).rejects.toThrow(/raseed_test/);
    expect(deps.seed).not.toHaveBeenCalled();
  });

  it.each(oneBad(LARGE_SETUP_URLS))("seed:large's global setup refuses %s before the e2e global setup connects", async (_label, env) => {
    const base = jest.fn();
    await expect(guardedSeedSetup(env, base)).rejects.toThrow(/refusing to seed/);
    expect(base).not.toHaveBeenCalled();
  });

  it("seed:large's global setup runs the e2e global setup once the guard passes", async () => {
    const base = jest.fn().mockResolvedValue(undefined);
    await guardedSeedSetup(keys(LARGE_SETUP_URLS, 'raseed_test'), base);
    expect(base).toHaveBeenCalledTimes(1);
  });
});
