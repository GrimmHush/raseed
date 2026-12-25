import { request, type APIRequestContext, type Download, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { readFile } from 'node:fs/promises';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arReports from '../apps/web/src/locales/ar/reports.json' with { type: 'json' };
import { settleTemporaryPassword } from './temporary-password.ts';
import { qtyUnit } from './helpers/qty-unit.ts';

// M3b's flow end to end, in Arabic, against the built bundle (playwright.config.ts): MANAGEMENT
// opens the dashboard (the stock value tile and the most-requested chart), runs the stock on hand
// report, downloads it as PDF and as Excel, then opens the item card and downloads its PDF. Every
// user-visible string is read from the catalogue the app renders from, as in the M1-M3a specs.
//
// The company, its project, its users, its item, the opening stock and one issue are seeded through
// the API in beforeAll; everything the founder then does is done through the screens. The PDFs are
// printed by Chromium inside the API process Playwright starts (D-033), so this spec is also the
// only browser-level proof that the API's Chromium is installed where the suite runs.
//
// Like m3a-flow.spec.ts it needs no ADMIN connection: one project fits BASIC and nothing is aged.

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const PROJECT = 'SITE REPORTS';
const ITEM_CODE = 'CEM-50';
const ITEM_NAME_AR = 'أسمنت 50 كجم';
const UNIT = 'bag';
/** 100 bags at 20, then 10 issued: 90 on hand at an average of 20. */
const ON_HAND = '90';
const ISSUED = '10';
const STOCK_VALUE = 1800;
/** The company day in an export filename (D-033); the day itself is the server's, in the company zone. */
const DAY = String.raw`\d{4}-\d{2}-\d{2}`;

/** The same Intl call `formatMoney` makes for Arabic: Western digits, thousands separators (section 12). */
const arMoney = (value: number): string =>
  new Intl.NumberFormat('ar-u-nu-latn', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true }).format(value);

interface Credentials { email: string; password: string }
interface Seeded { projectId: string; itemId: string; founder: Credentials }

async function json<T>(response: Awaited<ReturnType<APIRequestContext['post']>>, status: number): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return (await response.json()) as T;
}

async function bearer(api: APIRequestContext, who: Credentials, deviceId: string): Promise<{ authorization: string }> {
  const login = await json<{ accessToken: string }>(
    await api.post('/auth/login', { data: { identifier: who.email, password: who.password, deviceId } }),
    200,
  );
  return { authorization: `Bearer ${login.accessToken}` };
}

