import { resetEnvCache } from '../../config/env';
import { getErrorReporter, noopReporter, sentryReporter } from './error-reporter';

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
