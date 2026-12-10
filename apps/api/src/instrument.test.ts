import * as Sentry from '@sentry/node';

jest.mock('@sentry/node', () => {
  const actual = jest.requireActual('@sentry/node');
  return { ...actual, onUnhandledRejectionIntegration: jest.fn(actual.onUnhandledRejectionIntegration) };
});

jest.mock('./config/env', () => ({ getEnv: () => ({}) }));

import { buildSentryOptions } from './instrument';

describe('buildSentryOptions integrations', () => {
  it('replaces the default unhandled-rejection integration with one in strict mode, so the process still exits', () => {
    const options = buildSentryOptions({ SENTRY_DSN: undefined, SENTRY_ENVIRONMENT: undefined, RAILWAY_GIT_COMMIT_SHA: undefined, NODE_ENV: 'test' });
    const defaults = Sentry.getDefaultIntegrations({});
    expect(defaults.some((i) => i.name === 'OnUnhandledRejection')).toBe(true);

    const build = options.integrations as (d: typeof defaults) => typeof defaults;
    const list = build(defaults);

    expect(Sentry.onUnhandledRejectionIntegration).toHaveBeenCalledWith({ mode: 'strict' });
    expect(list.filter((i) => i.name === 'OnUnhandledRejection')).toHaveLength(1);
    expect(list.find((i) => i.name === 'OnUnhandledRejection')).not.toBe(defaults.find((i) => i.name === 'OnUnhandledRejection'));
  });
});
