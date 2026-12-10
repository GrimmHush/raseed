import { expect, test } from '@playwright/test';
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import enLanding from '../apps/web/src/locales/en/landing.json' with { type: 'json' };

// The playwright config starts every context Arabic-first (e2e/arabic-first.storage.json). These specs
// are about the product default, so they start from nothing stored: English, logged out.
const EMPTY = { cookies: [], origins: [] };
const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'correct horse battery';

test.describe('landing page', () => {
  test.use({ storageState: EMPTY });

  test('a new visitor sees the English landing page and reaches signup', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: enLanding.hero.title })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    // Prices come from GET /public/plans.
    await expect(page.locator('#pricing').getByText(/\$\d+/).first()).toBeVisible();

    await page.getByRole('link', { name: enLanding.hero.cta }).click();
    await expect(page).toHaveURL(/\/signup$/);
  });

  test('signing out lands on the landing page', async ({ page }) => {
    await page.goto('/signup');
    await page.getByLabel(enAuth.signup.companyName).fill('Landing Contractors');
    await page.getByLabel(enAuth.signup.name).fill('Landing Tester');
    await page.getByLabel(enAuth.signup.email).fill(`e2e-${Date.now()}-landing@example.com`);
    await page.getByLabel(enAuth.signup.password).fill(PASSWORD);
    await page.getByRole('button', { name: enAuth.signup.submit }).click();
    await expect(page.getByRole('heading', { name: enCommon.dashboard.title })).toBeVisible();

    await page.getByRole('button', { name: enCommon.nav.logout }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: enLanding.hero.title })).toBeVisible();
  });
});

for (const lang of ['en', 'ar'] as const) {
  test.describe(`landing at 360px in ${lang}`, () => {
    test.use({
      viewport: { width: 360, height: 740 },
      storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: 'raseed.locale', value: lang }] }] },
    });

    test('no sideways scroll', async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      // Measure after the plans have loaded: the cards are the tallest and widest thing in the section.
      await expect(page.locator('#pricing').getByText(/\$\d+|\d+ دولارًا/).first()).toBeVisible();
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width).toBeLessThanOrEqual(360);
    });
  });
}
