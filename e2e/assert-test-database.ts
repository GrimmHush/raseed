/**
 * Refuses to run the browser suite against anything but the test database.
 *
 * The suite creates companies and users, so a reused API (reuseExistingServer)
 * that was started by someone else on the dev database would silently fill it
 * with test tenants. The config cannot see that process's environment, so ask
 * it: /health reports the database NAME (non-production only). A server that
 * does not answer, or does not say, is refused too: unknown is not safe.
 * Same precedent as apps/api/test/setup-env.ts.
 */
export function databaseNameFromUrl(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

export async function assertTestDatabase(
  apiBase: string,
  testDatabaseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const expected = databaseNameFromUrl(testDatabaseUrl);
  let body: { database?: unknown };
  try {
    const res = await fetchImpl(`${apiBase}/health`);
    body = (await res.json()) as { database?: unknown };
  } catch (cause) {
    throw new Error(`Cannot ask the API at ${apiBase} which database it uses; refusing to run`, { cause });
  }
  if (typeof body.database !== 'string') {
    throw new Error(`The API at ${apiBase} did not report its database (production mode or an old build); refusing to run`);
  }
  if (body.database !== expected) {
    throw new Error(
      `The API at ${apiBase} is connected to "${body.database}", not the test database "${expected}". ` +
        'Stop that server (a running `pnpm dev` is the usual cause) and re-run; refusing to create test tenants there.',
    );
  }
}
