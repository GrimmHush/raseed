import { createRequire } from 'node:module';
import { request, type APIRequestContext, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { homeHeading } from './helpers/home.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arBilling from '../apps/web/src/locales/ar/billing.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arOffline from '../apps/web/src/locales/ar/offline.json' with { type: 'json' };
import arSettings from '../apps/web/src/locales/ar/settings.json' with { type: 'json' };
import enLanding from '../apps/web/src/locales/en/landing.json' with { type: 'json' };
import { databaseNameFromUrl } from './assert-test-database.ts';
import { completeForcedChange, settleTemporaryPassword } from './temporary-password.ts';

// M8 (partner feedback), in Arabic unless stated, against the built bundle:
//   (a) MANAGEMENT adds a storekeeper, who is forced to change the temporary password and records a receipt
//       whose price label names the currency (R7, «سعر الوحدة (شلن)»);
//   (b) MANAGEMENT resets that storekeeper's password and is shown a new temporary password (R8);
//   (c) a BASIC company at its project limit cannot add a project until it buys one through the fake checkout (R1);
//   (d) MANAGEMENT sets the currency to EGP and the entry screen's label follows («جنيه»);
//   (e) desktop, offline: an issue recorded offline drains from the outbox on reconnect (checklists 05, 07);
//   (f) the landing page shows the USD reference prices and the ENTERPRISE project limit.

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const ITEM = { code: 'CEM-M8', nameEn: 'Cement m8', nameAr: 'أسمنت إم8', unit: 'bag' };

const interpolate = (template: string, values: Record<string, string>): string =>
  template.replace(/{{(\w+)}}/g, (_match, key: string) => values[key] ?? '');
const priceLabel = (currency: keyof typeof arCommon.currency) =>
  arMovements.entry.price.replace('{{currency}}', arCommon.currency[currency]);

const AR_PLURAL = new Intl.PluralRules('ar');
function counted(group: Record<string, string>, key: string, count: number): string {
  const template = group[`${key}_${AR_PLURAL.select(count)}`];
  if (template === undefined) throw new Error(`no Arabic plural form for ${key} and ${count}`);
  return interpolate(template, { count: String(count) });
}

interface AdminClient {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  $disconnect(): Promise<void>;
}

/** The API's generated Prisma client on the ADMIN url, refused unless it names the test database (as m6). */
function adminClient(): AdminClient {
  const adminUrl = process.env.TEST_ADMIN_DATABASE_URL!;
  const expected = databaseNameFromUrl(process.env.TEST_DATABASE_URL!);
  const actual = databaseNameFromUrl(adminUrl);
  if (actual !== expected) {
    throw new Error(`TEST_ADMIN_DATABASE_URL names "${actual}", not the test database "${expected}"; refusing to write to it`);
  }
  const fromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
  const { PrismaClient } = fromApi('@prisma/client') as {
    PrismaClient: new (options: { datasourceUrl: string }) => AdminClient;
  };
  return new PrismaClient({ datasourceUrl: adminUrl });
}

async function json<T>(response: Awaited<ReturnType<APIRequestContext['post']>>, status: number): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return (await response.json()) as T;
}

interface Credentials { email: string; password: string }

async function signIn(page: Page, who: Credentials): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(arAuth.login.identifier, { exact: true }).fill(who.email);
  await page.getByLabel(arAuth.login.password, { exact: true }).fill(who.password);
  await page.getByRole('button', { name: arAuth.login.submit }).click();
  // D-100: each role's own home (a storekeeper's is Record).
  await expect(homeHeading(page)).toBeVisible();
}

interface Seeded {
  founder: Credentials;
  storesManager: Credentials;
  projectId: string;
  projectName: string;
}

/**
 * A fresh company through the API: a founder, one project (storekeepers may price receipts there), a stores
 * manager (temporary password settled) and the catalogue item CEM-M8. Nobody is left signed in.
 */
