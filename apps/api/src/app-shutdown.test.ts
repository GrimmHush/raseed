import { AppShutdown, flushOnShutdown, gracefulShutdown, installShutdownHandlers, SHUTDOWN_TIMEOUT_MS } from './app-shutdown';
import type { AuthService } from './auth/auth.service';
import type { PrismaService } from './prisma/prisma.service';
import type { BrowserPool } from './reports/pdf/browser-pool';

/** A promise the test settles by hand. */
function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('AppShutdown (M16-j): the closes after the HTTP server has drained', () => {
  it('closes the pools only once the sign-in drain (D-109) has finished; closes Chromium meanwhile', async () => {
    const drain = deferred();
    const events: string[] = [];
    const auth = { drain: jest.fn(() => drain.promise.then(() => void events.push('drained'))) };
    const prisma = { close: jest.fn(async () => void events.push('pools closed')) };
    const pdf = { close: jest.fn(async () => void events.push('chromium closed')) };
    const shutdown = new AppShutdown(auth as unknown as AuthService, prisma as unknown as PrismaService, pdf as unknown as BrowserPool);

    const done = shutdown.onApplicationShutdown();
    await Promise.resolve();
    expect(prisma.close).not.toHaveBeenCalled();
    expect(pdf.close).toHaveBeenCalledTimes(1);

    drain.resolve();
    await done;
    expect(events).toEqual(['chromium closed', 'drained', 'pools closed']);
  });
});

describe('AppShutdown (M17 T9c): allSettled', () => {
  it('a rejecting PDF close does not return before the Prisma close finished, and is then rethrown', async () => {
    const drain = deferred();
    const events: string[] = [];
    const auth = { drain: jest.fn(() => drain.promise) };
    const prisma = { close: jest.fn(async () => void events.push('pools closed')) };
    const pdf = { close: jest.fn(async () => Promise.reject(new Error('chromium'))) };
    const shutdown = new AppShutdown(auth as unknown as AuthService, prisma as unknown as PrismaService, pdf as unknown as BrowserPool);

    let settled = false;
    const done = shutdown.onApplicationShutdown().then(
      () => 'resolved',
      (e: Error) => ((settled = true), e.message),
    );
    await new Promise((r) => setImmediate(r));
    expect(settled).toBe(false); // the pdf rejection alone does not end the hook
    drain.resolve();
    expect(await done).toBe('chromium');
    expect(prisma.close).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['pools closed']);
  });
});

describe('installShutdownHandlers (M17 T9b): the signal wiring main.ts uses', () => {
  it('registers SIGTERM and SIGINT with on (not once) and routes each to the handler', () => {
    const on = jest.fn();
    const once = jest.fn();
    const shutdown = jest.fn(async () => undefined);
    installShutdownHandlers({ on, once } as never, shutdown);
    expect(once).not.toHaveBeenCalled();
    expect(on.mock.calls.map((c) => c[0])).toEqual(['SIGTERM', 'SIGINT']);
    (on.mock.calls[1]![1] as () => void)();
    expect(shutdown).toHaveBeenCalledWith('SIGINT');
  });
});

describe('gracefulShutdown (M16-j): the signal handler main.ts installs', () => {
  afterEach(() => jest.useRealTimers());

  const harness = (close: () => Promise<void>) => {
    const events: string[] = [];
    const deps = {
      close: jest.fn(close),
      flushErrors: jest.fn(async () => void events.push('flushed')),
      exit: jest.fn((code: number) => void events.push(`exit ${code}`)),
      log: jest.fn((line: string) => void events.push(line)),
    };
    return { deps, events, handler: gracefulShutdown(deps) };
  };

  it('closes the app, then flushes Sentry, then exits 0, and the deadline never fires', async () => {
    jest.useFakeTimers();
    const { events, handler } = harness(async () => {});
    await handler('SIGTERM');
    expect(events).toEqual(['flushed', 'exit 0']);
    await jest.advanceTimersByTimeAsync(SHUTDOWN_TIMEOUT_MS * 2);
    expect(events).toEqual(['flushed', 'exit 0']);
  });

  it('exits 1 with a log line when the shutdown outlives SHUTDOWN_TIMEOUT_MS (25 s), not a moment before', async () => {
    jest.useFakeTimers();
    expect(SHUTDOWN_TIMEOUT_MS).toBe(25_000);
    const { events, handler } = harness(() => new Promise<void>(() => undefined));
    void handler('SIGTERM');
    await jest.advanceTimersByTimeAsync(SHUTDOWN_TIMEOUT_MS - 1);
    expect(events).toEqual([]);
    await jest.advanceTimersByTimeAsync(1);
    expect(events).toEqual(['Shutdown on SIGTERM exceeded 25000 ms; exiting', 'exit 1']);
  });

  it('arms an unref\'d deadline, so the timer alone never keeps the process alive', async () => {
    const hang = deferred();
    const timers: NodeJS.Timeout[] = [];
    const real = global.setTimeout;
    const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      const t = real(fn, ms);
      timers.push(t);
      return t;
    }) as typeof setTimeout);
    try {
      const { handler } = harness(() => hang.promise);
      const running = handler('SIGTERM');
      expect(timers).toHaveLength(1);
      expect(timers[0]!.hasRef()).toBe(false);
      hang.resolve();
      await running;
    } finally {
      spy.mockRestore();
    }
  });

  it('still flushes Sentry when the close fails, logs the error class only, and exits 1', async () => {
    jest.useFakeTimers();
    const { events, handler } = harness(async () => {
      throw new TypeError('connect postgres://raseed_app:pw@host/db failed');
    });
    await handler('SIGTERM');
    expect(events).toEqual(['Shutdown on SIGTERM failed: TypeError', 'flushed', 'exit 1']);
  });

  it('ignores a second signal while the first shutdown runs', async () => {
    const { deps, handler } = harness(async () => {});
    await Promise.all([handler('SIGTERM'), handler('SIGINT')]);
    expect(deps.close).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledTimes(1);
  });
});

describe('flushOnShutdown (M20, D-188): the Sentry flush and the log flush, side by side', () => {
  it('waits for both flushes', async () => {
    const sentry = deferred();
    const logs = deferred();
    let done = false;
    const running = flushOnShutdown({ flushErrors: () => sentry.promise, flushLogs: () => logs.promise }).then(() => (done = true));
    sentry.resolve();
    await new Promise((r) => setImmediate(r));
    expect(done).toBe(false);
    logs.resolve();
    await running;
    expect(done).toBe(true);
  });

  it('a rejecting log flush does not stop the Sentry flush', async () => {
    const sentry = deferred();
    const flushErrors = jest.fn(() => sentry.promise);
    let done = false;
    const running = flushOnShutdown({
      flushErrors,
      flushLogs: () => Promise.reject(new Error('log endpoint down')),
    }).then(() => (done = true));
    await new Promise((r) => setImmediate(r));
    expect(flushErrors).toHaveBeenCalledTimes(1);
    expect(done).toBe(false);
    sentry.resolve();
    await expect(running).resolves.toBe(true);
  });

  it('never rejects, even when a flush throws synchronously, and works without a log flush', async () => {
    await expect(
      flushOnShutdown({
        flushErrors: () => {
          throw new Error('sync');
        },
      }),
    ).resolves.toBeUndefined();
  });
});
