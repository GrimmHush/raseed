import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import { expect, request, type APIRequestContext, type APIResponse } from '@playwright/test';
import { databaseNameFromUrl } from '../assert-test-database.ts';
import { settleTemporaryPassword } from '../temporary-password.ts';

// M12 Task 12 (shared with Task 13): one company per language with the data every screen needs to show its full
// state, seeded through the API before any browser signs in (one device per user: a login here would end a browser
// session). The founder is MANAGEMENT and unverified, so the trial banner shows. The plan is raised to PROFESSIONAL
// through the ADMIN url (as m5-offline does) because a transfer needs a second project and BASIC allows one.
//
// What is seeded, and the screen it is for:
//  - a stores manager and a storekeeper on project A; an accountant on project B, whose password management resets
//    on the users screen (the Temporary password dialog), so nobody who signs in later depends on it;
//  - two items: receipts on A, an issue on A (the dashboard chart's movers), a voided receipt (the item card's voided
//    row), a storekeeper's issue with a VOID edit request on it (the edit-requests screens), and a storekeeper's issue
//    entered two days ago, past his edit window (the request-edit screen);
//  - a transfer dispatched from A to B, left in transit (transfer detail and its Cancel dialog);
//  - an asset with two units assigned to A (asset detail, its Assign, Return and Edit dialogs);
//  - an Items import job, uploaded and not committed (the import centre's list);
//  - a plan line on A (plan vs actual) and an ITEM custom field (the custom fields screen and the item form).

const API = 'http://localhost:3000';
export const SEED_PASSWORD = 'correct horse battery';

export interface Credentials { email: string; password: string }

export interface SeededScreens {
  stamp: string;
  companyId: string;
  companyName: string;
  founder: Credentials;
  storesManager: Credentials;
  storekeeper: Credentials;
  /** On project B. The screens capture signs in as them; the a11y spec resets their password instead (`resettable`). */
  accountant: Credentials;
  /** The user whose password the users screen resets (the Temporary password dialog). */
  resettable: { name: string };
  projectA: { id: string; name: string };
  projectB: { id: string; name: string };
  /** The item with the receipts, the issue, the voided receipt and the storekeeper's issue. */
  item: { id: string; code: string; nameEn: string; nameAr: string };
  item2: { id: string; code: string; nameEn: string; nameAr: string };
  transferId: string;
  /** Open on project A, with one item counted. */
  stockCountId: string;
  asset: { id: string; name: string };
  customFieldLabel: { en: string; ar: string };
  voidReason: string;
  /** An Items workbook with one good row and four broken ones, for the import preview. */
  brokenImport: Buffer;
}

interface AdminClient {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  $disconnect(): Promise<void>;
}

/** The API's generated Prisma client on the ADMIN url, refused unless it names the test database (as m5-offline). */
export function adminClient(): AdminClient {
  const adminUrl = process.env.TEST_ADMIN_DATABASE_URL!;
  const expected = databaseNameFromUrl(process.env.TEST_DATABASE_URL!);
  const actual = databaseNameFromUrl(adminUrl);
  if (actual !== expected) {
    throw new Error(`TEST_ADMIN_DATABASE_URL names "${actual}", not the test database "${expected}"; refusing to write to it`);
  }
  const fromApi = createRequire(new URL('../../apps/api/package.json', import.meta.url));
  const { PrismaClient } = fromApi('@prisma/client') as {
    PrismaClient: new (options: { datasourceUrl: string }) => AdminClient;
  };
  return new PrismaClient({ datasourceUrl: adminUrl });
}

async function json<T>(response: APIResponse, status: number): Promise<T> {
  expect(response.status(), `${response.url()}: ${await response.text()}`).toBe(status);
  return (await response.json()) as T;
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000).toISOString();

/** One row of the Items template, by the English half of each column's header. */
type ItemRow = Partial<Record<'Item code' | 'Name (English)' | 'Category' | 'Unit' | 'Minimum quantity', string>>;