async function seedCompany(slug: string, opts: { stock?: boolean } = {}): Promise<Seeded & { stamp: number }> {
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const founder = { email: `e2e-${stamp}-${slug}@example.com`, password: PASSWORD };
    await json(
      await api.post('/auth/signup', {
        data: { companyName: `M8 ${slug} ${stamp}`, name: `M8 ${slug} Founder`, email: founder.email, password: founder.password, locale: 'ar' },
      }),
      201,
    );
    const login = async (who: Credentials, deviceId: string) => {
      const res = await json<{ accessToken: string }>(
        await api.post('/auth/login', { data: { identifier: who.email, password: who.password, deviceId } }),
        200,
      );
      return { authorization: `Bearer ${res.accessToken}` };
    };
    let headers = await login(founder, `e2e-m8-${slug}-founder-${stamp}`);
    const projectName = `M8 SITE ${slug}`;
    const projectId = (await json<{ id: string }>(await api.post('/projects', { headers, data: { name: projectName } }), 201)).id;
    // The first project becomes the founder's home project, so the token's claim is stale until a new login.
    headers = await login(founder, `e2e-m8-${slug}-founder2-${stamp}`);
    await json(await api.patch(`/projects/${projectId}`, { headers, data: { storekeeperCanEnterPrices: true } }), 200);

    const managerEmail = `e2e-${stamp}-${slug}-stores@example.com`;
    const created = await json<{ temporaryPassword: string }>(
      await api.post('/users', { headers, data: { name: 'M8 Stores', email: managerEmail, role: 'STORES_MANAGER', homeProjectId: projectId } }),
      201,
    );
    const storesManager = {
      email: managerEmail,
      password: await settleTemporaryPassword(api, managerEmail, created.temporaryPassword, `e2e-m8-${slug}-settle-${stamp}`),
    };
    const manager = await login(storesManager, `e2e-m8-${slug}-seed-${stamp}`);
    const category = await json<{ id: string }>(
      await api.post('/catalog/categories', { headers: manager, data: { nameEn: 'Building', nameAr: 'مواد بناء' } }),
      201,
    );
    const item = await json<{ id: string }>(
      await api.post('/catalog/items', { headers: manager, data: { ...ITEM, categoryId: category.id } }),
      201,
    );
    if (opts.stock) {
      await json(
        await api.post('/movements/receipt', {
          headers: manager,
          data: { projectId, itemId: item.id, qty: '100', unitPrice: '10', occurredAt: new Date(Date.now() - 3600_000).toISOString() },
        }),
        201,
      );
    }
    return { founder, storesManager, projectId, projectName, stamp };
  } finally {
    await api.dispose();
  }
}

