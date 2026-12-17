import { resetEnvCache } from '../../config/env';
import { getErrorReporter, noopReporter, sentryReporter } from './error-reporter';

/** A stub Sentry: one scope per report, recording its tags and what was captured. */
const scopes: { tags: Record<string, string>; user?: unknown }[] = [];
const captured: unknown[] = [];
jest.mock('@sentry/node', () => ({
  withScope: (fn: (scope: unknown) => void) => {
    const scope = { tags: {} as Record<string, string>, user: undefined as unknown };
    scopes.push(scope);
    fn({ setTag: (k: string, v: string) => (scope.tags[k] = v), setUser: (u: unknown) => (scope.user = u) });
  },
  captureException: (err: unknown) => captured.push(err),
}));

const required = {
  DATABASE_URL: 'postgresql://u:p@localhost/db',
  MIGRATION_DATABASE_URL: 'postgresql://u:p@localhost/db',
  AUTH_DATABASE_URL: 'postgresql://u:p@localhost/db',
  PLATFORM_DATABASE_URL: 'postgresql://u:p@localhost/db',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  PLATFORM_JWT_SECRET: 'p'.repeat(32),
  CORS_ORIGINS: 'http://localhost:5173',
  PUBLIC_WEB_URL: 'http://localhost:5173',
  MAIL_FROM: 'no-reply@raseed.local',
};

describe('getErrorReporter', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    Object.assign(process.env, required);
  });
  afterEach(() => {
    process.env = { ...saved };
    resetEnvCache();
  });

  it('is the noop reporter when SENTRY_DSN is unset', () => {
    delete process.env.SENTRY_DSN;
    resetEnvCache();
    expect(getErrorReporter()).toBe(noopReporter);
  });

  it('is the Sentry reporter when SENTRY_DSN is set', () => {
    process.env.SENTRY_DSN = 'https://abc@o0.ingest.de.sentry.io/1';
    resetEnvCache();
    expect(getErrorReporter()).toBe(sentryReporter);
  });
});

describe('sentryReporter', () => {
  beforeEach(() => {
    scopes.length = 0;
    captured.length = 0;
  });

  it('M18 (carry O3): a kind becomes the "kind" tag, beside the ids', () => {
    sentryReporter.report(new Error('billing notice not sent: Error'), { companyId: 'c-1', requestId: 'req-1', kind: 'PRICE_CHANGE' });
    expect(scopes).toEqual([{ tags: { requestId: 'req-1', companyId: 'c-1', kind: 'PRICE_CHANGE' }, user: undefined }]);
    expect(captured).toHaveLength(1);
  });

  it('without a kind, no kind tag', () => {
    sentryReporter.report(new Error('x'), { companyId: 'c-1' });
    expect(scopes).toEqual([{ tags: { companyId: 'c-1' }, user: undefined }]);
  });
});
