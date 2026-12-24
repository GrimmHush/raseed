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

/** Signs in from the Arabic sign-in page (every context here stores `ar`: e2e/arabic-first.storage.json); `landsOn` is the dashboard title the user's own locale shows. */
async function logIn(page: Page, email: string, landsOn: string = dashboardTitle): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(arAuth.login.identifier).fill(email);
  await page.getByLabel(arAuth.login.password).fill(password);
  await page.getByRole('button', { name: arAuth.login.submit }).click();
  await expect(page.getByRole('heading', { name: landsOn })).toBeVisible();
}

test('a signed-up user survives a reload and can switch to English', async ({ page, browser }) => {
  const email = `e2e-${Date.now()}@example.com`;
  await signUp(page, email, 'Playwright Contractors');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  // A new company has no data, so the empty state is what renders (HANDOVER
  // section 16: "empty dashboard in both languages").
  await expect(page.getByRole('heading', { name: arCommon.dashboard.emptyTitle })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: dashboardTitle })).toBeVisible();

  // The toggle saves the choice on the server (PATCH /me/locale); wait for it, so the checks below read a saved choice.
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/me/locale') && r.request().method() === 'PATCH');
  await page.getByTestId('account-menu').click();
  await page.getByRole('button', { name: arCommon.language.en }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  // The attributes alone would pass with a missing English bundle: pin the
  // rendered English strings too.
  await expect(page.getByRole('heading', { name: enCommon.dashboard.title })).toBeVisible();
  await expect(page.getByRole('heading', { name: enCommon.dashboard.emptyTitle })).toBeVisible();

  // M18 (carry T-loc): the choice persists. A reload is still English.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: enCommon.dashboard.title })).toBeVisible();

  // A fresh device signs in as the same user and lands in English. Its storage holds `ar` (the suite's Arabic-first
  // state, passed explicitly), so the sign-in page is Arabic; the server's users.locale `en` then overrides the stored
  // `ar`. The first device's page is closed first (one device per user: signing in here would sign it out).
  await page.close();
  const fresh = await browser.newContext({ baseURL: 'http://localhost:5173', storageState: './e2e/arabic-first.storage.json' });
  try {
    const freshPage = await fresh.newPage();
    // Before signing in, the stored `ar` rules.
    await freshPage.goto('/login');
    await expect(freshPage.locator('html')).toHaveAttribute('lang', 'ar');
    await logIn(freshPage, email, enCommon.dashboard.title);
    await expect(freshPage.locator('html')).toHaveAttribute('lang', 'en');
    await expect(freshPage.locator('html')).toHaveAttribute('dir', 'ltr');
  } finally {
    await fresh.close();
  }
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
    await firstPage.getByTestId('account-menu').click();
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

/**
 * Everything the page can persist, as one string: localStorage, sessionStorage and every IndexedDB database
 * (the Dexie `session`, `reference`, `outbox` and `issues` tables included), read with the raw API so a new
 * table or database is covered without editing this test.
 */
async function dumpBrowserStorage(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const parts: string[] = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })];
    const req = <T,>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const db = await req(indexedDB.open(name));
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await req(db.transaction(store, 'readonly').objectStore(store).getAll());
        parts.push(`${name}.${store}:${JSON.stringify(rows)}`);
      }
      db.close();
    }
    return parts.join('\n');
  });
}

test('no token in localStorage or sessionStorage after sign-in and refresh', async ({ browser }) => {
  // audit-08 item 41 (checklist 08 "manual check"): the access token lives in memory only (D-006). Both tokens a
  // session sees are captured from the wire: the sign-in's and the one the reload's refresh mints.
  const email = `e2e-${Date.now()}-storage@example.com`;
  const signupContext = await browser.newContext({ baseURL: 'http://localhost:5173', storageState: './e2e/arabic-first.storage.json' });
  const context = await browser.newContext({ baseURL: 'http://localhost:5173', storageState: './e2e/arabic-first.storage.json' });
  try {
    await signUp(await signupContext.newPage(), email, 'Storage Contractors');

    const page = await context.newPage();
    const loginResponse = page.waitForResponse((r) => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST');
    await logIn(page, email);
    const signInToken = ((await (await loginResponse).json()) as { accessToken: string }).accessToken;
    // Right after sign-in, before any reload: what the sign-in itself wrote.
    await page.waitForLoadState('networkidle');
    const afterSignIn = await dumpBrowserStorage(page);

    const refreshResponse = page.waitForResponse((r) => r.url().endsWith('/api/auth/refresh') && r.request().method() === 'POST');
    await page.reload();
    await expect(page.getByRole('heading', { name: dashboardTitle })).toBeVisible();
    const refreshed = await refreshResponse;
    expect(refreshed.status()).toBe(200);
    const refreshToken = ((await refreshed.json()) as { accessToken: string }).accessToken;
    await page.waitForLoadState('networkidle');

    const stored = await dumpBrowserStorage(page);
    // The dump is real: the app did persist things (its device id, its locale, the offline snapshot).
    expect(stored).toContain('raseed.deviceId');
    expect(stored).toContain('raseed.session:');
    expect(afterSignIn).toContain('raseed.deviceId');
    for (const [dump, tokens] of [[afterSignIn, [signInToken]], [stored, [signInToken, refreshToken]]] as const) {
      for (const token of tokens) {
        expect(token.split('.')).toHaveLength(3);
        // The whole token, and its signature alone (a token stored re-encoded or split would still carry it).
        expect(dump).not.toContain(token);
        expect(dump).not.toContain(token.split('.')[2]!);
      }
    }
  } finally {
    await signupContext.close();
    await context.close();
  }
});
