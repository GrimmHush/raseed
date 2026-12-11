import { type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import arLanding from '../apps/web/src/locales/ar/landing.json' with { type: 'json' };
import arErrors from '../apps/web/src/locales/ar/errors.json' with { type: 'json' };

// Every user-visible string is read from the catalogue the app renders from, so
// a typo cannot make a passing product look broken. A fresh browser context has
// no stored locale, so the app is in Arabic (its default) throughout.
const password = 'correct horse battery';
const dashboardTitle = arCommon.dashboard.title;

async function signUp(page: Page, email: string, company: string): Promise<void> {
  await page.goto('/signup');
  await page.getByLabel(arAuth.signup.companyName).fill(company);
  await page.getByLabel(arAuth.signup.name).fill('Seam Tester');
  await page.getByLabel(arAuth.signup.email).fill(email);
  await page.getByLabel(arAuth.signup.password).fill(password);
  await page.getByRole('button', { name: arAuth.signup.submit }).click();
  await expect(page.getByRole('heading', { name: dashboardTitle })).toBeVisible();
}

async function logIn(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(arAuth.login.identifier).fill(email);
  await page.getByLabel(arAuth.login.password).fill(password);
  await page.getByRole('button', { name: arAuth.login.submit }).click();
  await expect(page.getByRole('heading', { name: dashboardTitle })).toBeVisible();
}

test('a signed-up user survives a reload and can switch to English', async ({ page }) => {
  await signUp(page, `e2e-${Date.now()}@example.com`, 'Playwright Contractors');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  // A new company has no data, so the empty state is what renders (HANDOVER
  // section 16: "empty dashboard in both languages").
  await expect(page.getByRole('heading', { name: arCommon.dashboard.emptyTitle })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: dashboardTitle })).toBeVisible();

  await page.getByRole('button', { name: arCommon.language.en }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  // The attributes alone would pass with a missing English bundle: pin the
  // rendered English strings too.
  await expect(page.getByRole('heading', { name: enCommon.dashboard.title })).toBeVisible();
  await expect(page.getByRole('heading', { name: enCommon.dashboard.emptyTitle })).toBeVisible();
});

test('the reload restores the session through POST /api/auth/refresh', async ({ page }) => {
  await signUp(page, `e2e-${Date.now()}-refresh@example.com`, 'Refresh Contractors');

  const refresh = page.waitForResponse(
    (r) => r.url().endsWith('/api/auth/refresh') && r.request().method() === 'POST',
  );
  await page.reload();
  // The status is the point: a cookie scoped to the wrong Path is set
  // successfully and simply never sent, which no cookie assertion detects.
  expect((await refresh).status()).toBe(200);
});

test('logging in on a second device signs the first one out with a translated message', async ({ browser }) => {
  const email = `e2e-${Date.now()}-device@example.com`;
  // Two browser contexts are two devices: separate storage, so each generates
  // its own deviceId, which is what the server binds the session to
  // (HANDOVER section 5).
  const first = await browser.newContext({ baseURL: 'http://localhost:5173' });
  const second = await browser.newContext({ baseURL: 'http://localhost:5173' });
  try {
    const firstPage = await first.newPage();
    await signUp(firstPage, email, 'Device Contractors');

    // Signup binds the session to a server-generated device id and stores none in
    // the browser, so sign out and in again: that is when the web app generates
    // and stores this device's own id (apps/web/src/auth/deviceId.ts).
    await firstPage.getByRole('button', { name: arCommon.nav.logout }).click();
    // Signing out lands on the landing page; wait for it, or the next goto races the sign-out request.
    await expect(firstPage.getByRole('heading', { level: 1, name: arLanding.hero.title })).toBeVisible();
    await logIn(firstPage, email);

    const secondPage = await second.newPage();
    await logIn(secondPage, email);

    const ids = await Promise.all(
      [firstPage, secondPage].map((p) => p.evaluate(() => localStorage.getItem('raseed.deviceId'))),
    );
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBeTruthy();
    expect(ids[0]).not.toBe(ids[1]);

    // The first device acts. A reload makes it restore its session through the
    // refresh cookie, which the second login has invalidated. (The language
    // toggle would also work but flips the locale before the call, so the
    // notice would not be in Arabic.)
    await firstPage.reload();
    await expect(firstPage.getByText(arErrors.SESSION_REPLACED)).toBeVisible();
  } finally {
    await first.close();
    await second.close();
  }
});
