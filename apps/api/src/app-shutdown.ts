import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { AuthService } from './auth/auth.service';
import { PrismaService } from './prisma/prisma.service';
import { BrowserPool } from './reports/pdf/browser-pool';

/**
 * M16-j: the whole shutdown, from the signal to the exit, gets at most this long. Railway SIGKILLs the old instance at
 * the end of its draining window (owner setting, 30 s); exiting first, with a log line, beats being killed mid-write.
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
    await Promise.all([this.auth.drain().then(() => this.prisma.close()), this.pdf.close()]);
  }
}

export interface ShutdownDeps {
  /** `app.close()`: stops the server, waits for the requests in flight, runs the hooks (AppShutdown above). */
  close: () => Promise<void>;
  /** Sends what Sentry still holds (`closeSentry`, src/instrument.ts). */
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
