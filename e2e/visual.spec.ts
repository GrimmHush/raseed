import { type Locator, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { seedScreens, type SeededScreens } from './helpers/seed-screens.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCatalog from '../apps/web/src/locales/ar/catalog.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arLanding from '../apps/web/src/locales/ar/landing.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enCatalog from '../apps/web/src/locales/en/catalog.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import enLanding from '../apps/web/src/locales/en/landing.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };

// M25 (checklists 18 and 06): screenshot comparison of seven key screens, in English and Arabic, in both projects
// (`chromium` 1280 wide, `mobile` Pixel 7): 28 images under e2e/visual.spec.ts-snapshots/, made on the Linux CI runner
// only (docs/runbooks/visual-baselines.md). Each screenshot is its own test and the groups are NOT serial: on the run
// that writes missing baselines every test fails, and a serial group would skip the rest after the first failure.
// seedScreens' names come from Date.now() and its rows are dated relative to real time, so there is no fixed clock;
// what changes between runs is masked instead (`moving`).

const COPY = {
  ar: { auth: arAuth, catalog: arCatalog, common: arCommon, landing: arLanding, movements: arMovements },
  en: { auth: enAuth, catalog: enCatalog, common: enCommon, landing: enLanding, movements: enMovements },
} as const;
type Copy = (typeof COPY)[keyof typeof COPY];

const MASK_COLOR = '#FF00FF';

/** Every element whose text or value differs between two runs on the same code, for the signed-in screens. */
function moving(page: Page, seeded: SeededScreens): Locator[] {
  return [
    page.getByText(seeded.companyName), // the sidebar
    page.getByText(seeded.projectA.name), // the top bar's project chip, the dashboard's value by project, the card's rows
    page.getByText(seeded.projectB.name),
    page.getByText(seeded.item.code), // item2's code starts with it, so both
    page.getByText(/^\d{4}-\d{2}-\d{2}$/), // company days: the card's date column, the dashboard's movers window
    page.locator('input[type="date"]'), // today and the 30-day window in the date fields
    page.locator('select').filter({ has: page.locator('option', { hasText: seeded.projectA.name }) }),
  ];
}

/** The page at rest: its h1, no skeleton, the reads and the web fonts in, the pointer off every control. */
async function settled(page: Page, lang: 'en' | 'ar'): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('table-skeleton')).toHaveCount(0);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  // The app polls, so networkidle may never come; the screenshot's own retry waits for two equal frames anyway.
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

for (const lang of ['en', 'ar'] as const) {
  const copy: Copy = COPY[lang];

  test.describe(`screens in ${lang}`, () => {
    test.use({
      storageState: { cookies: [], origins: [{ origin: 'http://localhost:5173', localStorage: [{ name: 'raseed.locale', value: lang }] }] },
      // No service worker: its first install raises the "ready to work offline" banner at a moment that varies.
      serviceWorkers: 'block',
    });

    const signedOut = [
      { name: 'landing', path: '/', heading: copy.landing.hero.title },
      { name: 'login', path: '/login', heading: copy.auth.login.title },
      { name: 'signup', path: '/signup', heading: copy.auth.signup.title },
    ];
    for (const screen of signedOut) {
      test(screen.name, async ({ page }) => {
        await page.goto(screen.path);
        await expect(page.getByRole('heading', { level: 1, name: screen.heading })).toBeVisible();
        // Signup's button waits for the Terms read (or its 5 s give-up), disabled until then.
        if (screen.name === 'signup') await expect(page.getByRole('button', { name: copy.auth.signup.submit })).toBeEnabled();
        await settled(page, lang);
        await expect(page).toHaveScreenshot(`${screen.name}-${lang}.png`, { fullPage: true });
      });
    }

    test.describe('signed in as the stores manager', () => {
      let seeded: SeededScreens;
      test.beforeAll(async ({ browserName: _browserName }, testInfo) => {
        testInfo.setTimeout(120_000);
        seeded = await seedScreens(lang, 'visual');
      });

      /** The stores manager opens all four screens and sees no banner with a day count (those are the founder's). */
      async function signIn(page: Page): Promise<void> {
        await page.goto('/login');
        await page.getByLabel(copy.auth.login.identifier, { exact: true }).fill(seeded.storesManager.email);
        await page.getByLabel(copy.auth.login.password, { exact: true }).fill(seeded.storesManager.password);
        await page.getByRole('button', { name: copy.auth.login.submit }).click();
        await expect(page.getByRole('heading', { level: 1, name: copy.common.dashboard.title })).toBeVisible();
      }

      const signedIn: { name: string; path: (s: SeededScreens) => string; ready: (page: Page) => Locator }[] = [
        { name: 'dashboard', path: () => '/', ready: (page) => page.getByTestId('stat-unit').first() },
        { name: 'items', path: () => '/items', ready: (page) => page.getByRole('table', { name: copy.catalog.listLabel }) },
        { name: 'movement-entry', path: () => '/movements/new', ready: (page) => page.getByRole('heading', { level: 1, name: copy.movements.entry.title }) },
        { name: 'item-card', path: (s) => `/items/${s.item.id}/card`, ready: (page) => page.getByTestId('balance-qty') },
      ];
      for (const screen of signedIn) {
        test(screen.name, async ({ page }, testInfo) => {
          await signIn(page);
          await page.goto(screen.path(seeded));
          // The first signed-in load holds the content until the banners' reads settle (useShellSettled).
          await expect(page.getByTestId('shell-content')).not.toHaveAttribute('hidden');
          await expect(screen.ready(page)).toBeVisible();
          await expect(page.getByTestId('verification-banner')).toHaveCount(0);
          await expect(page.getByTestId('subscription-banner')).toHaveCount(0);
          await settled(page, lang);
          // The phone shot is the viewport: the bottom bar is fixed to it, and a full-page shot would paint it mid-page.
          await expect(page).toHaveScreenshot(`${screen.name}-${lang}.png`, {
            fullPage: testInfo.project.name !== 'mobile',
            mask: moving(page, seeded),
            maskColor: MASK_COLOR,
          });
        });
      }
    });
  });
}
