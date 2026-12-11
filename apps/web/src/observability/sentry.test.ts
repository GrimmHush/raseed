import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ErrorEvent } from '@sentry/react';
import { scrubWebEvent } from './sentry';

const ev = (e: Record<string, unknown>) => e as unknown as ErrorEvent;

describe('scrubWebEvent', () => {
  it('strips the request query string and headers', () => {
    const out = scrubWebEvent(
      ev({ request: { url: 'https://raseedstock.com/items?email=a@b.co#x', headers: { Cookie: 'a=b', 'User-Agent': 'UA' } } }),
    )!;
    expect(out.request?.url).toBe('https://raseedstock.com/items');
    expect(out.request?.headers).toBeUndefined();
  });

  it('reduces user to its id', () => {
    const out = scrubWebEvent(ev({ user: { id: 'u1', email: 'a@b.co', username: 'x', ip_address: '1.2.3.4' } }))!;
    expect(out.user).toEqual({ id: 'u1' });
    expect(scrubWebEvent(ev({ user: { email: 'a@b.co' } }))!.user).toBeUndefined();
  });

  it('removes ui.input breadcrumbs and strips query strings from fetch and xhr breadcrumb urls', () => {
    const out = scrubWebEvent(
      ev({
        breadcrumbs: [
          { category: 'ui.input', message: 'input#email' },
          { category: 'fetch', data: { url: '/api/items?q=secret', method: 'GET' } },
          { category: 'xhr', data: { url: '/api/x?token=abc' } },
          { category: 'navigation', data: { from: '/a?x=1', to: '/b?y=2' } },
        ],
      }),
    )!;
    expect(out.breadcrumbs).toHaveLength(3);
    expect(out.breadcrumbs![0]!.data!.url).toBe('/api/items');
    expect(out.breadcrumbs![1]!.data!.url).toBe('/api/x');
    expect(out.breadcrumbs![2]!.data).toEqual({ from: '/a', to: '/b' });
  });

  it('removes source context lines and vars from stack frames, and emails from messages', () => {
    const out = scrubWebEvent(
      ev({
        message: 'failed for a@b.co',
        extra: { a: 1 },
        exception: { values: [{ value: 'bad Bearer abc.def', stacktrace: { frames: [{ filename: 'a.js', lineno: 1, context_line: 'const t = "secret"', pre_context: ['x'], post_context: ['y'], vars: { t: 's' } }] } }] },
      }),
    )!;
    expect(out.message).toBe('failed for [email]');
    expect(out.extra).toBeUndefined();
    expect(out.exception!.values![0]!.value).toBe('bad Bearer [redacted]');
    expect(out.exception!.values![0]!.stacktrace!.frames![0]).toEqual({ filename: 'a.js', lineno: 1 });
  });
});

describe('error tracking lifecycle', () => {
  const sdk = vi.fn();
  const init = vi.fn();
  const captureException = vi.fn();
  const breadcrumbsIntegration = vi.fn(() => ({ name: 'Breadcrumbs' }));

  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    sdk.mockReset();
    init.mockReset();
    captureException.mockReset();
    breadcrumbsIntegration.mockClear();
    vi.doMock('@sentry/react', () => {
      sdk();
      return {
        init,
        captureException,
        breadcrumbsIntegration,
      };
    });
  });
  afterEach(() => {
    vi.doUnmock('@sentry/react');
    vi.unstubAllEnvs();
  });

  it('with no DSN never imports the SDK, and reportError is a no-op', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', '');
    const m = await import('./sentry');
    await m.initErrorTracking();
    m.reportError(new Error('x'));
    expect(sdk).not.toHaveBeenCalled();
    expect(init).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
  });

  it('with a DSN inits with PII off, no tracing, no replay, and keeps the global handlers', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://k@o1.ingest.de.sentry.io/1');
    vi.stubEnv('VITE_SENTRY_ENVIRONMENT', 'staging');
    vi.stubEnv('VITE_RELEASE', 'abc123');
    const m = await import('./sentry');
    await m.initErrorTracking();
    expect(init).toHaveBeenCalledTimes(1);
    const opts = init.mock.calls[0]![0];
    expect(opts).toMatchObject({
      dsn: 'https://k@o1.ingest.de.sentry.io/1',
      environment: 'staging',
      release: 'abc123',
      tracesSampleRate: 0,
      beforeSend: m.scrubWebEvent,
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, stackFrameVariables: false, frameContextLines: 0 },
    });
    const names = (opts.integrations([{ name: 'GlobalHandlers' }, { name: 'Breadcrumbs' }, { name: 'Console' }, { name: 'Dedupe' }]) as { name: string }[]).map((i) => i.name);
    expect(names).toContain('GlobalHandlers');
    // Console breadcrumbs carry `arguments` the scrub does not touch (in v11 the separate `Console`
    // integration makes them); DOM breadcrumbs carry element text.
    expect(names).not.toContain('Console');
    expect(breadcrumbsIntegration).toHaveBeenCalledWith({ dom: false });
    expect(names.some((n) => /replay/i.test(n))).toBe(false);
    expect(opts.replaysSessionSampleRate ?? 0).toBe(0);
  });

  it('queues reportError until init finishes, then flushes with the request id', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://k@o1.ingest.de.sentry.io/1');
    const m = await import('./sentry');
    const err = new Error('boom');
    const pending = m.initErrorTracking();
    m.reportError(err, { requestId: 'req-1' });
    expect(captureException).not.toHaveBeenCalled();
    await pending;
    expect(captureException).toHaveBeenCalledWith(err, { tags: { requestId: 'req-1' } });
    m.reportError(err);
    expect(captureException).toHaveBeenLastCalledWith(err, undefined);
  });

  it('swallows a rejected SDK import (offline, chunk not cached) and reportError stays a no-op', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://k@o1.ingest.de.sentry.io/1');
    vi.doMock('@sentry/react', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const m = await import('./sentry');
    await expect(m.initErrorTracking()).resolves.toBeUndefined();
    expect(() => m.reportError(new Error('x'))).not.toThrow();
    expect(captureException).not.toHaveBeenCalled();
  });
});

describe('main.tsx', () => {
  it('mounts without awaiting initErrorTracking', async () => {
    vi.resetModules();
    document.body.innerHTML = '<div id="root"></div>';
    const initErrorTracking = vi.fn(() => new Promise<void>(() => {}));
    vi.doMock('../observability/sentry', () => ({ initErrorTracking }));
    vi.doMock('../i18n', () => ({ initI18n: () => Promise.resolve() }));
    vi.doMock('../pwa/updateStore', () => ({ registerUpdates: () => {} }));
    vi.doMock('../App', () => ({ App: () => 'app-mounted' }));
    await import('../main');
    await vi.waitFor(() => expect(document.getElementById('root')!.textContent).toBe('app-mounted'));
    expect(initErrorTracking).toHaveBeenCalledTimes(1);
  });
});
