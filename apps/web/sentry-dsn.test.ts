import { describe, expect, it } from 'vitest';
import { assertEuSentryDsn } from './sentry-dsn';
import { CONTENT_SECURITY_POLICY } from './security-headers';

describe('assertEuSentryDsn (vite.config.ts, D-079)', () => {
  it('accepts no DSN (error tracking off) and an EU ingest DSN', () => {
    expect(() => assertEuSentryDsn(undefined)).not.toThrow();
    expect(() => assertEuSentryDsn('')).not.toThrow();
    expect(() => assertEuSentryDsn('https://k@o1.ingest.de.sentry.io/1')).not.toThrow();
  });

  it.each(['https://k@o1.ingest.sentry.io/1', 'https://k@o1.ingest.us.sentry.io/1', 'https://k@ingest.de.sentry.io.evil.test/1', 'not a url'])(
    'refuses %s, naming the EU requirement and never echoing the DSN',
    (dsn) => {
      let message = '';
      try {
        assertEuSentryDsn(dsn);
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/VITE_SENTRY_DSN must be an EU-region DSN \(host \*\.ingest\.de\.sentry\.io/);
      expect(message).not.toContain('k@');
    },
  );

  it('matches the only Sentry host the CSP allows', () => {
    expect(CONTENT_SECURITY_POLICY).toContain('https://*.ingest.de.sentry.io');
  });
});
