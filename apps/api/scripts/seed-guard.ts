/**
 * The guard `seed:demo` and `seed:large` run first (M16 Task 18, audit-18 B8): a seed writes companies, users and
 * thousands of movements, so it refuses every database that is not a local development or test one. Pure: no
 * import here connects to anything, so a refusal happens before any connection is opened.
 *
 * A URL passes only if BOTH hold: its host is this machine (`localhost`, `127.0.0.1` or `[::1]`, with no `host`
 * or `hostaddr` query parameter pointing elsewhere), AND it names `raseed_test` or `raseed_dev`. Every URL the
 * run opens is checked, and they must all name the same database. Errors name the variable, never the URL, so no
 * password is printed.
 */

export const SEED_DATABASES: readonly string[] = ['raseed_test', 'raseed_dev'];
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The database `url` names, or an Error saying why a seed must not write to it. */
export function seedDatabaseName(key: string, url: string | undefined): string {
  if (!url) throw new Error(`${key} must be set to seed`);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${key} is not a database URL; refusing to seed`);
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(`${key} is not a PostgreSQL URL; refusing to seed`);
  }
  if (!LOCAL_HOSTS.has(parsed.hostname.toLowerCase()) || parsed.searchParams.has('host') || parsed.searchParams.has('hostaddr')) {
    throw new Error(`${key} is not a localhost database; seeds run against a local database only, refusing to seed`);
  }
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!SEED_DATABASES.includes(name)) {
    throw new Error(`${key} names "${name}", not ${SEED_DATABASES.join(' or ')}; refusing to seed`);
  }
  return name;
}

/**
 * Checks every variable in `keys` (each required) and returns the one database they all name. `optional` keys are
 * checked when set.
 */
export function assertLocalSeedDatabase(env: NodeJS.ProcessEnv, keys: readonly string[], optional: readonly string[] = []): string {
  const names = new Map<string, string>();
  for (const key of keys) names.set(key, seedDatabaseName(key, env[key]));
  for (const key of optional) if (env[key]) names.set(key, seedDatabaseName(key, env[key]));
  const distinct = new Set(names.values());
  if (distinct.size !== 1) {
    throw new Error(`${[...names.keys()].join(', ')} do not all name the same database; refusing to seed`);
  }
  return [...distinct][0]!;
}
