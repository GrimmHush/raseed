import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { press, tabTo, tally } from './helpers/keyboard-focus.ts';
import { seedScreens, type SeededScreens } from './helpers/seed-screens.ts';
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import enReports from '../apps/web/src/locales/en/reports.json' with { type: 'json' };
import arReports from '../apps/web/src/locales/ar/reports.json' with { type: 'json' };
import enTransfers from '../apps/web/src/locales/en/transfers.json' with { type: 'json' };
import arTransfers from '../apps/web/src/locales/ar/transfers.json' with { type: 'json' };

// M12 Task 13 (checklist 02 "keyboard-only script"): the stores manager's working day with the keyboard alone, in
// English and Arabic. Sign in, record an issue, open the transfer in transit and confirm its receipt, then run a
// report. Nothing is clicked, filled or selected through Playwright's pointer or form helpers: after the one
// page.goto('/login') every step is keyboard.press or keyboard.type, and the locators below only read the page.
//
// Focus must be visible at every stop: helpers/keyboard-focus.ts says what counts. Every other screen is walked by
// keyboard-routes.spec.ts.

const ORIGIN = 'http://localhost:5173';
const DESKTOP = { width: 1280, height: 720 };

const COPY = {
  en: { auth: enAuth, common: enCommon, movements: enMovements, reports: enReports, transfers: enTransfers },
  ar: { auth: arAuth, common: arCommon, movements: arMovements, reports: arReports, transfers: arTransfers },
} as const;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{{${key}}}`, value), template);

/** The selected option's text of a focused native select. */
const selectedText = (select: Locator) => select.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? '');

for (const lang of ['en', 'ar'] as const) {
  const { auth, common, movements, reports, transfers } = COPY[lang];

  test.describe(`keyboard only, in ${lang}`, () => {
    test('sign in, record an issue, receive the transfer, run a report', async ({ browser }) => {
      // Seeding, and a day's work in two languages through a key at a time.
      test.slow();
      Object.assign(tally, { outline: 0, ring: 0, nativePicker: 0 });
      const seeded: SeededScreens = await seedScreens(lang, 'kbd');
      const context = await browser.newContext({
        baseURL: ORIGIN,
        viewport: DESKTOP,
        storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: 'raseed.locale', value: lang }] }] },
      });
      const page = await context.newPage();
      const forward = lang === 'ar' ? 'ArrowLeft' : 'ArrowRight';
      const nav = page.getByRole('navigation', { name: common.nav.label });

      // ---- Sign in ---------------------------------------------------------------------------------------------------
      await page.goto('/login');
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      const identifier = page.getByLabel(auth.login.identifier, { exact: true });
      await tabTo(page, identifier, 'sign in: the identifier');
      await page.keyboard.type(seeded.storesManager.email);
      await tabTo(page, page.getByLabel(auth.login.password, { exact: true }), 'sign in: the password');
      await page.keyboard.type(seeded.storesManager.password);
      await tabTo(page, page.getByRole('button', { name: auth.login.submit, exact: true }), 'sign in: the button');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1, name: common.dashboard.title })).toBeVisible();

      // ---- Record an issue -------------------------------------------------------------------------------------------
      // The sidebar comes before the screen in the tab order: back from the dashboard's heading to the nav link.
      await tabTo(page, nav.getByRole('link', { name: new RegExp(`^${escape(common.nav.movements)}`) }), 'record: the nav link', 'backward');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1, name: movements.entry.title })).toBeFocused();

      const types = page.getByRole('radiogroup', { name: movements.entry.type, exact: true });
      // One tab stop for the group (roving tabindex): it lands on the checked type.
      await tabTo(page, types.getByRole('radio', { checked: true }), 'record: the movement type');
      const issue = types.getByRole('radio', { name: movements.types.ISSUE, exact: true });
      // The arrow that moves forward follows the reading direction: Left in Arabic.
      for (let i = 0; i < 6 && (await issue.getAttribute('aria-checked')) !== 'true'; i += 1) {
        await press(page, forward, 'record: the movement type');
      }
      await expect(issue).toHaveAttribute('aria-checked', 'true');
      await expect(issue).toBeFocused();

      // Two projects: the select starts on its placeholder. Arrow keys change a closed select.
      const project = page.getByLabel(movements.entry.project, { exact: true });
      await tabTo(page, project, 'record: the project');
      for (let i = 0; i < 4 && (await selectedText(project)) !== seeded.projectA.name; i += 1) {
        await press(page, 'ArrowDown', 'record: the project');
      }
      expect(await selectedText(project)).toBe(seeded.projectA.name);

      const picker = page.getByRole('combobox', { name: movements.picker.label });
      await tabTo(page, picker, 'record: the item picker');
      await page.keyboard.type(seeded.item.code);
      const option = page.getByRole('listbox', { name: movements.picker.results }).getByRole('option', { name: new RegExp(escape(seeded.item.code)) });
      await expect(option.first()).toBeVisible();
      for (let i = 0; i < 5 && (await option.first().getAttribute('aria-selected')) !== 'true'; i += 1) {
        await press(page, 'ArrowDown', 'record: the picker results');
      }
      await expect(option.first()).toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('Enter');

      const qty = page.getByLabel(new RegExp(`^${escape(movements.entry.qty)}`));
      // On an issue, picking an item leads to where it is used (D-240).
      await expect(page.getByLabel(movements.entry.tags.block, { exact: true })).toBeFocused();
      await tabTo(page, qty, 'record: the quantity');
      await page.keyboard.type('1');
      const created = page.waitForResponse((r) => /\/api\/movements\/issue$/.test(r.url()) && r.request().method() === 'POST');
      await tabTo(page, page.getByRole('button', { name: movements.entry.submit, exact: true }), 'record: the submit button');
      await page.keyboard.press('Enter');
      expect((await created).status()).toBe(201);
      await expect(page.getByText(movements.entry.saved)).toBeVisible();
      await expect(page.getByRole('button', { name: movements.entry.confirm.recordAnother, exact: true })).toBeVisible();

      // ---- Open the transfer and confirm its receipt -----------------------------------------------------------------
      await tabTo(page, nav.getByRole('link', { name: new RegExp(`^${escape(common.nav.transfers)}`) }), 'transfer: the nav link', 'backward');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1, name: transfers.title })).toBeFocused();
      const route = fill(transfers.list.route, { from: seeded.projectA.name, to: seeded.projectB.name });
      const row = page.getByRole('link').filter({ hasText: seeded.projectB.name }).filter({ hasText: seeded.projectA.name });
      await expect(row, `the list shows "${route}"`).toHaveCount(1);
      await tabTo(page, row, 'transfer: the row');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/transfers/${seeded.transferId}$`));
      await expect(page.getByRole('heading', { level: 1, name: transfers.detail.title })).toBeFocused();
      const received = page.waitForResponse((r) => /\/api\/transfers\/[0-9a-f-]+\/receive$/.test(r.url()) && r.request().method() === 'POST');
      await tabTo(page, page.getByRole('button', { name: transfers.receive.confirm, exact: true }), 'transfer: Confirm receipt');
      await page.keyboard.press('Enter');
      expect((await received).ok()).toBe(true);
      await expect(page.getByText(transfers.receive.done)).toBeVisible();

      // ---- Run a report ----------------------------------------------------------------------------------------------
      await tabTo(page, nav.getByRole('link', { name: new RegExp(`^${escape(common.nav.reports)}`) }), 'report: the nav link', 'backward');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1, name: reports.title })).toBeFocused();
      const picked = page.getByLabel(reports.picker, { exact: true });
      await tabTo(page, picked, 'report: the report picker');
      const before = await selectedText(picked);
      await press(page, 'ArrowDown', 'report: the report picker');
      // The select is controlled by the URL (?report=), so the new choice shows once the route has re-rendered.
      await expect(page).toHaveURL(/[?&]report=/);
      await expect.poll(() => selectedText(picked), { message: 'ArrowDown chose another report' }).not.toBe(before);
      expect(Object.values(reports.names)).toContain(await selectedText(picked));
      // Its result, as a focusable "Table: <title>" region (TableWrap), reached from the picker.
      const table = page.getByRole('region', { name: new RegExp(`^${escape(fill(common.tableRegion, { name: '' }))}`) });
      await expect(table.first()).toBeVisible();
      await tabTo(page, table.first(), 'report: the result table');

      test.info().annotations.push({
        type: 'focus stops checked',
        description: `${tally.outline + tally.ring + tally.nativePicker}: outline ${tally.outline}, ring ${tally.ring}, native date picker button ${tally.nativePicker}`,
      });

      await context.close();
    });
  });
}
