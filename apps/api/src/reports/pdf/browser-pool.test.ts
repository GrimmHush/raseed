import type { Browser } from 'playwright-core';
import { BrowserLauncher, BrowserPool, PdfLimits } from './browser-pool';

/**
 * A stand-in Chromium: each page's setContent runs `behave`, so a test makes a render pass, throw or
 * hang; `closeContext` does the same for a context's close. `emit` fires a browser event.
 */
function fakeBrowser(behave: () => Promise<void>, closeContext: () => Promise<void> = async () => {}) {
  const contexts: { closed: boolean }[] = [];
  const handlers: Record<string, (() => void)[]> = {};
  const kill = jest.fn();
  const routes: ((route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => unknown)[] = [];
  const browser = {
    on: jest.fn((event: string, fn: () => void) => {
      (handlers[event] ??= []).push(fn);
    }),
    close: jest.fn(async () => {}),
    process: jest.fn(() => ({ kill })),
    newContext: jest.fn(async () => {
      const ctx = { closed: false };
      contexts.push(ctx);
      return {
        close: async () => {
          await closeContext();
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
  const emit = (event: string) => (handlers[event] ?? []).forEach((fn) => fn());
  return { browser: browser as unknown as Browser, contexts, routes, raw: browser, kill, emit };
}

function poolWith(browser: Browser, timeoutMs = 200, more: { closeMs?: number; queueMs?: number } = {}) {
  const launcher = new BrowserLauncher();
  const launch = jest.spyOn(launcher, 'launch').mockResolvedValue(browser);
  const limits = new PdfLimits();
  jest.spyOn(limits, 'timeoutMs').mockReturnValue(timeoutMs);
  jest.spyOn(limits, 'closeTimeoutMs').mockReturnValue(more.closeMs ?? 100);
  jest.spyOn(limits, 'queueTimeoutMs').mockReturnValue(more.queueMs ?? timeoutMs);
  return { pool: new BrowserPool(launcher, limits), launch };
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

const html = '<!doctype html><p>x</p>';

describe('BrowserPool (D-033)', () => {
  it('launches one browser lazily and reuses it; closes it on module destroy', async () => {
    const fake = fakeBrowser(async () => {});
    const { pool, launch } = poolWith(fake.browser);
    expect(launch).not.toHaveBeenCalled();
    await pool.render(html, { landscape: false, companyId: 'co-a' });
    await pool.render(html, { landscape: true, companyId: 'co-a' });
    expect(launch).toHaveBeenCalledTimes(1);
    expect(fake.raw.newContext).toHaveBeenCalledTimes(2);
    expect(fake.contexts.every((c) => c.closed)).toBe(true);
    await pool.onModuleDestroy();
    expect(fake.raw.close).toHaveBeenCalledTimes(1);
  });

  it('aborts every request that is not a data: URL', async () => {
    const fake = fakeBrowser(async () => {});
    const { pool } = poolWith(fake.browser);
    await pool.render(html, { landscape: false, companyId: 'co-a' });
    // The route is one of two network guards; the offline context is the other (test/pdf-ssrf.e2e-spec.ts).
    expect(fake.raw.newContext).toHaveBeenCalledWith({ javaScriptEnabled: false, offline: true });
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
    await expect(pool.render(html, { landscape: false, companyId: 'co-a' })).rejects.toMatchObject({ code: 'EXPORT_FAILED' });
    expect(fake.contexts).toHaveLength(1);
    expect(fake.contexts[0]!.closed).toBe(true);
    expect(pool.inFlight).toBe(0);
  });

  it('a render that hangs is EXPORT_FAILED within the timeout and leaks no context', async () => {
    const fake = fakeBrowser(() => new Promise<void>(() => {}));
    const { pool } = poolWith(fake.browser, 150);
    const started = Date.now();
    await expect(pool.render(html, { landscape: false, companyId: 'co-a' })).rejects.toMatchObject({ code: 'EXPORT_FAILED' });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(fake.contexts[0]!.closed).toBe(true);
    expect(pool.inFlight).toBe(0);
  });

  it('a launch failure is EXPORT_FAILED and the next render launches again', async () => {
    const fake = fakeBrowser(async () => {});
    const { pool, launch } = poolWith(fake.browser);
    launch.mockRejectedValueOnce(new Error('no chromium'));
    await expect(pool.render(html, { landscape: false, companyId: 'co-a' })).rejects.toMatchObject({ code: 'EXPORT_FAILED' });
    await expect(pool.render(html, { landscape: false, companyId: 'co-a' })).resolves.toBeInstanceOf(Buffer);
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('renders at most 2 at once; the rest queue and all complete', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fake = fakeBrowser(() => gate);
    const { pool } = poolWith(fake.browser, 5_000);
    const all = Promise.all(Array.from({ length: 5 }, (_, i) => pool.render(html, { landscape: false, companyId: `co-${i}` })));
    await new Promise((r) => setTimeout(r, 50));
    expect(pool.inFlight).toBe(2);
    expect(fake.raw.newContext).toHaveBeenCalledTimes(2);
    release();
    const out = await all;
    expect(out).toHaveLength(5);
    expect(pool.peakInFlight).toBe(2);
    expect(pool.inFlight).toBe(0);
  });

  // A hung Chromium must not stall exports: a close that never returns is cut off and the browser discarded.
  it('a context close that hangs releases the slot and the next render relaunches the browser', async () => {
    const hung = fakeBrowser(async () => {}, () => new Promise<void>(() => {}));
    const fresh = fakeBrowser(async () => {});
    const { pool, launch } = poolWith(hung.browser, 5_000, { closeMs: 100 });
    launch.mockResolvedValueOnce(hung.browser).mockResolvedValueOnce(fresh.browser);
    const started = Date.now();
    await expect(pool.render(html, { landscape: false, companyId: 'co-a' })).resolves.toBeInstanceOf(Buffer);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(pool.inFlight).toBe(0);
    await pool.render(html, { landscape: false, companyId: 'co-a' });
    expect(launch).toHaveBeenCalledTimes(2);
    expect(fresh.raw.newContext).toHaveBeenCalledTimes(1);
    await tick(150);
    expect(hung.raw.close).toHaveBeenCalled();
    expect(hung.kill).toHaveBeenCalledWith('SIGKILL');
  });

  it('after a render timeout the wedged browser is discarded: the next render uses a new one', async () => {
    const wedged = fakeBrowser(() => new Promise<void>(() => {}));
    const fresh = fakeBrowser(async () => {});
    const { pool, launch } = poolWith(wedged.browser, 100);
    launch.mockResolvedValueOnce(wedged.browser).mockResolvedValueOnce(fresh.browser);
    await expect(pool.render(html, { landscape: false, companyId: 'co-a' })).rejects.toMatchObject({ code: 'EXPORT_FAILED' });
    await expect(pool.render(html, { landscape: false, companyId: 'co-a' })).resolves.toBeInstanceOf(Buffer);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(wedged.raw.newContext).toHaveBeenCalledTimes(1);
    expect(fresh.raw.newContext).toHaveBeenCalledTimes(1);
    expect(wedged.raw.close).toHaveBeenCalled();
    expect(wedged.kill).toHaveBeenCalledWith('SIGKILL');
  });

  it('a browser that disconnects is relaunched on the next render', async () => {
    const first = fakeBrowser(async () => {});
    const second = fakeBrowser(async () => {});
    const { pool, launch } = poolWith(first.browser);
    launch.mockResolvedValueOnce(first.browser).mockResolvedValueOnce(second.browser);
    await pool.render(html, { landscape: false, companyId: 'co-a' });
    first.emit('disconnected');
    await pool.render(html, { landscape: false, companyId: 'co-a' });
    expect(launch).toHaveBeenCalledTimes(2);
    expect(second.raw.newContext).toHaveBeenCalledTimes(1);
  });

  it('a request that waits past the queue limit is EXPORT_FAILED and leaves the queue', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fake = fakeBrowser(() => gate);
    const { pool } = poolWith(fake.browser, 5_000, { queueMs: 100 });
    const running = [pool.render(html, { landscape: false, companyId: 'co-a' }), pool.render(html, { landscape: false, companyId: 'co-b' })];
    const started = Date.now();
    await expect(pool.render(html, { landscape: false, companyId: 'co-c' })).rejects.toMatchObject({ code: 'EXPORT_FAILED' });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(pool.queued).toBe(0);
    expect(fake.raw.newContext).toHaveBeenCalledTimes(2);
    release();
    await Promise.all(running);
    expect(pool.inFlight).toBe(0);
    // The slots it never took are all free again.
    await expect(Promise.all([pool.render(html, { landscape: false, companyId: 'co-a' }), pool.render(html, { landscape: false, companyId: 'co-b' })])).resolves.toHaveLength(2);
  });

  describe('one company cannot hold every slot (M14-i, D-111)', () => {
    // Each render waits on its own gate, so a test decides which one finishes when.
    function gatedBrowser() {
      const gates: (() => void)[] = [];
      const fake = fakeBrowser(() => new Promise<void>((r) => gates.push(r)));
      return { ...fake, gates };
    }

    it('a company\'s second render waits for its own slot while another company renders at once', async () => {
      const fake = gatedBrowser();
      const { pool } = poolWith(fake.browser, 5_000, { queueMs: 5_000 });
      const a1 = pool.render(html, { landscape: false, companyId: 'co-a' });
      const a2 = pool.render(html, { landscape: false, companyId: 'co-a' });
      await tick(50);
      // A holds one slot; its second render waits although a slot is free.
      expect(pool.inFlight).toBe(1);
      expect(pool.queued).toBe(1);
      // Company B is not behind A's waiting render: it takes the free slot at once.
      const b1 = pool.render(html, { landscape: false, companyId: 'co-b' });
      await tick(50);
      expect(pool.inFlight).toBe(2);
      expect(fake.raw.newContext).toHaveBeenCalledTimes(2);
      expect(pool.queued).toBe(1);
      // A's first render ends: its second gets the slot, and every render completes.
      fake.gates[0]!();
      await tick(50);
      expect(pool.queued).toBe(0);
      expect(pool.inFlight).toBe(2);
      fake.gates.slice(1).forEach((open) => open());
      await expect(Promise.all([a1, a2, b1])).resolves.toHaveLength(3);
      expect(pool.peakInFlight).toBe(2);
      expect(pool.inFlight).toBe(0);
    });

    it('a freed slot skips a waiter whose company is still rendering and goes to the next company', async () => {
      const fake = gatedBrowser();
      const { pool } = poolWith(fake.browser, 5_000, { queueMs: 5_000 });
      const a1 = pool.render(html, { landscape: false, companyId: 'co-a' });
      const b1 = pool.render(html, { landscape: false, companyId: 'co-b' });
      await tick(50);
      // Both slots are held; A queues a second render, then C queues behind it.
      const a2 = pool.render(html, { landscape: false, companyId: 'co-a' });
      const c1 = pool.render(html, { landscape: false, companyId: 'co-c' });
      await tick(50);
      expect(pool.queued).toBe(2);
      // B finishes: A still renders, so the slot goes past A's waiter to C.
      fake.gates[1]!();
      await b1;
      await tick(50);
      expect(pool.queued).toBe(1);
      expect(fake.raw.newContext).toHaveBeenCalledTimes(3);
      fake.gates[0]!();
      await a1;
      await tick(50);
      expect(pool.queued).toBe(0);
      fake.gates.slice(2).forEach((open) => open());
      await expect(Promise.all([a2, c1])).resolves.toHaveLength(2);
      expect(pool.inFlight).toBe(0);
    });

    it('a company\'s waiting render that outlasts the queue limit is EXPORT_FAILED; the company\'s slot is not leaked', async () => {
      const fake = gatedBrowser();
      const { pool } = poolWith(fake.browser, 5_000, { queueMs: 100 });
      const a1 = pool.render(html, { landscape: false, companyId: 'co-a' });
      await tick(20);
      await expect(pool.render(html, { landscape: false, companyId: 'co-a' })).rejects.toMatchObject({ code: 'EXPORT_FAILED' });
      expect(pool.queued).toBe(0);
      fake.gates[0]!();
      await a1;
      // A renders again straight away: its count went back to zero.
      const again = pool.render(html, { landscape: false, companyId: 'co-a' });
      await tick(20);
      expect(pool.inFlight).toBe(1);
      fake.gates[1]!();
      await expect(again).resolves.toBeInstanceOf(Buffer);
    });
  });
});
