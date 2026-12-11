/**
 * Sentry's EU ingest host (Global Constraints, D-079). The web CSP's connect-src allows only
 * `https://*.ingest.de.sentry.io` (security-headers.ts), and the pilot's data stays in the EU region.
 */
export const SENTRY_EU_HOST_SUFFIX = '.ingest.de.sentry.io';

/**
 * Run by vite.config.ts on every build: a VITE_SENTRY_DSN on any other host fails the build, instead of
 * shipping a bundle whose events the CSP blocks or that sends them outside the EU. Empty means off. The
 * DSN is never echoed in the error.
 */
export function assertEuSentryDsn(dsn: string | undefined): void {
  if (!dsn) return;
  let host = '';
  try {
    host = new URL(dsn).hostname;
  } catch {
    host = '';
  }
  if (!host.endsWith(SENTRY_EU_HOST_SUFFIX)) {
    throw new Error(
      `VITE_SENTRY_DSN must be an EU-region DSN (host *${SENTRY_EU_HOST_SUFFIX}; D-079): the CSP allows only that host, and events may only go to Sentry's EU region`,
    );
  }
}
