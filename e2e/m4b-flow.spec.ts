import { request, type APIRequestContext, type Download, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import ExcelJS from 'exceljs';
import { readFile, writeFile } from 'node:fs/promises';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCatalog from '../apps/web/src/locales/ar/catalog.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arGuide from '../apps/web/src/locales/ar/guide.json' with { type: 'json' };
import arImports from '../apps/web/src/locales/ar/imports.json' with { type: 'json' };
import { IMPORT_TEMPLATES } from '../packages/shared/src/imports/templates.ts';
import { settleTemporaryPassword } from './temporary-password.ts';

// M4b's flow end to end, in Arabic, against the built bundle (playwright.config.ts): the stores
// manager opens the import centre, picks Items and downloads the template; fills it with two items,
// one with a minimum quantity typed "1.200,5" (a decimal comma, which the import refuses rather than
// read as 1.2; Review Focus 3), uploads it and sees the issue in Arabic; downloads the issue report;
// uploads the corrected file, confirms, and sees the summary; finds the item in the catalog; and
// opens the guide, which has six steps.
//
// The Items template has no date column, so the bad row is a bad number, not a bad date: the same
// path (a cell the template refuses, shown in the preview and the report), on the kind the catalog
// check needs.
//
// The company, its project and the stores manager are seeded through the API; everything the stores
// manager does is done through the screens. The workbooks are the downloaded template itself with
// rows added, as a user would fill it. No ADMIN connection.

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const PROJECT = 'SITE IMPORT';
const CATEGORY = 'دهانات';
const ITEMS = [
  { code: 'PNT-001', nameAr: 'دهان أبيض 18 لتر', unit: 'علبة', minQty: '5' },
  { code: 'PNT-002', nameAr: 'دهان أساس 4 لتر', unit: 'علبة', minQty: '1.200,5' },
] as const;
const FIXED_MIN_QTY = '1,200.5';

interface Credentials { email: string; password: string }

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

/** A company with one project and a stores manager, in Arabic. */
async function seed(): Promise<Credentials> {
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const founderEmail = `e2e-${stamp}-m4b@example.com`;
    await json(
      await api.post('/auth/signup', {
        data: { companyName: 'Import Contractors', name: 'M4b Founder', email: founderEmail, password: PASSWORD, locale: 'ar' },
      }),
      201,
    );
    const founder = { email: founderEmail, password: PASSWORD };
    let auth = await bearer(api, founder, `e2e-founder-${stamp}`);
    const projectId = (await json<{ id: string }>(await api.post('/projects', { headers: auth, data: { name: PROJECT } }), 201)).id;
    // The first project becomes the founder's home project, so the token's claim is stale until a new login.
    auth = await bearer(api, founder, `e2e-founder-${stamp}`);
    const email = `e2e-${stamp}-stores@example.com`;
    const created = await json<{ temporaryPassword: string }>(
      await api.post('/users', { headers: auth, data: { name: 'M4b stores', email, role: 'STORES_MANAGER', homeProjectId: projectId } }),
      201,
    );
    // M8: the temporary password must change before the API admits anything else.
    return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-settle-${stamp}`) };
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
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

/**
 * The downloaded template with the two items added below its example row. The columns are found by
 * the header's English half, so the order of the template is not assumed.
 */
async function filled(template: Buffer, minQtyOfSecond: string, path: string): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(template as unknown as ArrayBuffer);
  const sheet = wb.worksheets[0]!;
  const columnOf = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, n) => {
    const english = String(cell.value).split(' / ')[1]?.replace(/\s*\*$/, '');
    if (english) columnOf.set(english, n);
  });
  const set = (row: ExcelJS.Row, header: string, value: string) => {
    const n = columnOf.get(header);
    if (n === undefined) throw new Error(`the template has no column "${header}"`);
    row.getCell(n).value = value;
  };
  ITEMS.forEach((item, index) => {
    const row = sheet.getRow(3 + index);
    set(row, 'Item code', item.code);
    set(row, 'Name (Arabic)', item.nameAr);
    set(row, 'Category', CATEGORY);
    set(row, 'Unit', item.unit);
    set(row, 'Minimum quantity', index === 1 ? minQtyOfSecond : item.minQty);
    row.commit();
  });
  await writeFile(path, Buffer.from(await wb.xlsx.writeBuffer()));
  return path;
}

test.describe.serial('M4b: the import centre and its guide, in Arabic', () => {
  let storesManager: Credentials;

  test.beforeAll(async () => {
    storesManager = await seed();
  });

  test('the stores manager imports items through a refused file, its report and a fixed file, then reads the guide', async ({ page }) => {
    test.slow();
    let template: Buffer;

    await test.step('opens Import, picks Items and downloads the template', async () => {
      await signIn(page, storesManager);
      await page.getByRole('link', { name: arCommon.nav.imports, exact: true }).click();
      await expect(page.getByRole('heading', { name: arImports.title, exact: true })).toBeVisible();
      await page.getByLabel(arImports.kind, { exact: true }).selectOption({ label: arImports.kinds.ITEMS });
      const file = await download(page, () => page.getByRole('button', { name: arImports.downloadTemplate, exact: true }).click());
      expect(file.name).toBe('import-items.xlsx');
      expect(file.bytes.subarray(0, 2).toString('latin1')).toBe('PK');
      template = file.bytes;
    });

    await test.step('uploads a file with one bad row and sees the issue in Arabic', async () => {
      const path = await filled(template, ITEMS[1].minQty, test.info().outputPath('items-bad.xlsx'));
      await page.getByLabel(arImports.file, { exact: true }).setInputFiles(path);
      const uploaded = page.waitForResponse((r) => /\/api\/imports$/.test(r.url()) && r.request().method() === 'POST');
      await page.getByRole('button', { name: arImports.upload, exact: true }).click();
      expect((await uploaded).status()).toBe(201);

      await expect(page.getByRole('heading', { name: arImports.preview.title.replace('{{file}}', 'items-bad.xlsx') })).toBeVisible();
      await expect(page.getByTestId('count-rows')).toHaveText('2');
      await expect(page.getByTestId('count-errors')).toHaveText('1');
      await expect(page.getByText(arImports.preview.hasErrors)).toBeVisible();
      const bad = page.locator('tr[data-severity="ERROR"]');
      await expect(bad).toHaveCount(1);
      // Row 4 of the sheet: header, example, then the two items.
      const minQtyLabel = IMPORT_TEMPLATES.ITEMS.columns.find((c) => c.key === 'minQty')!.labelAr;
      await expect(bad.getByRole('cell')).toHaveText([arImports.preview.error, '4', minQtyLabel, arImports.issues.INVALID_NUMBER, ITEMS[1].minQty]);
      await expect(page.getByRole('button', { name: arImports.preview.confirm, exact: true })).toBeDisabled();
    });

    await test.step('downloads the issue report', async () => {
      const report = await download(page, () => page.getByRole('button', { name: arImports.preview.downloadIssues, exact: true }).click());
      expect(report.name).toMatch(/^import-issues-items-\d{4}-\d{2}-\d{2}\.xlsx$/);
      expect(report.bytes.subarray(0, 2).toString('latin1')).toBe('PK');
    });

    await test.step('uploads the fixed file, confirms and sees the summary', async () => {
      const path = await filled(template, FIXED_MIN_QTY, test.info().outputPath('items-fixed.xlsx'));
      await page.getByLabel(arImports.file, { exact: true }).setInputFiles(path);
      await page.getByRole('button', { name: arImports.upload, exact: true }).click();
      await expect(page.getByRole('heading', { name: arImports.preview.title.replace('{{file}}', 'items-fixed.xlsx') })).toBeVisible();
      await expect(page.getByTestId('count-errors')).toHaveText('0');
      // The category is new, so it is created at commit: a warning, not an error.
      await expect(page.locator('tr[data-severity="WARNING"]').getByRole('cell').nth(3)).toHaveText(arImports.issues.NEW_CATEGORY);

      const committed = page.waitForResponse((r) => /\/api\/imports\/[^/]+\/commit$/.test(r.url()));
      await page.getByRole('button', { name: arImports.preview.confirm, exact: true }).click();
      expect((await committed).status()).toBe(200);
      const summary = page.getByRole('status').filter({ hasText: arImports.preview.committed });
      await expect(summary).toBeVisible();
      await expect(summary.getByRole('listitem')).toHaveText([
        arImports.summary.items.replace('{{n}}', '2'),
        arImports.summary.categories.replace('{{n}}', '1'),
      ]);
      await expect(page.getByRole('button', { name: arImports.preview.confirm, exact: true })).toHaveCount(0);
    });

    await test.step('finds the imported item in the catalog', async () => {
      await page.getByRole('link', { name: arCommon.nav.items, exact: true }).click();
      await page.getByLabel(arCatalog.searchLabel, { exact: true }).fill(ITEMS[1].code);
      const rows = page.getByRole('table', { name: arCatalog.listLabel }).getByRole('row').filter({ hasNot: page.getByRole('columnheader') });
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText(ITEMS[1].code);
      await expect(rows).toContainText(ITEMS[1].nameAr);
    });

    await test.step('opens the guide and sees six steps', async () => {
      await page.getByRole('link', { name: arCommon.nav.imports, exact: true }).click();
      await page.getByRole('link', { name: arImports.guideLink, exact: true }).click();
      await expect(page.getByRole('heading', { name: arGuide.title, exact: true })).toBeVisible();
      const steps = page.getByRole('list', { name: arGuide.stepsLabel, exact: true }).locator(':scope > li');
      await expect(steps).toHaveCount(6);
      await expect(steps.getByRole('heading', { level: 2 })).toHaveText(['1', '2', '3', '4', '5', '6'].map((n) => arGuide.steps[n as '1'].title));
    });
  });
});
