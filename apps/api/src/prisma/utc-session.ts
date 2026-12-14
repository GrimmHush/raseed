// Pure, with no Nest or Prisma import, so the release command (scripts/migrate-release.ts) can use it too.

/** The startup option that makes a connection's session zone UTC, as it appears in a connection URL's query. */
const UTC_SESSION_OPTION = '-c TimeZone=UTC';

/**
 * C2 (D-119): `url` with the Postgres startup option `-c TimeZone=UTC`, so every connection the client opens starts
 * its session in UTC whatever the server, database or role default is. The ledger's timestamps are `TIMESTAMP(3)`
 * without time zone: `DEFAULT CURRENT_TIMESTAMP` and `now()` write the session's wall clock and Prisma reads it back
 * as UTC, so a non-UTC session would shift them by hours. Prisma 6.1's postgres connector passes the URL's `options`
 * parameter to the server at connection start (test/db-timezone.e2e-spec.ts proves it over a role default of UTC+14),
 * and so does its schema engine for `prisma migrate deploy` (the FR-I3 probe; scripts/migrate-release.ts); a
 * client-sent option outranks the role and database settings.
 *
 * An `options` parameter already in the URL is kept and the zone appended to it. The value is percent-encoded with
 * `%20`, not `+`: that is the form the test proves.
 */
export function withUtcSession(url: string): string {
  const q = url.indexOf('?');
  const base = q === -1 ? url : url.slice(0, q);
  const params = q === -1 || q === url.length - 1 ? [] : url.slice(q + 1).split('&');
  const at = params.findIndex((p) => p.startsWith('options='));
  if (at === -1) {
    params.push(`options=${encodeURIComponent(UTC_SESSION_OPTION)}`);
  } else {
    // A '+' in a query value is a space (Prisma's connector reads it so); decoded as one before re-encoding as %20.
    const existing = decodeURIComponent(params[at]!.slice('options='.length).replace(/\+/g, '%20'));
    params[at] = `options=${encodeURIComponent(`${existing} ${UTC_SESSION_OPTION}`)}`;
  }
  return `${base}?${params.join('&')}`;
}
