import { withoutTour } from './fixtures.ts';
import { expect, request, test, type APIResponse, type Browser, type Locator, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arOffline from '../apps/web/src/locales/ar/offline.json' with { type: 'json' };
import arReports from '../apps/web/src/locales/ar/reports.json' with { type: 'json' };
import arTransfers from '../apps/web/src/locales/ar/transfers.json' with { type: 'json' };
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };
import enOffline from '../apps/web/src/locales/en/offline.json' with { type: 'json' };
import enReports from '../apps/web/src/locales/en/reports.json' with { type: 'json' };
import enTransfers from '../apps/web/src/locales/en/transfers.json' with { type: 'json' };
import { homeHeading } from './helpers/home.ts';
import { adminClient } from './helpers/seed-screens.ts';
import { settleTemporaryPassword } from './temporary-password.ts';

// Captures the role guides' pictures (M30, D-213): apps/web/public/guide/roles/{en,ar}/<role>-<subject>.png, shown by
// the help articles guide-storekeeper, guide-accountant, guide-stores-manager and guide-management.
// Run with `pnpm guide:screenshots capture-role-guides` (playwright.guide.config.ts), then look at every picture.
//
// Per language it seeds one made-up building company through the API, with something for each picture to show: a receipt
// waiting for its price, a plan that has been passed, a transfer on its way, a change request, an item below its minimum.
// The storekeeper is pictured on a phone (360x760, taken at twice the size), the others on a computer (1280x800).

const API = 'http://localhost:3000';
const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'correct horse battery';
const OUT = `${import.meta.dirname}/../apps/web/public/guide/roles`;
const PHONE = { width: 360, height: 760 };
const DESKTOP = { width: 1280, height: 800 };

type Lang = 'en' | 'ar';
type ItemKey = 'cement' | 'rebar' | 'sand' | 'paint';
interface Credentials { email: string; password: string }

const COPY = {
  en: {
    auth: enAuth, common: enCommon, movements: enMovements, offline: enOffline, reports: enReports, transfers: enTransfers,
    company: 'Modern Build Contractors',
    tower: 'Palm Tower', homes: 'Oasis Residences',
    people: { founder: 'Grace Wanjiku', manager: 'Samuel Otieno', keeper: 'Amina Hassan', accountant: 'Leila Kamau' },
    units: { cement: 'bag', rebar: 'bar', sand: 'm3', paint: 'tin' },
    supplier: 'Al Noor Building Supplies',
    blocks: { a: 'Block A', b: 'Block B' },
    wrongBlock: 'Recorded against the wrong block',
  },
  ar: {
    auth: arAuth, common: arCommon, movements: arMovements, offline: arOffline, reports: arReports, transfers: arTransfers,
    company: 'شركة البناء الحديث',
    tower: 'برج النخيل', homes: 'مجمع الواحة السكني',
    people: { founder: 'خالد العتيبي', manager: 'سعيد الحربي', keeper: 'محمد القحطاني', accountant: 'ليلى المطيري' },
    units: { cement: 'كيس', rebar: 'قضيب', sand: 'م3', paint: 'جالون' },
    supplier: 'مؤسسة النور لمواد البناء',
    blocks: { a: 'المبنى أ', b: 'المبنى ب' },
    wrongBlock: 'سُجّل على المبنى الخطأ',
  },
} as const;

const ITEMS: Record<ItemKey, { code: string; nameEn: string; nameAr: string; minQty?: string }> = {
  cement: { code: 'CEM-050', nameEn: 'Portland cement 50 kg', nameAr: 'أسمنت بورتلاندي 50 كجم', minQty: '100' },
  rebar: { code: 'RBR-012', nameEn: 'Rebar 12 mm', nameAr: 'حديد تسليح 12 مم', minQty: '100' },
  sand: { code: 'SND-001', nameEn: 'Building sand', nameAr: 'رمل بناء', minQty: '20' },
  paint: { code: 'PNT-018', nameEn: 'White wall paint 18 L', nameAr: 'دهان جدران أبيض 18 لتر', minQty: '10' },
};

interface Seeded {
  founder: Credentials;
  manager: Credentials;
  keeper: Credentials;
  accountant: Credentials;
  items: Record<ItemKey, string>;
  transferId: string;
}

