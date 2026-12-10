import type { BrowserContext, Page } from '@playwright/test';
import { cspConsoleCount, cspViolationCount, expect, takeCspConsoleMessages, takeCspViolations, test } from './fixtures.ts';

// Self-check of e2e/fixtures.ts: the CSP listener must be live, including in a context made in beforeAll
// (as m5-offline does). These are ordinary tests: each provokes a known violation, waits until the
// FIXTURE has recorded it (its Node-side report, not anything the page-side listener owns), takes it out
// of the report and asserts it. A dead listener times out the wait and fails the suite; an unrelated
// failure (no app, a bad navigation) fails on the navigation assertion first.
async function load(page: Page): Promise<void> {
  const response = await page.goto('/');
  expect(response?.ok(), 'the app is being served').toBe(true);
}

async function provokeInlineScript(page: Page): Promise<void> {
  await page.evaluate(() => {
    const s = document.createElement('script');
    s.textContent = '1';
    document.head.appendChild(s);
  });
}

/** Both sources the fixture watches must have seen it (the browser also logs every enforced block). */
async function expectScriptViolation(): Promise<void> {
  await expect.poll(cspViolationCount).toBeGreaterThan(0);
  await expect.poll(cspConsoleCount).toBeGreaterThan(0);
  expect(takeCspViolations().join('\n')).toMatch(/^script-src/m);
  expect(takeCspConsoleMessages().join('\n')).toMatch(/Content Security Policy/i);
}

test('CSP fixture: a violation on the default page reaches the report', async ({ page }) => {
  await load(page);
  await provokeInlineScript(page);
  await expectScriptViolation();
});

test.describe.serial('CSP fixture: a context made in beforeAll', () => {
  let context: BrowserContext;
  test.beforeAll(async ({ browser, baseURL }) => {
    context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    await load(page);
    await provokeInlineScript(page);
  });
  test.afterAll(async () => {
    await context?.close();
  });

  test('a violation raised during beforeAll reaches the first test', async () => {
    await expectScriptViolation();
  });

  test('and the report is empty again for the next test', async ({ page }) => {
    await load(page);
    expect(cspViolationCount() + cspConsoleCount()).toBe(0);
  });
});
