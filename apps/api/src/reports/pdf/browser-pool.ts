import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { chromium, type Browser, type BrowserContext } from 'playwright-core';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';

/** D-033 / Global Constraints: at most 2 renders at once, 20 seconds each. */
export const PDF_CONCURRENCY = 2;
/** M14-i (D-111): at most this many of those slots per company, so one company cannot hold them all. */
export const PDF_PER_COMPANY = 1;
export const PDF_TIMEOUT_MS = 20_000;
/** A context or browser close that takes longer than this is treated as a wedged Chromium. */
export const PDF_CLOSE_TIMEOUT_MS = 5_000;

/** Starts Chromium. A provider, so a test can make the launch, or the browser it returns, fail or hang. */
@Injectable()
export class BrowserLauncher {
  launch(): Promise<Browser> {
    return chromium.launch({ headless: true, timeout: 30_000 });
  }
}

/** The render limits as a provider, so a test can shorten them. Production never overrides them. */
@Injectable()
export class PdfLimits {
  concurrency(): number {
    return PDF_CONCURRENCY;
  }
  perCompany(): number {
    return PDF_PER_COMPANY;
  }
  timeoutMs(): number {
    return PDF_TIMEOUT_MS;
  }
  /** How long a request may wait for a free slot: its own limit, the render budget again, so no request waits forever. */
  queueTimeoutMs(): number {
    return PDF_TIMEOUT_MS;
  }
  closeTimeoutMs(): number {
    return PDF_CLOSE_TIMEOUT_MS;
  }
}

/** Page "n / N" (D-033), filled in by Chromium. Digits only, so it needs no web font. */
const FOOTER = `<div style="inline-size:100%;font-size:8px;text-align:center;color:#555;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`;

function exportFailed(): DomainException {
  return new DomainException(ERROR_CODES.EXPORT_FAILED, HttpStatus.SERVICE_UNAVAILABLE);
}

