import { expect, test } from './fixtures.ts';
import type { BrowserContext, Page } from '@playwright/test';

// Self-check of e2e/fixtures.ts: the CSP listener must be live, including in a context made in beforeAll
// (as m5-offline does). Each test provokes a known violation and is marked test.fail(): it passes only
// because the fixture's teardown assertion fails. If the listener were dead, "expected to fail but passed"
// would fail the suite.
async function provokeInlineScript(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(() => {
    const s = document.createElement('script');
    s.textContent = '1';
    document.head.appendChild(s);
  });
  // The violation event is queued; let it reach the Node side before teardown.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __cspViolations?: string[] }).__cspViolations?.length ?? 0)).toBeGreaterThan(0);
}

test('CSP fixture: a violation on the default page fails the test', async ({ page }) => {
  test.fail();
  await provokeInlineScript(page);
});

test.describe.serial('CSP fixture: a context made in beforeAll', () => {
  let context: BrowserContext;
  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({ baseURL: 'http://localhost:5173' });
  });
  test.afterAll(async () => {
    await context?.close();
  });

  test('a violation in it fails the test', async () => {
    test.fail();
    await provokeInlineScript(await context.newPage());
  });
});
