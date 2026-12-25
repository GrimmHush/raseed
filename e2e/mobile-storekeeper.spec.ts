import { type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { seedScreens, type SeededScreens } from './helpers/seed-screens.ts';
import { helpArticleTitle } from './helpers/help-articles.ts';
import { qtyUnit } from './helpers/qty-unit.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCatalog from '../apps/web/src/locales/ar/catalog.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enCatalog from '../apps/web/src/locales/en/catalog.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };

// M25 (checklist 18, "Mobile viewport runs for storekeeper flows"): the storekeeper's day on a phone, in the `mobile`
// project (playwright.config.ts, Pixel 7). seedScreens leaves item2 at 35 on project A (a receipt of 40, an issue of 5);
// he receives 10 and issues 4 through the bottom bar's screens, and his card says 41. Once per language.

const COPY = {
  ar: { auth: arAuth, catalog: arCatalog, common: arCommon, movements: arMovements },
  en: { auth: enAuth, catalog: enCatalog, common: enCommon, movements: enMovements },
} as const;
type Copy = (typeof COPY)[keyof typeof COPY];

const interpolate = (template: string, values: Record<string, string>): string =>
  template.replace(/{{(\w+)}}/g, (_match, key: string) => values[key] ?? '');

/** Soft, as m1-flow's: one run then says every screen that scrolls sideways, not only the first. */
async function expectNoSidewaysScroll(page: Page, where: string): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect.soft(scrollWidth, `${where} scrolls sideways`).toBeLessThanOrEqual(clientWidth);
}

/** One movement on the entry screen (a storekeeper on a project without storekeeperCanEnterPrices: no price field). */
async function enterMovement(page: Page, copy: Copy, code: string, entry: { type: string; qty: string; available: string }) {
  const { movements } = copy;
  await page.getByRole('radio', { name: entry.type, exact: true }).click();
  // His only project is his home project, so the project select has already chosen it.
  await page.getByLabel(movements.picker.label, { exact: true }).fill(code);
  await page.getByRole('listbox', { name: movements.picker.results }).getByRole('option', { name: code }).click();
  await expect(page.getByText(interpolate(movements.entry.available, { qty: qtyUnit(entry.available, 'm3') }))).toBeVisible();
  await page.getByLabel(new RegExp(`^${movements.entry.qty}`)).fill(entry.qty);
  const created = page.waitForResponse(
    (r) => /\/api\/movements\/(receipt|issue)$/.test(r.url()) && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: movements.entry.submit, exact: true }).click();
  expect((await created).status()).toBe(201);
  await expect(page.getByText(movements.entry.saved)).toBeVisible();
  await expectNoSidewaysScroll(page, `the ${entry.type} confirmation`);
  await page.getByRole('button', { name: movements.entry.confirm.recordAnother, exact: true }).click();
  await expect(page.getByLabel(movements.picker.label, { exact: true })).toBeFocused();
}

