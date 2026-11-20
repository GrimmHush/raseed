import { HttpStatus, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { chromium, type Browser, type BrowserContext } from 'playwright-core';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';

/** D-033 / Global Constraints: at most 2 renders at once, 20 seconds each. */
export const PDF_CONCURRENCY = 2;
export const PDF_TIMEOUT_MS = 20_000;

/** Starts Chromium. A provider, so a test can make the launch, or the browser it returns, fail or hang. */
@Injectable()
export class BrowserLauncher {
  launch(): Promise<Browser> {
    return chromium.launch({ headless: true, timeout: 30_000 });
  }
}

/** The render limits as a provider, so a test can shorten the timeout. Production never overrides them. */
@Injectable()
export class PdfLimits {
  concurrency(): number {
    return PDF_CONCURRENCY;
  }
  timeoutMs(): number {
    return PDF_TIMEOUT_MS;
  }
}

/** Page "n / N" (D-033), filled in by Chromium. Digits only, so it needs no web font. */
const FOOTER = `<div style="inline-size:100%;font-size:8px;text-align:center;color:#555;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`;

function exportFailed(): DomainException {
  return new DomainException(ERROR_CODES.EXPORT_FAILED, HttpStatus.SERVICE_UNAVAILABLE);
}

/**
 * The one Chromium of this process (D-033). Launched on the first render and closed when the module
 * is destroyed; relaunched if it fails to start or disconnects. A semaphore keeps at most
 * `concurrency()` renders running; the others wait their turn. Every render gets a fresh context
 * and page, with JavaScript off and every request that is not a `data:` URL aborted, and the context
 * is closed whatever happens. A render that throws or outlives `timeoutMs()` is refused with
 * 503 EXPORT_FAILED.
 */
@Injectable()
export class BrowserPool implements OnModuleDestroy {
  private readonly logger = new Logger(BrowserPool.name);
  private browser: Promise<Browser> | null = null;
  private readonly waiting: (() => void)[] = [];
  /** Slots taken, granted or running. */
  private held = 0;
  /** Renders holding a slot now: the gauge Review Focus 5 reads. */
  inFlight = 0;
  /** The highest `inFlight` seen since the last `resetPeak()`. */
  peakInFlight = 0;

  constructor(
    private readonly launcher: BrowserLauncher,
    private readonly limits: PdfLimits,
  ) {}

  resetPeak(): void {
    this.peakInFlight = this.inFlight;
  }

  async render(html: string, opts: { landscape: boolean }): Promise<Buffer> {
    await this.acquire();
    this.inFlight += 1;
    this.peakInFlight = Math.max(this.peakInFlight, this.inFlight);
    // `abandoned` lets a render that is still starting close what it opens after the timeout fired.
    const state: { context: BrowserContext | null; abandoned: boolean } = { context: null, abandoned: false };
    let timer: NodeJS.Timeout | undefined;
    try {
      const work = this.print(html, opts, state);
      // Never an unhandled rejection: once the timeout wins, the work's own failure is dropped.
      work.catch(() => undefined);
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`PDF render exceeded ${this.limits.timeoutMs()} ms`)), this.limits.timeoutMs());
      });
      return await Promise.race([work, timeout]);
    } catch (error) {
      this.logger.warn(`PDF render failed: ${error instanceof Error ? error.message : String(error)}`);
      throw exportFailed();
    } finally {
      clearTimeout(timer);
      state.abandoned = true;
      await state.context?.close().catch(() => undefined);
      this.inFlight -= 1;
      this.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    const pending = this.browser;
    this.browser = null;
    if (pending) await (await pending.catch(() => null))?.close().catch(() => undefined);
  }

  private async print(html: string, opts: { landscape: boolean }, state: { context: BrowserContext | null; abandoned: boolean }): Promise<Buffer> {
    const browser = await this.shared();
    const context = await browser.newContext({ javaScriptEnabled: false });
    if (state.abandoned) {
      await context.close().catch(() => undefined);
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

  /** Takes a slot synchronously when one is free, so callers in the same tick cannot all get in. */
  private acquire(): Promise<void> {
    if (this.held < this.limits.concurrency()) {
      this.held += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  /** Hands the slot straight to the next waiter, or frees it. */
  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.held -= 1;
  }
}