async function json<T>(response: APIResponse, status: number): Promise<T> {
  expect(response.status(), `${response.url()}: ${await response.text()}`).toBe(status);
  return (await response.json()) as T;
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const daysAgo = (days: number) => hoursAgo(days * 24);

async function seed(lang: Lang): Promise<Seeded> {
  const copy = COPY[lang];
  const stamp = `${Date.now()}-${lang}`;
  const api = await request.newContext({ baseURL: API });
  const admin = adminClient();
  try {
    let logins = 0;
    const bearer = async (who: Credentials) => {
      logins += 1;
      const body = await json<{ accessToken: string }>(
        await api.post('/auth/login', { data: { identifier: who.email, password: who.password, deviceId: `roles-${stamp}-${logins}` } }),
        200,
      );
      return { authorization: `Bearer ${body.accessToken}` };
    };
    const founder = { email: `roles-${stamp}-owner@example.com`, password: PASSWORD };
    const signup = await json<{ company: { id: string } }>(
      await api.post('/auth/signup', { data: { companyName: copy.company, name: copy.people.founder, email: founder.email, password: PASSWORD, locale: lang } }),
      201,
    );
    // Two projects need more than BASIC, and a company that is set up has confirmed its email: neither is what is pictured.
    await admin.$executeRawUnsafe(`UPDATE subscriptions SET "planId" = 'PROFESSIONAL' WHERE "companyId" = $1::uuid`, signup.company.id);
    await admin.$executeRawUnsafe(`UPDATE users SET "emailVerifiedAt" = now() WHERE "companyId" = $1::uuid`, signup.company.id);

    let auth = await bearer(founder);
    const project = async (name: string) =>
      (await json<{ id: string }>(await api.post('/projects', { headers: auth, data: { name } }), 201)).id;
    const tower = await project(copy.tower);
    // A fourth seat, free during the trial, so the Users picture shows a project with room for one more person.
    await admin.$executeRawUnsafe(`UPDATE projects SET "extraSeats" = 1 WHERE id = $1::uuid`, tower);
    // The first project becomes the founder's home project, so the old token's claim is stale (as m2-flow).
    auth = await bearer(founder);
    const homes = await project(copy.homes);
    const user = async (slug: string, name: string, role: string, homeProjectId: string): Promise<Credentials> => {
      const email = `${slug}-${stamp}@example.com`;
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', { headers: auth, data: { name, email, role, homeProjectId, locale: lang } }),
        201,
      );
      return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `roles-settle-${stamp}-${slug}`) };
    };
    const manager = await user('stores', copy.people.manager, 'STORES_MANAGER', homes);
    const keeper = await user('keeper', copy.people.keeper, 'STOREKEEPER', tower);
    const accountant = await user('accounts', copy.people.accountant, 'ACCOUNTANT', tower);

    const asManager = await bearer(manager);
    const post = async (headers: { authorization: string }, path: string, data: Record<string, unknown>) =>
      json<{ id: string }>(await api.post(path, { headers, data }), 201);
    const category = await post(asManager, '/catalog/categories', { nameEn: 'Building materials', nameAr: 'مواد البناء' });
    const items = {} as Record<ItemKey, string>;
    for (const key of Object.keys(ITEMS) as ItemKey[]) {
      items[key] = (await post(asManager, '/catalog/items', { ...ITEMS[key], unit: copy.units[key], categoryId: category.id })).id;
    }
    const receipt = (projectId: string, key: ItemKey, qty: string, unitPrice: string, days: number, docNo: string) =>
      post(asManager, '/movements/receipt', { projectId, itemId: items[key], qty, unitPrice, supplier: copy.supplier, docNo, occurredAt: daysAgo(days) });
    await receipt(tower, 'cement', '400', '780', 18, 'DN-1001');
    await receipt(tower, 'rebar', '250', '1150', 15, 'DN-1002');
    await receipt(tower, 'sand', '60', '2400', 12, 'DN-1003');
    await receipt(tower, 'paint', '8', '5200', 10, 'DN-1004');
    await receipt(homes, 'rebar', '300', '1140', 14, 'DN-1005');
    await receipt(homes, 'paint', '40', '5100', 14, 'DN-1006');
    await post(asManager, '/plans', { projectId: tower, itemId: items.cement, plannedQty: '200' });
    await post(asManager, '/plans', { projectId: tower, itemId: items.rebar, plannedQty: '400' });
    await post(asManager, '/plans', { projectId: tower, itemId: items.sand, plannedQty: '80' });
    const transfer = await post(asManager, '/transfers', {
      fromProjectId: homes, toProjectId: tower, occurredAt: hoursAgo(20), docNo: 'TR-014',
      lines: [{ itemId: items.paint, qty: '10' }, { itemId: items.rebar, qty: '50' }],
    });

    const asKeeper = await bearer(keeper);
    const issue = (key: ItemKey, qty: string, hours: number, block: string) =>
      post(asKeeper, '/movements/issue', { projectId: tower, itemId: items[key], qty, block, occurredAt: hoursAgo(hours) });
    await issue('cement', '90', 120, copy.blocks.a);
    await issue('cement', '85', 72, copy.blocks.a);
    const wrong = await issue('rebar', '120', 96, copy.blocks.a);
    await issue('sand', '25', 48, copy.blocks.b);
    await post(asKeeper, '/edit-requests', { kind: 'VOID', movementId: wrong.id, reason: copy.wrongBlock });
    // No price yet: the accountant enters it. Then an issue the storekeeper may still correct.
    await post(asKeeper, '/movements/receipt', { projectId: tower, itemId: items.cement, qty: '100', supplier: copy.supplier, docNo: 'DN-1012', occurredAt: hoursAgo(5) });
    await issue('cement', '70', 2, copy.blocks.b);
    return { founder, manager, keeper, accountant, items, transferId: transfer.id };
  } finally {
    await admin.$disconnect();
    await api.dispose();
  }
}