/** Resolves true when `work` settles within `ms`, false when the timer wins. Never rejects. */
async function within(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([work.then(() => true as const, () => true as const), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A request waiting for a slot. */
interface Waiter {
  companyId: string;
  grant: () => void;
}

interface RenderState {
  /** The launch this render used: the browser to discard if it wedges. */
  launching: Promise<Browser> | null;
  context: BrowserContext | null;
  /** Lets a render that is still starting close what it opens after the timeout fired. */
  abandoned: boolean;
}

/**
 * The one Chromium of this process (D-033). Launched on the first render and closed when the module
 * is destroyed; relaunched if it fails to start or disconnects. A semaphore keeps at most
 * `concurrency()` renders running, and at most `perCompany()` of them for any one company (M14-i,
 * D-111), so a company printing in a loop cannot hold every slot. The others wait their turn, a
 * company's own second render behind its first, but no longer than `queueTimeoutMs()`: a request
 * that cannot get a slot in time leaves the queue with 503 EXPORT_FAILED. A free slot goes to the
 * longest-waiting request whose company is under its share, so another company is never stuck
 * behind it. Every render gets a fresh context and page, with JavaScript off, the context offline
 * and every request that is not a `data:` URL aborted, and the context is closed whatever happens.
 * A render that throws or outlives `timeoutMs()` is refused with 503 EXPORT_FAILED.
 *
 * A hung Chromium never stalls exports: the context close is cut off after `closeTimeoutMs()`, and
 * after a render timeout or a close timeout the browser is discarded (a bounded `close()`, then
 * SIGKILL of its process) so the next render launches a new one.
 */
@Injectable()
export class BrowserPool {
  private readonly logger = new Logger(BrowserPool.name);
  private browser: Promise<Browser> | null = null;
  private readonly waiting: Waiter[] = [];
  /** Slots taken, granted or running. */
  private held = 0;
  /** Slots taken, per company. */
  private readonly heldBy = new Map<string, number>();
  /** Renders holding a slot now: the gauge Review Focus 5 reads. */
  inFlight = 0;
  /** The highest `inFlight` seen since the last `resetPeak()`. */
  peakInFlight = 0;

  constructor(
    private readonly launcher: BrowserLauncher,
    private readonly limits: PdfLimits,
  ) {}

  /** Requests waiting for a slot. */
  get queued(): number {
    return this.waiting.length;
  }

  resetPeak(): void {
    this.peakInFlight = this.inFlight;
  }

  /** `companyId`: whose render this is, for the per-company share (captured before the tenant transaction ends). */
  async render(html: string, opts: { landscape: boolean; companyId: string }): Promise<Buffer> {
    try {
      await this.acquire(opts.companyId);
    } catch (error) {
      this.logger.warn(`PDF render failed: ${error instanceof Error ? error.message : String(error)}`);
      throw exportFailed();
    }
    this.inFlight += 1;
    this.peakInFlight = Math.max(this.peakInFlight, this.inFlight);
    const state: RenderState = { launching: null, context: null, abandoned: false };
    let timer: NodeJS.Timeout | undefined;
    let timedOut = false;
    try {
      const work = this.print(html, opts, state);
      // Never an unhandled rejection: once the timeout wins, the work's own failure is dropped.
      work.catch(() => undefined);
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error(`PDF render exceeded ${this.limits.timeoutMs()} ms`));
        }, this.limits.timeoutMs());
      });
      return await Promise.race([work, timeout]);
    } catch (error) {
      this.logger.warn(`PDF render failed: ${error instanceof Error ? error.message : String(error)}`);
      throw exportFailed();
    } finally {
      clearTimeout(timer);
      state.abandoned = true;
      const closed = state.context ? await within(state.context.close(), this.limits.closeTimeoutMs()) : true;
      if (!closed) this.logger.warn(`PDF context close exceeded ${this.limits.closeTimeoutMs()} ms`);
      if ((timedOut || !closed) && state.launching) this.discard(state.launching);
      this.inFlight -= 1;
      this.release(opts.companyId);
    }
  }

  /**
   * Closes the shared Chromium. Not a Nest hook (M16-j): `onModuleDestroy` runs before the HTTP server drains, which
   * killed a render still in flight; AppShutdown (src/app-shutdown.ts) calls this from `onApplicationShutdown`.
   */
  async close(): Promise<void> {
    const pending = this.browser;
    this.browser = null;
    if (pending) await this.shutDown(pending);
  }

  private async print(html: string, opts: { landscape: boolean }, state: RenderState): Promise<Buffer> {
    state.launching = this.shared();
    const browser = await state.launching;
    // Offline AND the route below (M14 Task 11, pdf-ssrf.e2e-spec.ts): Chromium sends a `<link rel=prefetch>`
    // without passing it to page.route, and offline alone still lets an <iframe>, <object> or <embed> load.
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    if (state.abandoned) {
      void within(context.close(), this.limits.closeTimeoutMs());
      throw new Error('PDF render abandoned');
    }
    state.context = context;
    const page = await context.newPage();
    // Nothing remote, ever: the fonts are data URLs, so anything else is refused.
    await page.route('**/*', (route) => (route.request().url().startsWith('data:') ? route.continue() : route.abort()));
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate('document.fonts.ready.then(() => true)');
    return page.pdf({
      format: 'A4',
      landscape: opts.landscape,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: FOOTER,
      margin: { top: '12mm', bottom: '14mm', left: '10mm', right: '10mm' },
    });
  }

  private shared(): Promise<Browser> {
    if (!this.browser) {
      const launching = this.launcher.launch().then((browser) => {
        // A crashed or killed Chromium is replaced on the next render rather than failing every one.
        browser.on('disconnected', () => {
          if (this.browser === launching) this.browser = null;
        });
        return browser;
      });
      launching.catch(() => {
        if (this.browser === launching) this.browser = null;
      });
      this.browser = launching;
    }
    return this.browser;
  }

  /** Forgets a wedged browser so the next render relaunches, and shuts it down in the background. */
  private discard(launching: Promise<Browser>): void {
    if (this.browser === launching) this.browser = null;
    this.logger.warn('Discarding a wedged Chromium; the next render launches a new one');
    void this.shutDown(launching);
  }

  /** A bounded close, then SIGKILL of the process if there is one: a hung Chromium cannot block it. */
  private async shutDown(launching: Promise<Browser>): Promise<void> {
    const browser = await launching.catch(() => null);
    if (!browser) return;
    await within(browser.close(), this.limits.closeTimeoutMs());
    try {
      // playwright-core's Browser does not type a process handle; a launcher that exposes one gets it killed.
      (browser as Browser & { process?: () => { kill(signal: string): unknown } | null }).process?.()?.kill('SIGKILL');
    } catch {
      // Already gone.
    }
  }

  /**
   * Takes a slot synchronously when one is free for this company, so callers in the same tick cannot
   * all get in. Otherwise waits, at most `queueTimeoutMs()`; a waiter that times out leaves the queue.
   */
  private acquire(companyId: string): Promise<void> {
    if (this.canTake(companyId)) {
      this.take(companyId);
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const limit = this.limits.queueTimeoutMs();
      const waiter: Waiter = {
        companyId,
        grant: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      const timer = setTimeout(() => {
        const at = this.waiting.indexOf(waiter);
        if (at >= 0) this.waiting.splice(at, 1);
        reject(new Error(`PDF render waited more than ${limit} ms for a slot`));
      }, limit);
      this.waiting.push(waiter);
    });
  }

  /** Frees the slot, then hands free slots to the longest-waiting requests whose company may take one. */
  private release(companyId: string): void {
    const left = (this.heldBy.get(companyId) ?? 1) - 1;
    if (left > 0) this.heldBy.set(companyId, left);
    else this.heldBy.delete(companyId);
    this.held -= 1;
    for (let i = 0; i < this.waiting.length && this.held < this.limits.concurrency(); ) {
      const waiter = this.waiting[i]!;
      if (!this.canTake(waiter.companyId)) {
        i += 1;
        continue;
      }
      this.waiting.splice(i, 1);
      this.take(waiter.companyId);
      waiter.grant();
    }
  }

  private canTake(companyId: string): boolean {
    return this.held < this.limits.concurrency() && (this.heldBy.get(companyId) ?? 0) < this.limits.perCompany();
  }

  private take(companyId: string): void {
    this.held += 1;
    this.heldBy.set(companyId, (this.heldBy.get(companyId) ?? 0) + 1);
  }
}