/** The Items template from the API with these rows below its example row (the columns found by their English half). */
async function itemsWorkbook(api: APIRequestContext, auth: { authorization: string }, rows: ItemRow[]): Promise<Buffer> {
  const template = await api.get('/imports/templates/ITEMS.xlsx', { headers: auth });
  expect(template.status()).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await template.body()) as unknown as ArrayBuffer);
  const sheet = wb.worksheets[0]!;
  const columnOf = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, n) => {
    const english = String(cell.value).split(' / ')[1]?.replace(/\s*\*$/, '');
    if (english) columnOf.set(english, n);
  });
  rows.forEach((values, i) => {
    const row = sheet.getRow(3 + i);
    for (const [header, value] of Object.entries(values)) {
      const n = columnOf.get(header);
      if (n === undefined) throw new Error(`the Items template has no column "${header}"`);
      row.getCell(n).value = value;
    }
    row.commit();
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function seedScreens(lang: 'en' | 'ar', label = 'screens'): Promise<SeededScreens> {
  const stamp = `${Date.now()}-${lang}`;
  const digits = stamp.replace(/\D/g, '').slice(-6);
  const api = await request.newContext({ baseURL: API });
  const admin = adminClient();
  try {
    const bearer = async (who: Credentials, device: string) => {
      const body = await json<{ accessToken: string }>(
        await api.post('/auth/login', { data: { identifier: who.email, password: who.password, deviceId: device } }),
        200,
      );
      return { authorization: `Bearer ${body.accessToken}` };
    };
    const companyName = `A11y Contractors ${stamp}`;
    const founder = { email: `e2e-${stamp}-${label}@example.com`, password: SEED_PASSWORD };
    const signup = await json<{ company: { id: string } }>(
      await api.post('/auth/signup', { data: { companyName, name: 'A11y Founder', email: founder.email, password: SEED_PASSWORD, locale: lang } }),
      201,
    );
    await admin.$executeRawUnsafe(`UPDATE subscriptions SET "planId" = 'PROFESSIONAL' WHERE "companyId" = $1::uuid`, signup.company.id);
    const founderLogin = () => bearer(founder, `e2e-${label}-${stamp}`);
    let asFounder = await founderLogin();
    const project = async (name: string) => ({
      id: (await json<{ id: string }>(await api.post('/projects', { headers: asFounder, data: { name } }), 201)).id,
      name,
    });
    const projectA = await project(`A11y site ${digits}`);
    // The first project becomes the founder's home project, so the old token's claim is stale (as m2-flow).
    asFounder = await founderLogin();
    const projectB = await project(`A11y yard ${digits}`);

    const user = async (slug: string, name: string, role: string, homeProjectId: string): Promise<Credentials> => {
      const email = `e2e-${stamp}-${label}-${slug}@example.com`;
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', { headers: asFounder, data: { name, email, role, homeProjectId, locale: lang } }),
        201,
      );
      return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-${label}-settle-${stamp}-${slug}`) };
    };
    const storesManager = await user('stores', 'A11y Stores', 'STORES_MANAGER', projectA.id);
    const storekeeper = await user('keeper', 'A11y Keeper', 'STOREKEEPER', projectA.id);
    const accountant = await user('accountant', 'A11y Accountant', 'ACCOUNTANT', projectB.id);

    const customFieldLabel = { en: 'Brand', ar: 'العلامة التجارية' };
    await json(
      await api.post('/custom-fields', {
        headers: asFounder,
        data: { entity: 'ITEM', key: 'brand', labelEn: customFieldLabel.en, labelAr: customFieldLabel.ar, type: 'TEXT' },
      }),
      201,
    );

    // Catalog, movements, transfers, assets, plans and imports are the stores manager's (section 4).
    const stores = await bearer(storesManager, `e2e-${label}-seed-sm-${stamp}`);
    const post = async <T = { id: string }>(path: string, data: Record<string, unknown>, headers = stores) =>
      json<T>(await api.post(path, { headers, data }), 201);
    const category = await post('/catalog/categories', { nameEn: 'Cement', nameAr: 'أسمنت' });
    const item = { code: `A11Y-${digits}`, nameEn: 'Cement 50kg', nameAr: 'أسمنت 50 كجم' };
    const item2 = { code: `A11Y-${digits}-S`, nameEn: 'Sand bulk', nameAr: 'رمل سائب' };
    const itemId = (await post('/catalog/items', { ...item, categoryId: category.id, unit: 'bag' })).id;
    const item2Id = (await post('/catalog/items', { ...item2, categoryId: category.id, unit: 'm3' })).id;

    await post('/movements/receipt', { projectId: projectA.id, itemId, qty: '100', unitPrice: '10', occurredAt: minutesAgo(240) });
    await post('/movements/receipt', { projectId: projectA.id, itemId: item2Id, qty: '40', unitPrice: '25', occurredAt: minutesAgo(240) });
    const mistaken = await post('/movements/receipt', { projectId: projectA.id, itemId, qty: '7', unitPrice: '10', occurredAt: minutesAgo(200) });
    const voidReason = 'Entered twice by mistake';
    await post(`/movements/${mistaken.id}/void`, { reason: voidReason });
    await post('/movements/issue', { projectId: projectA.id, itemId, qty: '12', occurredAt: minutesAgo(180) });
    await post('/movements/issue', { projectId: projectA.id, itemId: item2Id, qty: '5', occurredAt: minutesAgo(170) });
    await post('/plans', { projectId: projectA.id, itemId, plannedQty: '500' });

    const transfer = await post('/transfers', {
      fromProjectId: projectA.id,
      toProjectId: projectB.id,
      occurredAt: minutesAgo(120),
      lines: [{ itemId, qty: '10' }],
    });

    const assetName = `Scaffold set ${digits}`;
    const asset = await post('/assets', { name: assetName, category: 'Scaffolding', unitPrice: '150', totalQty: 6 });
    await post(`/assets/${asset.id}/assign`, { qty: 2, projectId: projectA.id, issuedAt: minutesAgo(100) });

    const job = await api.post('/imports', {
      headers: stores,
      multipart: {
        kind: 'ITEMS',
        file: {
          name: 'items.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          buffer: await itemsWorkbook(api, stores, [{ 'Item code': `IMP-${digits}`, 'Name (English)': 'Imported paint 18L', Category: 'Paint', Unit: 'tin' }]),
        },
      },
    });
    expect(job.status(), await job.text()).toBe(201);

    // Not uploaded here: the screens capture uploads it to picture the preview's row errors (M28, checklist 14). Row 3
    // is good; then a code used twice, a row with no code, one with no unit and one whose minimum is not a number.
    const good = { 'Item code': `BAD-${digits}`, 'Name (English)': 'Wall paint 18L', Category: 'Paint', Unit: 'tin' };
    const brokenImport = await itemsWorkbook(api, stores, [
      good,
      { ...good, 'Name (English)': 'The same code again' },
      { 'Name (English)': 'No code', Category: 'Paint', Unit: 'tin' },
      { 'Item code': `BAD2-${digits}`, 'Name (English)': 'No unit', Category: 'Paint' },
      { ...good, 'Item code': `BAD3-${digits}`, 'Minimum quantity': 'ten' },
    ]);

    // The storekeeper's own issue and the void he asks for (he lacks the direct right).
    const keeper = await bearer(storekeeper, `e2e-${label}-seed-sk-${stamp}`);
    const own = await post('/movements/issue', { projectId: projectA.id, itemId, qty: '3', occurredAt: minutesAgo(60) }, keeper);
    await post('/edit-requests', { kind: 'VOID', movementId: own.id, reason: 'Issued to the wrong block' }, keeper);
    // And one past his 24-hour edit window, which he may only ask to change (the request-edit screen). The window runs
    // from when the row was entered, which only the ADMIN url can move back.
    const old = await post('/movements/issue', { projectId: projectA.id, itemId, qty: '2', occurredAt: minutesAgo(50) }, keeper);
    await admin.$executeRawUnsafe(`UPDATE movements SET "createdAt" = now() - interval '2 days' WHERE id = $1::uuid`, old.id);

    const stockCount = await post<{ id: string; lines: { id: string; version: number; item: { id: string } }[] }>('/stock-counts', { projectId: projectA.id });
    const { id: lineId, version } = stockCount.lines.find((l) => l.item.id === itemId)!;
    await json(await api.patch(`/stock-counts/${stockCount.id}/lines`, { headers: stores, data: { lines: [{ lineId, version, countedQty: '90' }] } }), 200);

    return {
      stamp,
      companyId: signup.company.id,
      companyName,
      founder,
      storesManager,
      storekeeper,
      accountant,
      resettable: { name: 'A11y Accountant' },
      projectA,
      projectB,
      item: { id: itemId, ...item },
      item2: { id: item2Id, ...item2 },
      transferId: transfer.id,
      stockCountId: stockCount.id,
      asset: { id: asset.id, name: assetName },
      customFieldLabel,
      voidReason,
      brokenImport,
    };
  } finally {
    await admin.$disconnect();
    await api.dispose();
  }
}
