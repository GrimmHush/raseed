import { withUtcSession } from './utc-session';

/** The URL forms test/db-timezone.e2e-spec.ts (the client) and the FR-I3 probe (prisma migrate deploy) prove. */
describe('withUtcSession (C2, D-119)', () => {
  it('adds the startup option, percent-encoded, after any existing query', () => {
    expect(withUtcSession('postgresql://u:p@h:5432/db')).toBe('postgresql://u:p@h:5432/db?options=-c%20TimeZone%3DUTC');
    expect(withUtcSession('postgresql://u:p@h:5432/db?schema=public')).toBe('postgresql://u:p@h:5432/db?schema=public&options=-c%20TimeZone%3DUTC');
  });

  it('a "+" in an existing options value is a space, as in any query string, and is re-encoded as %20', () => {
    expect(withUtcSession('postgresql://h/db?options=-c+statement_timeout%3D5000')).toBe(
      'postgresql://h/db?options=-c%20statement_timeout%3D5000%20-c%20TimeZone%3DUTC',
    );
  });
});
