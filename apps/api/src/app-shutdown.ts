import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { AuthService } from './auth/auth.service';
import { PrismaService } from './prisma/prisma.service';
import { BrowserPool } from './reports/pdf/browser-pool';

/**
 * M16-j: the whole shutdown, from the signal to the exit, gets at most this long. Railway SIGKILLs the old instance at
 * the end of its draining window (owner setting, 30 s); exiting first, with a log line, beats being killed mid-write.
 *
 * Budget note: the worst-case steps do not fit in it by design. They run as AppShutdown and gracefulShutdown below order
 * them: first the HTTP drain (`app.close()` waits for the requests in flight, unbounded here); then, IN PARALLEL, the PDF
 * close (up to PDF_TIMEOUT_MS, 20 s, reports/pdf/browser-pool.ts) and the sign-in drain (3 s, SHUTDOWN_DRAIN_MS)
 * followed by the Prisma close; then the Sentry flush (2 s). The worst case is therefore the HTTP drain + max(20 s,
 * 3 s + the Prisma close) + 2 s (since M20 the log flush, also 2 s, runs beside the Sentry flush: `flushOnShutdown`). A long HTTP drain plus a slow PDF close exceeds 25 s, so such a shutdown hits the
 * deadline and exits 1; that is the intended outcome (a logged exit before Railway's SIGKILL), not a bug.
 */
export const SHUTDOWN_TIMEOUT_MS = 25_000;

/**
 * M16-j (audit-16 L38): what closes the process's resources, and in what order.
 *
 * Nest 10's `close()` runs `onModuleDestroy`, then `beforeApplicationShutdown`, then stops the HTTP server and waits for
 * the requests in flight, then `onApplicationShutdown`. The closes run in the last, so a request still in flight at
 * SIGTERM keeps its transaction and its PDF render. They live in one hook, not one per provider, because Nest orders
 * hooks by module distance and runs a module's providers together: the sign-in drain (D-109) must finish before the pools
 * close, and only an explicit sequence guarantees that.
 */
@Injectable()
export class AppShutdown implements OnApplicationShutdown {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
    private readonly pdf: BrowserPool,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    // allSettled, not all: a fast PDF-close rejection must not return before the Prisma close has finished. The first
    // rejection is rethrown afterwards, so gracefulShutdown still logs it and exits 1.
    const results = await Promise.allSettled([this.auth.drain().then(() => this.prisma.close()), this.pdf.close()]);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
}

export interface ShutdownDeps {
  /** `app.close()`: stops the server, waits for the requests in flight, runs the hooks (AppShutdown above). */
  close: () => Promise<void>;
  /** Sends what Sentry still holds (`closeSentry`, src/instrument.ts), and since M20 the queued log lines (`flushOnShutdown`). */
  flushErrors: () => Promise<unknown>;
  exit: (code: number) => void;
  log: (line: string) => void;
  timeoutMs?: number;
}

/**
 * M16-j: the SIGTERM/SIGINT handler main.ts installs (in place of Nest's `enableShutdownHooks`, so the deadline and the
 * Sentry flush run in the same sequence). A second signal is ignored. The deadline timer is `unref`'d: it never keeps the
 * process alive, and it is armed by the signal, not by `app.close()`, so a test that closes an app never starts it.
 */
export function gracefulShutdown(deps: ShutdownDeps): (signal: NodeJS.Signals) => Promise<void> {
  const timeoutMs = deps.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  let started = false;
  return async (signal) => {
    if (started) return;
    started = true;
    const deadline = setTimeout(() => {
      deps.log(`Shutdown on ${signal} exceeded ${timeoutMs} ms; exiting`);
      deps.exit(1);
    }, timeoutMs);
    deadline.unref();
    let code = 0;
    try {
      await deps.close();
    } catch (error) {
      // The error class only (M16-i): a driver's message may quote a connection string or a row.
      deps.log(`Shutdown on ${signal} failed: ${error instanceof Error ? error.name : 'error'}`);
      code = 1;
    }
    try {
      await deps.flushErrors();
    } finally {
      clearTimeout(deadline);
      deps.exit(code);
    }
  };
}

/**
 * M20 (D-188): what `flushErrors` runs in main.ts. The Sentry flush and the log flush (`LogShipper.close`, its own 2 s
 * deadline) run side by side; one failing never stops the other, and this never rejects, so the exit still happens.
 */
export async function flushOnShutdown(deps: { flushErrors: () => Promise<unknown>; flushLogs?: () => Promise<unknown> }): Promise<void> {
  const run = (f: () => Promise<unknown>) => Promise.resolve().then(f);
  await Promise.allSettled([run(deps.flushErrors), ...(deps.flushLogs ? [run(deps.flushLogs)] : [])]);
}

export interface SignalTarget {
  on(signal: NodeJS.Signals, listener: () => void): unknown;
}

/**
 * Registers the handler for SIGTERM and SIGINT. `on`, not `once`: a repeated signal must reach the handler (which ignores
 * it), not Node's default, which kills the process mid-drain.
 */
export function installShutdownHandlers(target: SignalTarget, shutdown: (signal: NodeJS.Signals) => Promise<void>): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) target.on(signal, () => void shutdown(signal));
}
