import { request, type APIRequestContext, type Download, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { homeHeading } from './helpers/home.ts';
import { readFile } from 'node:fs/promises';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arReports from '../apps/web/src/locales/ar/reports.json' with { type: 'json' };
import arSettings from '../apps/web/src/locales/ar/settings.json' with { type: 'json' };
import { settleTemporaryPassword } from './temporary-password.ts';

// M4a's flow end to end, in Arabic, against the built bundle (playwright.config.ts): MANAGEMENT
// defines an item field "brand" and a required movement field "gate" (A or B) and hides the
// apartment on issues; the stores manager sets the brand on an item, which the item card shows; the
// storekeeper's issue entry has no apartment, has the supervisor, and refuses a save without the
// gate; MANAGEMENT then downloads the assets register as PDF and Excel. Every user-visible string is
// read from the catalogue the app renders from, as in the earlier specs.
//
// The company, its project, its users, its item, the opening stock and one asset are seeded through
// the API in beforeAll; the custom fields and the hidden field are set through the screens. Like
// m3b-flow.spec.ts it needs no ADMIN connection, and its PDF is printed by the API's Chromium.

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const PROJECT = 'SITE FIELDS';
const ITEM_CODE = 'BLT-12';
const ITEM_NAME_AR = 'مسمار 12 مم';
const ASSET_NAME = 'Scaffold set';
const BRAND_LABEL_AR = 'العلامة التجارية';
const BRAND = 'Hilti';
const GATE_LABEL_AR = 'البوابة';
const DAY = String.raw`\d{4}-\d{2}-\d{2}`;

interface Credentials { email: string; password: string }
interface Seeded { projectId: string; itemId: string; founder: Credentials; storekeeper: Credentials; storesManager: Credentials }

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

/** The company, one project, a storekeeper and a stores manager, one item with 50 in stock, and one asset. */
async function seed(): Promise<Seeded> {
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const founderEmail = `e2e-${stamp}-m4a@example.com`;
    await json(
      await api.post('/auth/signup', {
        data: { companyName: 'Fields Contractors', name: 'M4a Founder', email: founderEmail, password: PASSWORD, locale: 'ar' },
      }),
      201,
    );
    const founder = { email: founderEmail, password: PASSWORD };
    const founderLogin = () => bearer(api, founder, `e2e-founder-${stamp}`);
    let auth = await founderLogin();

    const projectId = (await json<{ id: string }>(await api.post('/projects', { headers: auth, data: { name: PROJECT } }), 201)).id;
    auth = await founderLogin();
    await json(await api.patch(`/projects/${projectId}`, { headers: auth, data: { storekeeperCanEnterPrices: true } }), 200);

    const user = async (slug: string, role: string): Promise<Credentials> => {
      const email = `e2e-${stamp}-${slug}@example.com`;
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', { headers: auth, data: { name: `M4a ${slug}`, email, role, homeProjectId: projectId } }),
        201,
      );
      // M8: the temporary password must change before the API admits anything else.
      return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-settle-${stamp}-${slug}`) };
    };
    const storekeeper = await user('sk', 'STOREKEEPER');
    const storesManager = await user('stores', 'STORES_MANAGER');

    const manager = await bearer(api, storesManager, `e2e-seed-sm-${stamp}`);
    const category = await json<{ id: string }>(
      await api.post('/catalog/categories', { headers: manager, data: { nameEn: 'Fasteners', nameAr: 'مثبتات' } }),
      201,
    );
    const item = await json<{ id: string }>(
      await api.post('/catalog/items', {
        headers: manager,
        data: { code: ITEM_CODE, nameEn: 'Bolt 12mm', nameAr: ITEM_NAME_AR, categoryId: category.id, unit: 'pc' },
      }),
      201,
    );
    await json(await api.post('/assets', { headers: manager, data: { name: ASSET_NAME, unitPrice: '1500', totalQty: 5 } }), 201);

    const keeper = await bearer(api, storekeeper, `e2e-seed-sk-${stamp}`);
    await json(
      await api.post('/movements/receipt', {
        headers: keeper,
        data: { projectId, itemId: item.id, qty: '50', unitPrice: '4', occurredAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() },
      }),
      201,
    );
    return { projectId, itemId: item.id, founder, storekeeper, storesManager };
  } finally {
    await api.dispose();
  }
}

async function signIn(page: Page, who: Credentials): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(arAuth.login.identifier, { exact: true }).fill(who.email);
  await page.getByLabel(arAuth.login.password, { exact: true }).fill(who.password);
  await page.getByRole('button', { name: arAuth.login.submit }).click();
  // D-100: each role's own home (a storekeeper's is Record).
  await expect(homeHeading(page)).toBeVisible();
}

async function signOut(page: Page): Promise<void> {
  await page.getByTestId('account-menu').click();
  await page.getByRole('button', { name: arCommon.nav.logout }).click();
  await expect(page.getByLabel(arAuth.login.identifier, { exact: true })).toBeVisible();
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

test.describe.serial('M4a: custom fields, a hidden field and the assets report, in Arabic', () => {
  let seeded: Seeded;

  test.beforeAll(async () => {
    seeded = await seed();
  });

  test('fields are defined and hidden by management, used by the stores manager and storekeeper, and the assets report downloads', async ({ page }) => {
    test.slow();
    const cf = arSettings.customFields;

    await test.step('management defines the item field brand and the required movement field gate', async () => {
      await signIn(page, seeded.founder);
      await page.getByRole('link', { name: arCommon.nav.customFields, exact: true }).click();
      await expect(page.getByRole('heading', { name: cf.title, exact: true })).toBeVisible();

      const create = async (entity: 'ITEM' | 'MOVEMENT', fill: (dialog: ReturnType<Page['getByRole']>) => Promise<void>) => {
        await page.getByRole('button', { name: cf.addTo.replace('{{entity}}', cf.entities[entity]), exact: true }).click();
        const dialog = page.getByRole('dialog', { name: cf.form.createTitle });
        await fill(dialog);
        const created = page.waitForResponse((r) => /\/api\/custom-fields$/.test(r.url()) && r.request().method() === 'POST');
        await dialog.getByRole('button', { name: cf.form.save, exact: true }).click();
        expect((await created).status()).toBe(201);
        await expect(dialog).toHaveCount(0);
      };

      await create('ITEM', async (dialog) => {
        await dialog.getByLabel(cf.form.key, { exact: true }).fill('brand');
        await dialog.getByLabel(cf.form.labelEn, { exact: true }).fill('Brand');
        await dialog.getByLabel(cf.form.labelAr, { exact: true }).fill(BRAND_LABEL_AR);
      });
      await create('MOVEMENT', async (dialog) => {
        await dialog.getByLabel(cf.form.key, { exact: true }).fill('gate');
        await dialog.getByLabel(cf.form.labelEn, { exact: true }).fill('Gate');
        await dialog.getByLabel(cf.form.labelAr, { exact: true }).fill(GATE_LABEL_AR);
        await dialog.getByLabel(cf.form.type, { exact: true }).selectOption({ label: cf.types.SELECT });
        await dialog.getByLabel(cf.form.options, { exact: true }).fill('A\nB');
        await dialog.getByLabel(cf.form.required, { exact: true }).check();
      });
      await expect(page.getByRole('list', { name: cf.entities.ITEM }).getByRole('listitem')).toHaveCount(1);
      await expect(page.getByRole('list', { name: cf.entities.MOVEMENT }).getByRole('listitem')).toHaveCount(1);
    });

    await test.step('management hides the apartment on issues', async () => {
      await page.getByRole('link', { name: arCommon.nav.company, exact: true }).click();
      await expect(page.getByRole('heading', { name: arSettings.company.title, exact: true })).toBeVisible();
      await page.getByRole('group', { name: arSettings.company.hiddenFields }).getByLabel(arMovements.entry.tags.apartment, { exact: true }).check();
      const saved = page.waitForResponse((r) => /\/api\/company$/.test(r.url()) && r.request().method() === 'PATCH');
      await page.getByRole('button', { name: arCommon.actions.save, exact: true }).click();
      expect((await saved).ok()).toBe(true);
      await expect(page.getByText(arSettings.company.saved)).toBeVisible();
      await signOut(page);
    });

    await test.step('the stores manager sets the brand on the item, and the item card shows it', async () => {
      await signIn(page, seeded.storesManager);
      await page.goto(`/items/${seeded.itemId}/edit`);
      await page.getByLabel(BRAND_LABEL_AR, { exact: true }).fill(BRAND);
      const updated = page.waitForResponse((r) => /\/api\/catalog\/items\/[^/]+$/.test(r.url()) && r.request().method() === 'PATCH');
      await page.getByRole('button', { name: arCommon.actions.save, exact: true }).click();
      expect((await updated).ok()).toBe(true);

      await page.goto(`/items/${seeded.itemId}/card`);
      const shown = page.locator('dl').filter({ hasText: BRAND_LABEL_AR });
      await expect(shown).toContainText(BRAND);
      await signOut(page);
    });

    await test.step('the storekeeper has no apartment, has the supervisor, and cannot issue without the gate', async () => {
      await signIn(page, seeded.storekeeper);
      await page.goto('/movements/new');
      await page.getByRole('radio', { name: arMovements.types.ISSUE, exact: true }).click();
      await page.getByLabel(arMovements.picker.label, { exact: true }).fill(ITEM_CODE);
      await page.getByRole('listbox', { name: arMovements.picker.results }).getByRole('option', { name: ITEM_CODE }).click();

      await expect(page.getByLabel(arMovements.entry.tags.apartment, { exact: true })).toHaveCount(0);
      await expect(page.getByLabel(arMovements.entry.tags.supervisor, { exact: true })).toBeVisible();
      const gate = page.getByLabel(GATE_LABEL_AR, { exact: true });
      await expect(gate).toBeVisible();

      await page.getByLabel(new RegExp(`^${arMovements.entry.qty}`)).fill('5');
      await page.getByLabel(arMovements.entry.tags.supervisor, { exact: true }).fill('Omar');
      const refused = page.waitForResponse((r) => /\/api\/movements\/issue$/.test(r.url()) && r.request().method() === 'POST');
      await page.getByRole('button', { name: arMovements.entry.submit, exact: true }).click();
      expect((await refused).status()).toBe(422);
      // The error summary (M23) repeats the field's message after its label, so a substring match would find two
      // elements: the field's hint is matched exactly and the summary's entry by its link name.
      await expect(page.getByText(arCommon.customFields.reason.REQUIRED, { exact: true })).toBeVisible();
      await expect(
        page.getByRole('link', { name: `${GATE_LABEL_AR}: ${arCommon.customFields.reason.REQUIRED}`, exact: true }),
      ).toBeVisible();
      await expect(page.getByText(arMovements.entry.saved)).toHaveCount(0);

      await gate.selectOption('B');
      const accepted = page.waitForResponse((r) => /\/api\/movements\/issue$/.test(r.url()) && r.request().method() === 'POST');
      await page.getByRole('button', { name: arMovements.entry.submit, exact: true }).click();
      expect((await accepted).status()).toBe(201);
      await expect(page.getByText(arMovements.entry.saved)).toBeVisible();
      await signOut(page);
    });

    await test.step('management downloads the assets register as PDF and Excel', async () => {
      await signIn(page, seeded.founder);
      await page.getByRole('navigation', { name: arCommon.nav.label }).getByRole('link', { name: arCommon.nav.reports, exact: true }).click();
      await page.getByLabel(arReports.picker, { exact: true }).selectOption({ label: arReports.names.ASSETS });
      const report = page.getByRole('region', { name: arReports.names.ASSETS, exact: true });
      await expect(report).toBeVisible();
      await expect(report).toContainText(ASSET_NAME);

      const pdf = await download(page, () => report.getByRole('button', { name: arReports.pdf, exact: true }).click());
      expect(pdf.name).toMatch(new RegExp(`^assets_${DAY}\\.pdf$`));
      expect(pdf.bytes.length).toBeGreaterThan(1000);
      expect(pdf.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

      const xlsx = await download(page, () => report.getByRole('button', { name: arReports.excel, exact: true }).click());
      expect(xlsx.name).toMatch(new RegExp(`^assets_${DAY}\\.xlsx$`));
      expect(xlsx.bytes.length).toBeGreaterThan(1000);
      expect(xlsx.bytes.subarray(0, 2).toString('latin1')).toBe('PK');
      await expect(report.getByRole('alert')).toHaveCount(0);
    });
  });
});