/** A window of one person's own, signed in: a phone for the storekeeper, a computer for the rest. */
async function openAs(browser: Browser, lang: Lang, who: Credentials, phone: boolean): Promise<Page> {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    viewport: phone ? PHONE : DESKTOP,
    deviceScaleFactor: phone ? 2 : 1,
    isMobile: phone,
    hasTouch: phone,
    locale: lang,
    serviceWorkers: phone ? 'allow' : 'block',
    storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: 'raseed.locale', value: lang }] }] },
  });
  await withoutTour(context);
  const page = await context.newPage();
  const { login } = COPY[lang].auth;
  await page.goto('/login');
  await page.getByLabel(login.identifier, { exact: true }).fill(who.email);
  await page.getByLabel(login.password, { exact: true }).fill(who.password);
  await page.getByRole('button', { name: login.submit }).click();
  await expect(homeHeading(page, lang)).toBeVisible();
  return page;
}

/** Fills the two date boxes: Chrome in Arabic writes an empty one's hint back to front. */
async function lastThirtyDays(page: Page, lang: Lang): Promise<void> {
  const { range } = COPY[lang].common;
  await page.getByLabel(range.label, { exact: true }).selectOption({ label: range.last30 });
  await page.waitForLoadState('networkidle');
}

async function goto(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('main h1').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
}

/** Brings `target` near the top of the window, so the picture shows it and what follows it. */
async function frame(target: Locator, above = 16): Promise<void> {
  await target.evaluate((el, gap) => {
    const header = document.querySelector('header');
    const covered = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0;
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - covered - gap);
  }, above);
}

async function shoot(page: Page, lang: Lang, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await mkdir(`${OUT}/${lang}`, { recursive: true });
  await page.screenshot({ path: `${OUT}/${lang}/${name}.png`, animations: 'disabled', caret: 'hide' });
}

const langOf = (name: string): Lang => {
  expect(['en', 'ar']).toContain(name);
  return name as Lang;
};

