import type { Browser } from 'playwright-core';
import { BrowserLauncher, BrowserPool, PdfLimits } from './browser-pool';

/** A stand-in Chromium: each page's setContent runs `behave`, so a test makes a render pass, throw or hang. */
function fakeBrowser(behave: () => Promise<void>) {
  const contexts: { closed: boolean }[] = [];
  const routes: ((route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => unknown)[] = [];
  const browser = {
    on: jest.fn(),
    close: jest.fn(async () => {}),
    newContext: jest.fn(async () => {
      const ctx = { closed: false };
      contexts.push(ctx);
      return {
        close: async () => {
          ctx.closed = true;
        },
        newPage: async () => ({
          route: async (_: string, handler: (typeof routes)[number]) => {
            routes.push(handler);
          },
          setContent: behave,
          evaluate: async () => true,
          pdf: async () => Buffer.from('%PDF-fake'),
        }),
      };
    }),
  };
  return { browser: browser as unknown as Browser, contexts, routes, raw: browser };
}

function poolWith(browser: Browser, timeoutMs = 200) {
  const launcher = new BrowserLauncher();
  const launch = jest.spyOn(launcher, 'launch').mockResolvedValue(browser);
  const limits = new PdfLimits();
  jest.spyOn(limits, 'timeoutMs').mockReturnValue(timeoutMs);
  return { pool: new BrowserPool(launcher, limits), launch };
}

const html = '<!doctype html><p>x</p>';

describe('BrowserPool (D-033)', () => {
  it('launches one browser lazily and reuses it; closes it on module destroy', async () => {
    const fake = fakeBrowser(async () => {});
    const { pool, launch } = poolWith(fake.browser);
    expect(launch).not.toHaveBeenCalled();
    await pool.render(html, { landscape: false });
    await pool.render(html, { landscape: true });
    expect(launch).toHaveBeenCalledTimes(1);
    expect(fake.raw.newContext).toHaveBeenCalledTimes(2);
    expect(fake.contexts.every((c) => c.closed)).toBe(true);
    await pool.onModuleDestroy();
    expect(fake.raw.close).toHaveBeenCalledTimes(1);
  });

  it('aborts every request that is not a data: URL', async () => {
    const fake = fakeBrowser(async () => {});
    const { pool } = poolWith(fake.browser);
    await pool.render(html, { landscape: false });
    const handler = fake.routes[0]!;
    const route = (url: string) => {
      const r = { request: () => ({ url: () => url }), abort: jest.fn(async () => {}), continue: jest.fn(async () => {}) };
      return r;
    };
    const remote = route('https://example.com/font.woff2');
    await handler(remote);
    expect(remote.abort).toHaveBeenCalled();
    expect(remote.continue).not.toHaveBeenCalled();
    const file = route('file:///etc/passwd');
    await handler(file);
    expect(file.abort).toHaveBeenCalled();
    const data = route('data:font/woff2;base64,AAAA');
    await handler(data);
    expect(data.continue).toHaveBeenCalled();
  });

  it('a render that throws is EXPORT_FAILED and its context is closed', async () => {
    const fake = fakeBrowser(async () => {
      throw new Error('renderer crashed');
    });
    const { pool } = poolWith(fake.browser);
    await expect(pool.render(html, { landscape: false })).rejects.toMatchObject({ code: 'EXPORT_FAILED' });
    expect(fake.contexts).toHaveLength(1);
    expect(fake.contexts[0]!.closed).toBe(true);
    expect(pool.inFlight).toBe(0);
  });

  it('a render that hangs is EXPORT_FAILED within the timeout and leaks no context', async () => {
    const fake = fakeBrowser(() => new Promise<void>(() => {}));
    const { pool } = poolWith(fake.browser, 150);
    const started = Date.now();
    await expect(pool.render(html, { landscape: false })).rejects.toMatchObject({ code: 'EXPORT_FAILED' });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(fake.contexts[0]!.closed).toBe(true);
    expect(pool.inFlight).toBe(0);
  });

  it('a launch failure is EXPORT_FAILED and the next render launches again', async () => {
    const fake = fakeBrowser(async () => {});
    const { pool, launch } = poolWith(fake.browser);
    launch.mockRejectedValueOnce(new Error('no chromium'));
    await expect(pool.render(html, { landscape: false })).rejects.toMatchObject({ code: 'EXPORT_FAILED' });
    await expect(pool.render(html, { landscape: false })).resolves.toBeInstanceOf(Buffer);
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('renders at most 2 at once; the rest queue and all complete', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fake = fakeBrowser(() => gate);
    const { pool } = poolWith(fake.browser, 5_000);
    const all = Promise.all(Array.from({ length: 5 }, () => pool.render(html, { landscape: false })));
    await new Promise((r) => setTimeout(r, 50));
    expect(pool.inFlight).toBe(2);
    expect(fake.raw.newContext).toHaveBeenCalledTimes(2);
    release();
    const out = await all;
    expect(out).toHaveLength(5);
    expect(pool.peakInFlight).toBe(2);
    expect(pool.inFlight).toBe(0);
  });
});
