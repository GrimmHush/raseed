import * as Sentry from '@sentry/node';

jest.mock('@sentry/node', () => {
  const actual = jest.requireActual('@sentry/node');
  return {
    ...actual,
    onUnhandledRejectionIntegration: jest.fn(actual.onUnhandledRejectionIntegration),
    nativeNodeFetchIntegration: jest.fn(actual.nativeNodeFetchIntegration),
  };
});

jest.mock('./config/env', () => ({ getEnv: () => ({}) }));

import { buildSentryOptions, isLogShippingRequest } from './instrument';

describe('buildSentryOptions integrations', () => {
  it('replaces the default unhandled-rejection integration with one in strict mode, so the process still exits', () => {
    const options = buildSentryOptions({ SENTRY_DSN: undefined, SENTRY_ENVIRONMENT: undefined, RAILWAY_GIT_COMMIT_SHA: undefined, NODE_ENV: 'test', BETTERSTACK_LOGS_URL: undefined });
    const defaults = Sentry.getDefaultIntegrations({});
    expect(defaults.some((i) => i.name === 'OnUnhandledRejection')).toBe(true);

    const build = options.integrations as (d: typeof defaults) => typeof defaults;
    const list = build(defaults);

    expect(Sentry.onUnhandledRejectionIntegration).toHaveBeenCalledWith({ mode: 'strict' });
    expect(list.filter((i) => i.name === 'OnUnhandledRejection')).toHaveLength(1);
    expect(list.find((i) => i.name === 'OnUnhandledRejection')).not.toBe(defaults.find((i) => i.name === 'OnUnhandledRejection'));
  });
});

describe('buildSentryOptions: the log shipper stays out of Sentry (M20, D-188)', () => {
  const SHIPPER = 'https://in.logs.example.test';
  const env = { SENTRY_DSN: undefined, SENTRY_ENVIRONMENT: undefined, RAILWAY_GIT_COMMIT_SHA: undefined, NODE_ENV: 'test' as const };

  it('replaces the default fetch integration with one that ignores the Better Stack URL, and only it', () => {
    const defaults = Sentry.getDefaultIntegrations({});
    expect(defaults.some((i) => i.name === 'NodeFetch')).toBe(true);
    const build = buildSentryOptions({ ...env, BETTERSTACK_LOGS_URL: SHIPPER }).integrations as (d: typeof defaults) => typeof defaults;
    const list = build(defaults);

    expect(list.filter((i) => i.name === 'NodeFetch')).toHaveLength(1);
    expect(list.find((i) => i.name === 'NodeFetch')).not.toBe(defaults.find((i) => i.name === 'NodeFetch'));
    const options = (Sentry.nativeNodeFetchIntegration as jest.Mock).mock.calls.at(-1)![0] as { ignoreOutgoingRequests: (url: string) => boolean };
    expect(options.ignoreOutgoingRequests(SHIPPER)).toBe(true);
    expect(options.ignoreOutgoingRequests(`${SHIPPER}/`)).toBe(true);
    expect(options.ignoreOutgoingRequests('https://api.paystack.co/transaction/verify/x')).toBe(false);
    expect(options.ignoreOutgoingRequests('https://api.resend.com/emails')).toBe(false);
    expect(options.ignoreOutgoingRequests('https://in.logs.example.test.evil.test/')).toBe(false);
  });

  it('ignores nothing when log shipping is off', () => {
    expect(isLogShippingRequest(undefined)('https://in.logs.example.test/')).toBe(false);
    expect(isLogShippingRequest(`${SHIPPER}/ingest`)(`${SHIPPER}/other`)).toBe(false);
    expect(isLogShippingRequest(`${SHIPPER}/ingest`)(`${SHIPPER}/ingest`)).toBe(true);
    expect(isLogShippingRequest(SHIPPER)('not a url')).toBe(false);
  });
});