/** The company, one project, a storekeeper and a stores manager, one priced item, 100 in stock and an issue of 10. */
async function seed(): Promise<Seeded> {
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const founderEmail = `e2e-${stamp}-m3b@example.com`;
    await json(
      await api.post('/auth/signup', {
        data: { companyName: 'Report Contractors', name: 'M3b Founder', email: founderEmail, password: PASSWORD, locale: 'ar' },
      }),
      201,
    );
    const founderCredentials = { email: founderEmail, password: PASSWORD };
    const founderLogin = () => bearer(api, founderCredentials, `e2e-founder-${stamp}`);
    let founder = await founderLogin();

    const projectId = (await json<{ id: string }>(await api.post('/projects', { headers: founder, data: { name: PROJECT } }), 201)).id;
    founder = await founderLogin();
    // The storekeeper prices her own receipt, so the stock carries no pending price and no report is provisional.
    await json(await api.patch(`/projects/${projectId}`, { headers: founder, data: { storekeeperCanEnterPrices: true } }), 200);

    const user = async (slug: string, role: string): Promise<Credentials> => {
      const email = `e2e-${stamp}-${slug}@example.com`;
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', { headers: founder, data: { name: `M3b ${slug}`, email, role, homeProjectId: projectId } }),
        201,
      );
      // M8: the temporary password must change before the API admits anything else.
      return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-settle-${stamp}-${slug}`) };
    };
    const storekeeper = await user('sk', 'STOREKEEPER');
    const storesManager = await user('stores', 'STORES_MANAGER');

    const manager = await bearer(api, storesManager, `e2e-seed-sm-${stamp}`);
    const category = await json<{ id: string }>(
      await api.post('/catalog/categories', { headers: manager, data: { nameEn: 'Cement', nameAr: 'أسمنت' } }),
      201,
    );
    const item = await json<{ id: string }>(
      await api.post('/catalog/items', {
        headers: manager,
        data: { code: ITEM_CODE, nameEn: 'Cement 50kg', nameAr: ITEM_NAME_AR, categoryId: category.id, unit: UNIT },
      }),
      201,
    );

    const keeper = await bearer(api, storekeeper, `e2e-seed-sk-${stamp}`);
    const hourAgo = Date.now() - 60 * 60 * 1000;
    await json(
      await api.post('/movements/receipt', {
        headers: keeper,
        data: { projectId, itemId: item.id, qty: '100', unitPrice: '20', occurredAt: new Date(hourAgo).toISOString() },
      }),
      201,
    );
    // Inside the dashboard's 30-day mover window (D-034), so the item heads the most-requested chart.
    await json(
      await api.post('/movements/issue', {
        headers: keeper,
        data: { projectId, itemId: item.id, qty: ISSUED, occurredAt: new Date(hourAgo + 10 * 60 * 1000).toISOString() },
      }),
      201,
    );
    return { projectId, itemId: item.id, founder: founderCredentials };
  } finally {
    await api.dispose();
  }
}

async function signIn(page: Page, who: Credentials): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(arAuth.login.identifier, { exact: true }).fill(who.email);
  await page.getByLabel(arAuth.login.password, { exact: true }).fill(who.password);
  await page.getByRole('button', { name: arAuth.login.submit }).click();
  await expect(page.getByRole('heading', { name: arCommon.dashboard.title })).toBeVisible();
}

/** Clicks a download button and returns the saved file's server name and bytes. */
async function download(page: Page, click: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const started: Promise<Download> = page.waitForEvent('download');
  await click();
  const file = await started;
  expect(await file.failure()).toBeNull();
  const path = await file.path();
  return { name: file.suggestedFilename(), bytes: await readFile(path) };
}

test.describe.serial('M3b: dashboard, stock on hand report and exports, in Arabic', () => {
  let seeded: Seeded;

  test.beforeAll(async () => {
    seeded = await seed();
  });

  test('management sees the dashboard, runs stock on hand, and downloads its PDF and Excel and the item card PDF', async ({ page }) => {
    test.slow();

    await test.step('the dashboard shows the stock value tile and the most-requested chart', async () => {
      const dashboard = page.waitForResponse((r) => /\/api\/dashboard$/.test(r.url()) && r.request().method() === 'GET');
      await signIn(page, seeded.founder);
      expect((await dashboard).status()).toBe(200);
      // A tile is its label and its figure in one box.
      const tile = page.getByText(arCommon.dashboard.stockValue, { exact: true }).locator('xpath=..');
      await expect(tile).toContainText(arMoney(STOCK_VALUE));
      await expect(page.getByTestId('provisional-badge')).toHaveCount(0);

      const top = page.locator('section').filter({ has: page.getByRole('heading', { name: arCommon.dashboard.topMovers, exact: true }) });
      // The chart is a table: the item is the row header, the issued figure its cell (the bar is aria-hidden).
      const moverRow = top.getByRole('row').filter({ has: page.getByRole('rowheader', { name: ITEM_NAME_AR, exact: true }) });
      await expect(moverRow.getByRole('cell')).toHaveText(qtyUnit(ISSUED, UNIT));
      await expect(top.getByTestId('bar')).toHaveCount(1);
    });

    await test.step('the stock on hand report shows the item row and the total', async () => {
      await page.getByRole('navigation', { name: arCommon.nav.label }).getByRole('link', { name: arCommon.nav.reports, exact: true }).click();
      await expect(page.getByRole('heading', { name: arReports.title, exact: true })).toBeVisible();
      await page.getByLabel(arReports.picker, { exact: true }).selectOption({ label: arReports.names.STOCK_ON_HAND });
      // MANAGEMENT may ask consolidated (D-031); the default is every project.
      await expect(page.getByLabel(arReports.project, { exact: true })).toHaveValue('');

      const report = page.getByRole('region', { name: arReports.names.STOCK_ON_HAND, exact: true });
      await expect(report).toBeVisible();
      const row = report.getByRole('row').filter({ hasText: ITEM_CODE });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(ITEM_NAME_AR);
      await expect(row).toContainText(ON_HAND);
      await expect(report.getByTestId('totals-row')).toContainText(arReports.total);
      await expect(report.getByTestId('totals-row')).toContainText(arMoney(STOCK_VALUE));
    });

    await test.step('the report downloads as PDF and as Excel under the server names', async () => {
      const report = page.getByRole('region', { name: arReports.names.STOCK_ON_HAND, exact: true });

      const pdf = await download(page, () => report.getByRole('button', { name: arReports.pdf, exact: true }).click());
      expect(pdf.name).toMatch(new RegExp(`^stock-on-hand_${DAY}\\.pdf$`));
      expect(pdf.bytes.length).toBeGreaterThan(1000);
      expect(pdf.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

      const xlsx = await download(page, () => report.getByRole('button', { name: arReports.excel, exact: true }).click());
      expect(xlsx.name).toMatch(new RegExp(`^stock-on-hand_${DAY}\\.xlsx$`));
      expect(xlsx.bytes.length).toBeGreaterThan(1000);
      // An .xlsx is a zip archive.
      expect(xlsx.bytes.subarray(0, 2).toString('latin1')).toBe('PK');

      // One company day names both files.
      expect(pdf.name.replace(/\.pdf$/, '')).toBe(xlsx.name.replace(/\.xlsx$/, ''));
      await expect(report.getByRole('alert')).toHaveCount(0);
    });

    await test.step('the item card downloads as PDF', async () => {
      await page.goto(`/items/${seeded.itemId}/card`);
      await expect(page.getByTestId('balance-qty')).toHaveText(ON_HAND);
      const card = await download(page, () => page.getByRole('button', { name: arMovements.card.pdf, exact: true }).click());
      expect(card.name).toMatch(new RegExp(`^item-card-${ITEM_CODE}_${DAY}\\.pdf$`));
      expect(card.bytes.length).toBeGreaterThan(1000);
      expect(card.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });
  });
});
