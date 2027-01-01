import { type BrowserContext, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { adminClient, seedScreens, type SeededScreens } from './helpers/seed-screens.ts';
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import enLanding from '../apps/web/src/locales/en/landing.json' with { type: 'json' };

// M25 (checklist 03, "CLS under 0.1"): layout shift on a phone (the `mobile` project, Pixel 7), in English. The score
// is every layout-shift entry without recent input, summed over the whole load: not Chrome's session-window CLS, and
// never lower than it, so a pass here is a pass there. M12 measured 0.164 on the dashboard with the verify-email banner.

const LIMIT = 0.1;

/** Navigates and returns the summed layout shift of the load. */
async function measureCls(page: Page, url: string): Promise<number> {
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) w.__cls += entry.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(url);
  // Unsupported, the observer would never fire and every case would read 0 and pass.
  expect(await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes('layout-shift'))).toBe(true);
  // Read once the screen is at rest: its h1 is up (after the shell hold), the reads and web fonts are in (the app polls,
  // so networkidle may never come), then 1,500 ms, longer than SHELL_SETTLE_CAP_MS (800), for late banners to land.
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  await page.waitForTimeout(1_500);
  const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
  test.info().annotations.push({ type: 'cls', description: String(cls) });
  // The job log too, not only the HTML report (the list reporter echoes a test's stdout).
  process.stdout.write(`CLS ${test.info().title}: ${cls}\n`);
  return cls;
}

test.describe('layout shift on a phone', () => {
  test.use({
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:5173', localStorage: [{ name: 'raseed.locale', value: 'en' }] }] },
  });

  test('/login, signed out', async ({ page }) => {
    const cls = await measureCls(page, '/login');
    await expect(page.getByRole('heading', { level: 1, name: enAuth.login.title })).toBeVisible();
    expect(cls).toBeLessThan(LIMIT);
  });

  // Positive control: a zero above means no shift, not a deaf observer. The block goes in by script, with no tap or key
  // before it (hadRecentInput stays false), at the top of <body>, so the visible login screen moves down 300 px.
  test('the observer counts a forced shift', async ({ page }) => {
    const before = await measureCls(page, '/login');
    await page.evaluate(async () => {
      const block = document.createElement('div');
      block.style.height = '300px';
      document.body.prepend(block);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await expect.poll(() => page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeGreaterThan(before);
  });

  test('/, signed out (the landing page)', async ({ page }) => {
    const cls = await measureCls(page, '/');
    await expect(page.getByRole('heading', { level: 1, name: enLanding.hero.title })).toBeVisible();
    expect(cls).toBeLessThan(LIMIT);
  });

  test.describe('signed in as MANAGEMENT', () => {
    let seeded: SeededScreens;
    test.beforeAll(async ({ browserName: _browserName }, testInfo) => {
      testInfo.setTimeout(120_000);
      seeded = await seedScreens('en', 'cls');
    });

    /** The founder's verified column, set or cleared on the admin connection, as seedScreens writes subscriptions. */
    async function setVerified(verified: boolean): Promise<void> {
      const admin = adminClient();
      try {
        const rows = await admin.$executeRawUnsafe(
          `UPDATE users SET "emailVerifiedAt" = ${verified ? 'now()' : 'NULL'} WHERE email = $1`,
          seeded.founder.email,
        );
        expect(rows).toBe(1);
      } finally {
        await admin.$disconnect();
      }
    }

    /** Signs the founder in, then returns a fresh page of the same context (a cold load, the session from the cookie). */
    async function signedInPage(page: Page, context: BrowserContext): Promise<Page> {
      await page.goto('/login');
      await page.getByLabel(enAuth.login.identifier, { exact: true }).fill(seeded.founder.email);
      await page.getByLabel(enAuth.login.password, { exact: true }).fill(seeded.founder.password);
      await page.getByRole('button', { name: enAuth.login.submit }).click();
      await expect(page.getByRole('heading', { level: 1, name: enCommon.dashboard.title })).toBeVisible();
      const fresh = await context.newPage();
      // One tab at a time, so the two never refresh the session against each other.
      await page.close();
      return fresh;
    }

    test('/, verified (the dashboard, cold load)', async ({ page, context }) => {
      await setVerified(true);
      const fresh = await signedInPage(page, context);
      const cls = await measureCls(fresh, '/');
      await expect(fresh.getByRole('heading', { level: 1, name: enCommon.dashboard.title })).toBeVisible();
      await expect(fresh.getByTestId('verification-banner')).toHaveCount(0);
      expect(cls).toBeLessThan(LIMIT);
    });

    // The shell waits for the banners' reads, not for the figures: on a slow answer the page is up first, and the line under
    // each figure once pushed it down (0.42, seen by chance in one CI run of many). Late on purpose, so it is seen each time.
    test('/, verified, the figures late', async ({ page, context }) => {
      await setVerified(true);
      const fresh = await signedInPage(page, context);
      await fresh.route(/\/api\/dashboard(\?|$)/, async (route) => {
        await new Promise((done) => setTimeout(done, 1_200));
        await route.continue();
      });
      const cls = await measureCls(fresh, '/');
      await expect(fresh.getByText(enCommon.dashboard.inTransitHint)).toBeVisible();
      expect(cls).toBeLessThan(LIMIT);
    });

    test('/, unverified (the dashboard with the verify-email banner, cold load)', async ({ page, context }) => {
      await setVerified(false);
      const fresh = await signedInPage(page, context);
      const cls = await measureCls(fresh, '/');
      await expect(fresh.getByRole('heading', { level: 1, name: enCommon.dashboard.title })).toBeVisible();
      await expect(fresh.getByTestId('verification-banner')).toBeVisible();
      expect(cls).toBeLessThan(LIMIT);
    });
  });
});