for (const lang of ['en', 'ar'] as const) {
  const copy = COPY[lang];
  const { auth, catalog, common, movements } = copy;

  test.describe(`a storekeeper on a phone, in ${lang}`, () => {
    // test.use, not browser.newContext({ storageState }): a context of one's own drops the project's phone options.
    test.use({
      storageState: { cookies: [], origins: [{ origin: 'http://localhost:5173', localStorage: [{ name: 'raseed.locale', value: lang }] }] },
    });

    let seeded: SeededScreens;
    test.beforeAll(async ({ browserName: _browserName }, testInfo) => {
      testInfo.setTimeout(120_000);
      seeded = await seedScreens(lang, 'mobile');
    });

    test('records a receipt and an issue from the bottom bar and reads the balance on the card', async ({ page }) => {
      test.slow();
      const bottomNav = page.getByRole('navigation', { name: common.nav.bottomLabel, exact: true });

      await test.step('signs in to Record, with the bottom bar and no sidebar', async () => {
        await page.goto('/login');
        await page.getByLabel(auth.login.identifier, { exact: true }).fill(seeded.storekeeper.email);
        await page.getByLabel(auth.login.password, { exact: true }).fill(seeded.storekeeper.password);
        await page.getByRole('button', { name: auth.login.submit }).click();
        // D-100: a storekeeper lands on Record.
        await expect(page.getByRole('heading', { level: 1, name: movements.entry.title })).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        await expect(bottomNav).toBeVisible();
        // The sidebar is always mounted (Sidebar.tsx) and hidden below lg by CSS: present, not shown.
        await expect(page.locator('aside')).toHaveCount(1);
        await expect(page.locator('aside')).toBeHidden();
        await expectNoSidewaysScroll(page, 'Record after sign-in');
      });

      await test.step('opens movement entry from the bottom bar', async () => {
        await bottomNav.getByRole('link', { name: common.nav.items, exact: true }).click();
        await expect(page.getByRole('table', { name: catalog.listLabel })).toBeVisible();
        await expectNoSidewaysScroll(page, 'the item list');
        await bottomNav.getByRole('link', { name: common.nav.movements, exact: true }).click();
        await expect(page.getByRole('heading', { level: 1, name: movements.entry.title })).toBeVisible();
        await expectNoSidewaysScroll(page, 'the movement entry screen');
      });

      await test.step('receives 10 and issues 4 of item2', async () => {
        await enterMovement(page, copy, seeded.item2.code, { type: movements.types.RECEIPT, qty: '10', available: '35' });
        await enterMovement(page, copy, seeded.item2.code, { type: movements.types.ISSUE, qty: '4', available: '45' });
      });

      await test.step('the card reads 41, in its figures and in the newest ledger card', async () => {
        await bottomNav.getByRole('link', { name: common.nav.items, exact: true }).click();
        await page.getByRole('link', { name: interpolate(catalog.cardLabel, { code: seeded.item2.code }), exact: true }).click();
        await expect(page.getByTestId('balance-qty')).toHaveText('41');
        // Below sm the ledger rows are cards and the header row is display:none, so the cell's own label names it.
        const newestBalance = page.getByTestId('running-qty').first();
        await expect(newestBalance).toBeVisible();
        await expect(newestBalance).toHaveAttribute('data-label', interpolate(common.table.cellLabel, { label: movements.card.runningQty }));
        await expect(newestBalance).toHaveText('41');
        await expectNoSidewaysScroll(page, 'the item card');
      });

      // M26: how a phone storekeeper reaches the help centre: the menu button, the drawer's Help & support, then the
      // dialog's "Help centre" link. The help page is its own screen (no shell), so the way back is its "Back to home".
      await test.step('opens the help centre from Help & support, reads an article and goes back', async () => {
        await page.getByRole('button', { name: common.nav.open, exact: true }).click();
        await page.getByRole('dialog', { name: common.nav.label, exact: true }).getByRole('button', { name: common.support.open, exact: true }).click();
        const support = page.getByRole('dialog', { name: common.support.title, exact: true });
        await expect(support).toBeVisible();
        await support.getByRole('link', { name: common.support.helpCentre, exact: true }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByRole('heading', { level: 1, name: common.help.title, exact: true })).toBeVisible();
        await expectNoSidewaysScroll(page, 'the help centre');
        const title = helpArticleTitle(lang, 'offline');
        await page.getByRole('list', { name: common.help.articles, exact: true }).getByRole('link', { name: title, exact: true }).click();
        await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
        await expectNoSidewaysScroll(page, 'the help article');
        await page.getByRole('link', { name: common.nav.backHome, exact: true }).click();
        await expect(page.getByRole('heading', { level: 1, name: movements.entry.title })).toBeVisible();
        await expect(bottomNav).toBeVisible();
        await expectNoSidewaysScroll(page, 'Record after the help centre');
      });
    });
  });
}