/** Reads the temporary password from the dialog, ticks the confirmation and presses Done. */
async function takeTemporaryPassword(page: Page): Promise<string> {
  const dialog = page.getByRole('dialog');
  const password = (await dialog.locator('code').innerText()).trim();
  expect(password).toHaveLength(16);
  await dialog.getByLabel(arSettings.users.password.confirm, { exact: true }).check();
  await dialog.getByRole('button', { name: arSettings.users.password.done, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  return password;
}

test('a storekeeper added by MANAGEMENT changes the temporary password and records a receipt; MANAGEMENT resets it', async ({ page: founderPage, browser }) => {
  test.slow();
  const seeded = await seedCompany('sk');
  const storekeeperEmail = `e2e-${seeded.stamp}-sk-keeper@example.com`;
  const skContext = await browser.newContext();
  const sk = await skContext.newPage();
  let temporaryPassword = '';

  try {
    await test.step('MANAGEMENT adds a storekeeper and is shown the temporary password', async () => {
      await signIn(founderPage, seeded.founder);
      await founderPage.getByRole('link', { name: arCommon.nav.users, exact: true }).click();
      await founderPage.getByLabel(arSettings.users.nameLabel, { exact: true }).fill('M8 Keeper');
      await founderPage.getByLabel(arSettings.users.emailLabel, { exact: true }).fill(storekeeperEmail);
      await founderPage.getByLabel(arSettings.users.roleLabel, { exact: true }).selectOption({ label: arSettings.users.roles.STOREKEEPER });
      await founderPage.getByRole('button', { name: arSettings.users.add }).click();
      temporaryPassword = await takeTemporaryPassword(founderPage);
    });

    await test.step('the storekeeper is forced to change it, then records a receipt priced in the company currency', async () => {
      await sk.goto('/login');
      await sk.getByLabel(arAuth.login.identifier, { exact: true }).fill(storekeeperEmail);
      await sk.getByLabel(arAuth.login.password, { exact: true }).fill(temporaryPassword);
      await sk.getByRole('button', { name: arAuth.login.submit }).click();
      await expect(sk).toHaveURL(/\/account\/password$/);
      await expect(sk.getByRole('navigation')).toHaveCount(0);
      await completeForcedChange(sk, temporaryPassword);
      // D-100: choosing the password goes home, and a storekeeper's home is the entry screen.
      await expect(sk.getByRole('heading', { name: arMovements.entry.title, exact: true })).toBeVisible();

      await sk.getByRole('navigation', { name: arCommon.nav.label }).getByRole('link', { name: arCommon.nav.movements, exact: true }).click();
      await sk.getByRole('radio', { name: arMovements.types.RECEIPT, exact: true }).click();
      await sk.getByLabel(arMovements.picker.label, { exact: true }).fill(ITEM.code);
      await sk.getByRole('listbox', { name: arMovements.picker.results }).getByRole('option', { name: ITEM.code }).click();
      await sk.getByLabel(new RegExp(`^${arMovements.entry.qty}`)).fill('5');
      expect(priceLabel('KES')).toBe('سعر الوحدة (شلن)');
      await sk.getByLabel('سعر الوحدة (شلن)', { exact: true }).fill('20');
      const created = sk.waitForResponse((r) => /\/api\/movements\/receipt$/.test(r.url()) && r.request().method() === 'POST');
      await sk.getByRole('button', { name: arMovements.entry.submit, exact: true }).click();
      expect((await created).status()).toBe(201);
      await expect(sk.getByText(arMovements.entry.saved)).toBeVisible();
    });

    await test.step('MANAGEMENT resets the storekeeper password and is shown a new temporary one', async () => {
      await founderPage.getByRole('button', { name: interpolate(arSettings.users.resetPasswordFor, { name: 'M8 Keeper' }) }).click();
      const confirm = founderPage.getByRole('dialog');
      await expect(confirm).toContainText(interpolate(arSettings.users.reset.title, { name: 'M8 Keeper' }));
      await confirm.getByRole('button', { name: arSettings.users.reset.confirm, exact: true }).click();
      await expect(founderPage.getByRole('dialog').locator('code')).toBeVisible();
      const reset = await takeTemporaryPassword(founderPage);
      expect(reset).not.toBe(temporaryPassword);
    });
  } finally {
    await skContext.close();
  }
});

test('a BASIC company at its project limit buys an extra project through the fake checkout and adds the second', async ({ page }) => {
  test.slow();
  const stamp = Date.now();
  const founder = { email: `e2e-${stamp}-m8-proj@example.com`, password: PASSWORD };
  const admin = adminClient();
  try {
    await test.step('the founder signs up and adds the first project; Add project is then disabled', async () => {
      await page.goto('/signup');
      await page.getByLabel(arAuth.signup.companyName, { exact: true }).fill(`M8 Projects ${stamp}`);
      await page.getByLabel(arAuth.signup.name, { exact: true }).fill('M8 Founder');
      await page.getByLabel(arAuth.signup.email, { exact: true }).fill(founder.email);
      await page.getByLabel(arAuth.signup.password, { exact: true }).fill(founder.password);
      await page.getByRole('button', { name: arAuth.signup.submit }).click();

      await page.getByRole('link', { name: arCommon.nav.projects, exact: true }).click();
      await page.getByLabel(arSettings.projects.nameLabel, { exact: true }).fill('FIRST');
      await page.getByRole('button', { name: arSettings.projects.add }).click();
      await expect(page.getByRole('list', { name: arSettings.projects.listLabel })).toContainText('FIRST');
      await expect(page.getByRole('button', { name: arSettings.projects.add })).toBeDisabled();
    });

    await test.step('the company moves to a paid ACTIVE period (a purchase is not made during the trial)', async () => {
      const moved = await admin.$executeRawUnsafe(
        `UPDATE subscriptions SET status = 'ACTIVE', "trialEndsAt" = NULL, "periodEndsAt" = now() + interval '25 days'
          WHERE "companyId" = (SELECT id FROM companies WHERE name = $1)`,
        `M8 Projects ${stamp}`,
      );
      expect(moved).toBe(1);
    });

    await test.step('MANAGEMENT buys 1 extra project: quote, confirm, card, fake checkout', async () => {
      await page.reload();
      await expect(page.getByRole('button', { name: arSettings.projects.add })).toBeDisabled();
      await expect(page.getByText(arSettings.projects.limitReached)).toBeVisible();
      await page.getByRole('link', { name: arSettings.projects.buyExtra, exact: true }).click();
      await expect(page).toHaveURL(/\/settings\/billing$/);

      await page.getByRole('button', { name: arBilling.extraProjects.buyLabel, exact: true }).click();
      await page.getByRole('button', { name: arBilling.quote.confirm, exact: true }).click();

      const panel = page.getByRole('region', { name: new RegExp(interpolate(arBilling.pay.region, { number: '.+' })) });
      await panel.getByLabel(arBilling.pay.card, { exact: true }).check();
      await panel.getByRole('button', { name: arBilling.pay.continueCard }).click();
      await page.waitForURL(/\/billing\/fake-checkout\?ref=/);
      await page.getByRole('button', { name: arBilling.fake.pay, exact: true }).click();
      await page.waitForURL(/\/settings\/billing$/);
      await expect(page.getByText(interpolate(arBilling.extraProjects.purchased, { n: '1' }))).toBeVisible();
    });

    await test.step('the second project can now be added', async () => {
      await page.getByRole('link', { name: arCommon.nav.projects, exact: true }).click();
      await expect(page.getByRole('button', { name: arSettings.projects.add })).toBeEnabled();
      await page.getByLabel(arSettings.projects.nameLabel, { exact: true }).fill('SECOND');
      await page.getByRole('button', { name: arSettings.projects.add }).click();
      await expect(page.getByRole('list', { name: arSettings.projects.listLabel })).toContainText('SECOND');
      await expect(page.getByRole('button', { name: arSettings.projects.add })).toBeDisabled();
    });
  } finally {
    await admin.$disconnect();
  }
});

test('MANAGEMENT sets the currency to EGP and the entry screen label follows', async ({ page: founderPage, browser }) => {
  test.slow();
  const seeded = await seedCompany('cur');
  const managerContext = await browser.newContext();
  const manager = await managerContext.newPage();
  try {
    await test.step('MANAGEMENT picks EGP in the company settings', async () => {
      await signIn(founderPage, seeded.founder);
      await founderPage.getByRole('link', { name: arCommon.nav.company, exact: true }).click();
      await founderPage.getByLabel(arSettings.company.currency, { exact: true }).selectOption({ label: arCommon.currency.EGP });
      const saved = founderPage.waitForResponse((r) => /\/api\/company$/.test(r.url()) && r.request().method() === 'PATCH');
      await founderPage.getByRole('button', { name: arCommon.actions.save, exact: true }).click();
      expect((await saved).status()).toBe(200);
      await expect(founderPage.getByText(arSettings.company.saved)).toBeVisible();
    });

    await test.step('the stores manager sees the receipt price label in جنيه', async () => {
      await signIn(manager, seeded.storesManager);
      await manager.getByRole('navigation', { name: arCommon.nav.label }).getByRole('link', { name: arCommon.nav.movements, exact: true }).click();
      await manager.getByRole('radio', { name: arMovements.types.RECEIPT, exact: true }).click();
      expect(priceLabel('EGP')).toBe('سعر الوحدة (جنيه)');
      await expect(manager.getByLabel('سعر الوحدة (جنيه)', { exact: true })).toBeVisible();
    });
  } finally {
    await managerContext.close();
  }
});

test('desktop offline: an issue recorded offline leaves the outbox on reconnect', async ({ browser }) => {
  test.slow();
  const seeded = await seedCompany('off', { stock: true });
  // A storekeeper on the project, her password settled through the API, as m5 does.
  const api = await request.newContext({ baseURL: API });
  let keeper: Credentials;
  try {
    const login = await json<{ accessToken: string }>(
      await api.post('/auth/login', { data: { identifier: seeded.founder.email, password: seeded.founder.password, deviceId: `e2e-m8-off-sk-seed-${seeded.stamp}` } }),
      200,
    );
    const headers = { authorization: `Bearer ${login.accessToken}` };
    const email = `e2e-${seeded.stamp}-off-keeper@example.com`;
    const created = await json<{ temporaryPassword: string }>(
      await api.post('/users', { headers, data: { name: 'M8 Offline Keeper', email, role: 'STOREKEEPER', homeProjectId: seeded.projectId } }),
      201,
    );
    keeper = { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-m8-off-settle-${seeded.stamp}`) };
  } finally {
    await api.dispose();
  }

  const context = await browser.newContext({
    baseURL: 'http://localhost:5173',
    serviceWorkers: 'allow',
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  try {
    await test.step('she signs in online and the reference cache and service worker are ready', async () => {
      await signIn(page, keeper);
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      const reference = page.waitForResponse((r) => r.url().endsWith('/api/sync/reference') && r.request().method() === 'GET');
      await page.reload();
      expect((await reference).status()).toBe(200);
      await expect(page.getByRole('heading', { name: arMovements.entry.title, exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
      await expect(page.getByTestId('sync-status')).toHaveText(arOffline.indicator.online);
      await expect
        .poll(() => page.evaluate(() => new Promise<number>((resolve, reject) => {
          const open = indexedDB.open('raseed');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains('reference')) { db.close(); resolve(0); return; }
            const count = db.transaction('reference').objectStore('reference').count();
            count.onsuccess = () => { db.close(); resolve(count.result); };
            count.onerror = () => { db.close(); reject(count.error); };
          };
        })))
        .toBeGreaterThan(0);
      await page.getByRole('navigation', { name: arCommon.nav.label }).getByRole('link', { name: arCommon.nav.movements, exact: true }).click();
      await expect(page.getByRole('heading', { name: arMovements.entry.title, exact: true })).toBeVisible();
    });

    await test.step('offline, an issue is recorded and waits in the outbox', async () => {
      await context.setOffline(true);
      await expect(page.getByTestId('sync-status')).toHaveText(arOffline.indicator.offline);
      await page.getByRole('radio', { name: arMovements.types.ISSUE, exact: true }).click();
      await page.getByLabel(arMovements.picker.label, { exact: true }).fill(ITEM.code);
      await page.getByRole('listbox', { name: arMovements.picker.results }).getByRole('option', { name: ITEM.code }).click();
      await page.getByLabel(new RegExp(`^${arMovements.entry.qty}`)).fill('3');
      await page.getByRole('button', { name: arMovements.entry.submit, exact: true }).click();
      await expect(page.getByTestId('sync-pending')).toHaveText(counted(arOffline.indicator, 'waiting', 1));
      await expect(page.getByText(arOffline.queued.saved)).toBeVisible();
    });

    await test.step('back online, the outbox drains to 0', async () => {
      const synced = page.waitForResponse((r) => r.url().endsWith('/api/sync/commands') && r.request().method() === 'POST');
      await context.setOffline(false);
      const response = await synced;
      expect(response.status()).toBe(200);
      const body = (await response.json()) as { results: { status: string }[] };
      expect(body.results.map((r) => r.status)).toEqual(['APPLIED']);
      await expect(page.getByTestId('sync-status')).toHaveText(arOffline.indicator.online);
      await expect(page.getByTestId('sync-pending')).toHaveCount(0);
      await expect(page.getByTestId('sync-issues')).toHaveCount(0);
    });
  } finally {
    await context.close();
  }
});

test.describe('landing page prices', () => {
  // The default product locale: English, logged out.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('shows the USD reference price and the ENTERPRISE project limit', async ({ page }) => {
    await page.goto('/');
    const pricing = page.locator('#pricing');
    await expect(pricing.getByText('$230', { exact: true })).toBeVisible();
    await expect(pricing.getByText(interpolate(enLanding.pricing.upToProjects_other, { n: '5' }), { exact: true })).toBeVisible();
  });
});