test.describe.serial('role guide pictures', () => {
  let seeded: Seeded;
  let lang: Lang;

  test.beforeAll(async ({ browserName: _browserName }, testInfo) => {
    testInfo.setTimeout(120_000);
    lang = langOf(testInfo.project.name);
    seeded = await seed(lang);
  });

  test('storekeeper, on a phone', async ({ browser }) => {
    test.slow();
    const { movements, transfers, offline } = COPY[lang];
    const { entry, picker, types } = movements;
    const page = await openAs(browser, lang, seeded.keeper, true);
    const fillIn = async (type: string, code: string, qty: string) => {
      await page.getByRole('radio', { name: type, exact: true }).click();
      await page.getByLabel(picker.label, { exact: true }).fill(code);
      await page.getByRole('listbox', { name: picker.results }).getByRole('option', { name: code }).click();
      await page.getByLabel(new RegExp(`^${entry.qty}`)).fill(qty);
      await page.getByLabel(new RegExp(`^${entry.qty}`)).blur();
    };

    await goto(page, '/movements/new');
    await fillIn(types.RECEIPT, ITEMS.cement.code, '200');
    // From the movement type, so the quantity (or the block) is above the submit bar in both languages.
    await frame(page.getByRole('radiogroup').first(), 44);
    await shoot(page, lang, 'storekeeper-receipt');

    await goto(page, '/movements/new');
    await fillIn(types.ISSUE, ITEMS.rebar.code, '40');
    await frame(page.getByRole('radiogroup').first(), 44);
    await shoot(page, lang, 'storekeeper-issue');

    await goto(page, `/transfers/${seeded.transferId}`);
    await page.getByLabel(transfers.receive.qty.split('{{name}}')[0]!.trim()).first().fill('7');
    await frame(page.getByRole('heading', { name: transfers.receive.title }));
    await shoot(page, lang, 'storekeeper-transfer');

    await goto(page, `/items/${seeded.items.cement}/card`);
    const newest = page.getByTestId('row-actions').filter({ hasText: movements.card.rowActions.correct }).first();
    await newest.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().bottom + window.scrollY - window.innerHeight + 90));
    await shoot(page, lang, 'storekeeper-correct');

    // The worker and the saved lists first, as the guide says: open the app once with a signal.
    await goto(page, '/movements/new');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    const reference = page.waitForResponse((r) => r.url().endsWith('/api/sync/reference') && r.request().method() === 'GET');
    await page.reload();
    expect((await reference).status()).toBe(200);
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    await page.waitForLoadState('networkidle');
    await page.context().setOffline(true);
    await expect(page.getByTestId('sync-status')).toHaveText(offline.indicator.offline);
    await fillIn(types.ISSUE, ITEMS.sand.code, '6');
    await page.getByRole('button', { name: entry.submit, exact: true }).click();
    await expect(page.getByText(offline.queued.saved)).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shoot(page, lang, 'storekeeper-offline');
    await page.context().close();
  });

  test('accountant, on a computer', async ({ browser }) => {
    test.slow();
    const { movements, reports } = COPY[lang];
    const page = await openAs(browser, lang, seeded.accountant, false);
    await goto(page, '/alerts');
    // The receipt waiting for its price is the accountant's own, and the last group on the page.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await shoot(page, lang, 'accountant-alerts');

    await goto(page, `/items/${seeded.items.cement}/card`);
    await lastThirtyDays(page, lang);
    await page.getByRole('button', { name: movements.card.price.action, exact: true }).first().click();
    const price = page.getByLabel(new RegExp(`^${movements.card.price.label.split(' (')[0]!}`));
    await price.fill('790');
    await price.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().bottom + window.scrollY - window.innerHeight + 220));
    await shoot(page, lang, 'accountant-price');

    await goto(page, '/reports');
    await page.getByLabel(reports.picker, { exact: true }).selectOption('STOCK_VALUATION');
    await expect(page.getByTestId('totals-row')).toBeVisible();
    await shoot(page, lang, 'accountant-valuation');
    await page.context().close();
  });

  test('stores manager, on a computer', async ({ browser }) => {
    test.slow();
    const page = await openAs(browser, lang, seeded.manager, false);
    await goto(page, '/items');
    await expect(page.getByText(ITEMS.cement.code).first()).toBeVisible();
    await shoot(page, lang, 'stores-manager-items');

    await goto(page, '/edit-requests');
    await shoot(page, lang, 'stores-manager-requests');

    await goto(page, '/plan');
    const project = page.getByLabel(COPY[lang].reports.project, { exact: true });
    await project.selectOption({ label: COPY[lang].tower });
    await expect(page.getByTestId('plan-row')).toHaveCount(3);
    await shoot(page, lang, 'stores-manager-plan');
    await page.context().close();
  });

  test('management, on a computer', async ({ browser }) => {
    test.slow();
    const { auth, common } = COPY[lang];
    const page = await openAs(browser, lang, seeded.founder, false);
    await goto(page, '/');
    // A company past its first week: the setup list and the two-step reminder are put away.
    await page.getByRole('button', { name: auth.mfa.nudge.dismiss, exact: true }).click();
    await page.getByRole('button', { name: common.dashboard.setup.dismiss, exact: true }).click();
    await shoot(page, lang, 'management-dashboard');

    await goto(page, '/settings/users');
    await expect(page.getByText(COPY[lang].people.keeper).first()).toBeVisible();
    // The addresses carry this run's stamp; the reader sees plain ones.
    await page.evaluate(() => {
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        node.nodeValue = node.nodeValue!
          .replace(/roles-\d{13}-(?:en|ar)-(\w+)@/g, '$1@')
          .replace(/-\d{13}-(?:en|ar)@/g, '@')
          // This computer's own address, shown as one kept for examples (RFC 5737).
          .replace('::1', '192.0.2.10');
      }
    });
    await shoot(page, lang, 'management-users');

    await goto(page, '/settings/audit');
    await lastThirtyDays(page, lang);
    await shoot(page, lang, 'management-audit');
    await page.context().close();
  });
});
