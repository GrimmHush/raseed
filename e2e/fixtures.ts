import { test as base, expect, type Browser, type BrowserContext } from '@playwright/test';

// Every browser spec imports `test` and `expect` from here (M9, checklist 10). The web origin ships a
// Content-Security-Policy and `vite preview` sends the same one (apps/web/security-headers.ts), so a
// blocked script, style, image or request is a violation the browser reports. After each test the lists
// of what was reported must be empty: the suite proves the policy does not break the app.
//
// Two sources, both recorded on the Node side so a page or context a spec closes itself is still counted:
//  - a `securitypolicyviolation` listener installed with context.addInitScript, reporting through a
//    function exposed on the context (it also sees frames and navigations the spec never touches);
//  - console messages matching /Content Security Policy/ (the browser logs every enforced block).
// Contexts a spec opens itself (browser.newContext, as the multi-user specs do) get both too: the
// `browser` fixture is wrapped, not just the default `page`/`context`.
//
// No spec is allowed to opt out. Add an option here only for a spec that genuinely needs one.

type Report = { violations: string[]; consoleMessages: string[] };

/** The report of the running test. One worker runs one test at a time (playwright.config.ts: workers 1). */
let current: Report | undefined;
const instrumented = new WeakSet<BrowserContext>();

async function instrument(context: BrowserContext): Promise<void> {
  if (instrumented.has(context)) return;
  instrumented.add(context);
  const report = current;
  if (!report) return;
  await context.exposeFunction('__reportCspViolation', (summary: string) => {
    report.violations.push(summary);
  });
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      const w = window as unknown as { __cspViolations?: string[]; __reportCspViolation?: (s: string) => void };
      const summary = `${e.effectiveDirective} blocked ${e.blockedURI || '(inline)'} at ${e.documentURI}`;
      (w.__cspViolations ??= []).push(summary);
      w.__reportCspViolation?.(summary);
    });
  });
  context.on('console', (msg) => {
    if (/Content Security Policy/i.test(msg.text())) report.consoleMessages.push(msg.text());
  });
}

function wrapBrowser(browser: Browser): () => void {
  const newContext = browser.newContext.bind(browser);
  const newPage = browser.newPage.bind(browser);
  browser.newContext = (async (...args: Parameters<Browser['newContext']>) => {
    const context = await newContext(...args);
    await instrument(context);
    return context;
  }) as Browser['newContext'];
  browser.newPage = (async (...args: Parameters<Browser['newPage']>) => {
    const page = await newPage(...args);
    await instrument(page.context());
    return page;
  }) as Browser['newPage'];
  return () => {
    browser.newContext = newContext as Browser['newContext'];
    browser.newPage = newPage as Browser['newPage'];
  };
}

export const test = base.extend<{ cspReport: Report }, { cspBrowser: void }>({
  // Worker-scoped: wraps the shared browser once, so every context created from it is instrumented.
  cspBrowser: [
    async ({ browser }, use) => {
      const unwrap = wrapBrowser(browser);
      await use();
      unwrap();
    },
    { scope: 'worker', auto: true },
  ],
  cspReport: [
    async ({ cspBrowser: _wrapped }, use) => {
      const report: Report = { violations: [], consoleMessages: [] };
      current = report;
      await use(report);
      current = undefined;
      expect(report.violations, 'securitypolicyviolation events').toEqual([]);
      expect(report.consoleMessages, 'Content Security Policy console messages').toEqual([]);
    },
    { auto: true },
  ],
  // The default context is made by Playwright itself, not through the wrapped browser.newContext.
  context: async ({ context, cspReport: _report }, use) => {
    await instrument(context);
    await use(context);
  },
});

export { expect };
