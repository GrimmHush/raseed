import { expect, test } from './fixtures.ts';
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import arLanding from '../apps/web/src/locales/ar/landing.json' with { type: 'json' };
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

  // M19 T2 (D-178): /ar paints Arabic RTL first, whatever is stored. RED without the pathname check in detectLocale
  // (or in public/locale-boot.js): the stored en would give an LTR English page, so dir, h1 and lang all fail.
  test('ar URL: Arabic RTL with en stored; the toggle goes to / in English and a reload stays English', async ({ page }) => {
    // Only when unset, so the reload below sees what the page itself stored.
    await page.addInitScript(() => { if (!localStorage.getItem('raseed.locale')) localStorage.setItem('raseed.locale', 'en'); });
    await page.goto('/ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { level: 1, name: arLanding.hero.title })).toBeVisible();
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', /\/ar$/);

    // The toggle offers English: RED if onSwitched is not wired (the URL would stay /ar) or the gate re-applied ar.
    await page.getByRole('banner').getByRole('button', { name: /English/ }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: enLanding.hero.title })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

    // RED if the toggle does not persist en: a reload of / would not stay English.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: enLanding.hero.title })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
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
