import { createRequire } from 'node:module';
import { request, type APIRequestContext, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arBilling from '../apps/web/src/locales/ar/billing.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arPlatform from '../apps/web/src/locales/ar/platform.json' with { type: 'json' };
import arReports from '../apps/web/src/locales/ar/reports.json' with { type: 'json' };
import arSettings from '../apps/web/src/locales/ar/settings.json' with { type: 'json' };
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enBilling from '../apps/web/src/locales/en/billing.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };
import { databaseNameFromUrl } from './assert-test-database.ts';
import { PLATFORM_ADMIN_PASSWORD } from './global-setup.ts';
import { enrolThroughUi, platformPasswordStep } from './helpers/platform-mfa.ts';
import { settleTemporaryPassword } from './temporary-password.ts';

// The price label names the company currency (M8, R7); a new company's is KES.
const PRICE_LABEL = arMovements.entry.price.replace('{{currency}}', arCommon.currency.KES);

// M6's browser test (HANDOVER section 16, row M6), in Arabic, against the built bundle with the fake
// payment provider (PAYMENT_PROVIDER=fake, D-052):
//   1. a founder signs up and the billing page shows the trial;
//   2. the simulated clock: fixture SQL moves the trial's end into the past (the server resolves the
//      status from the stored timestamps on every request, D-048, so this IS the clock);
//   3. after a reload the READ_ONLY banner shows, the entry screen's submit is off with its reason, a
//      report export is refused without a request (D-054: useDownload refuses, it is not a disabled
//      button), and a write POSTed from the page with its own session answers 403 SUBSCRIPTION_READ_ONLY;
//   4. billing -> Renew now -> card -> the fake checkout -> Pay -> back on billing, ACTIVE, and the
//      entry screen saves a receipt;
//   5. the platform admin global-setup created (with the D-053 CLI) signs in at /platform, enrolling its
//      authenticator on the way (M10 gap 7, e2e/helpers/platform-mfa.ts), sees the company ACTIVE, and
//      records a setup fee.
//
// Two people, two browser contexts: billing is MANAGEMENT's alone and the entry screen is the stores
// manager's. Sessions are single-device (HANDOVER section 5), so the only API login here is the stores
// manager's, to seed the catalogue BEFORE he signs in in the browser; nobody signed in in a browser is
// ever logged in through the API. The trial's end is moved on the ADMIN connection, as m5-offline does
// for the plan: raseed_owner is bound by FORCE ROW LEVEL SECURITY, so it would update nothing.

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const PROJECT = 'SITE BILLING';
const ITEM = { code: 'CEM-BILL', nameEn: 'Cement billing', nameAr: 'أسمنت للفوترة', unit: 'bag' };

/** The catalogue holds i18next placeholders; the app interpolates them and so must a selector. */
const interpolate = (template: string, values: Record<string, string>): string =>
  template.replace(/{{(\w+)}}/g, (_match, key: string) => values[key] ?? '');

interface AdminClient {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  $disconnect(): Promise<void>;
}

/** The API's generated Prisma client on the ADMIN url, refused unless it names the test database (as m2-flow.spec.ts). */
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

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(arAuth.login.identifier, { exact: true }).fill(email);
  await page.getByLabel(arAuth.login.password, { exact: true }).fill(password);
  await page.getByRole('button', { name: arAuth.login.submit }).click();
  await expect(page.getByRole('heading', { name: arCommon.dashboard.title })).toBeVisible();
}

test('a trial lapses to read-only, is paid by card, and the platform admin sees it active', async ({ page: founder, browser }) => {
  // Signup, a project, a second user, two browser sessions, a payment round trip and the console.
  test.slow();

  const stamp = Date.now();
  const company = `Billing Contractors ${stamp}`;
  const founderEmail = `e2e-${stamp}-m6@example.com`;
  const managerEmail = `e2e-${stamp}-m6-stores@example.com`;
  const platformEmail = process.env.E2E_PLATFORM_ADMIN_EMAIL;
  if (!platformEmail) throw new Error('E2E_PLATFORM_ADMIN_EMAIL is set by e2e/global-setup.ts; run through playwright.config.ts');
  let managerPassword = '';
  let projectId = '';
  let itemId = '';

  const managerContext = await browser.newContext();
  const manager = await managerContext.newPage();
  const admin = adminClient();
  try {
    await test.step('the founder signs up and the billing page shows the trial', async () => {
      await founder.goto('/signup');
      await founder.getByLabel(arAuth.signup.companyName, { exact: true }).fill(company);
      await founder.getByLabel(arAuth.signup.name, { exact: true }).fill('M6 Founder');
      await founder.getByLabel(arAuth.signup.email, { exact: true }).fill(founderEmail);
      await founder.getByLabel(arAuth.signup.password, { exact: true }).fill(PASSWORD);
      await founder.getByRole('button', { name: arAuth.signup.submit }).click();

      await founder.getByRole('link', { name: arCommon.nav.billing, exact: true }).click();
      await expect(founder.getByRole('heading', { name: arBilling.page.title, level: 1 })).toBeVisible();
      await expect(founder.getByTestId('billing-status')).toContainText(arBilling.status.TRIALING);
      await expect(founder.getByTestId('billing-plan')).toContainText(arBilling.plans.BASIC);
      // A fourteen-day trial is not two days from its end, so there is no banner yet (D-054).
      await expect(founder.getByTestId('subscription-banner')).toHaveCount(0);
    });

    await test.step('the founder adds a project and a stores manager', async () => {
      await founder.getByRole('link', { name: arCommon.nav.projects, exact: true }).click();
      await founder.getByLabel(arSettings.projects.nameLabel, { exact: true }).fill(PROJECT);
      await founder.getByRole('button', { name: arSettings.projects.add }).click();
      await expect(founder.getByRole('list', { name: arSettings.projects.listLabel })).toContainText(PROJECT);

      await founder.getByRole('link', { name: arCommon.nav.users }).click();
      await founder.getByLabel(arSettings.users.nameLabel, { exact: true }).fill('M6 Stores');
      await founder.getByLabel(arSettings.users.emailLabel, { exact: true }).fill(managerEmail);
      await founder
        .getByLabel(arSettings.users.roleLabel, { exact: true })
        .selectOption({ label: arSettings.users.roles.STORES_MANAGER });
      await founder.getByRole('button', { name: arSettings.users.add }).click();
      const dialog = founder.getByRole('dialog');
      managerPassword = (await dialog.locator('code').innerText()).trim();
      expect(managerPassword).toHaveLength(16);
      await dialog.getByLabel(arSettings.users.password.confirm, { exact: true }).check();
      await dialog.getByRole('button', { name: arSettings.users.password.done, exact: true }).click();
    });

    await test.step('the stores manager seeds an item through the API, then signs in in his own browser', async () => {
      // His only API session, ended by the browser sign-in below (single device).
      const api = await request.newContext({ baseURL: API });
      try {
        // M8: the temporary password must change before the API admits anything else.
        managerPassword = await settleTemporaryPassword(api, managerEmail, managerPassword, `e2e-m6-settle-${stamp}`);
        const login = await json<{ accessToken: string }>(
          await api.post('/auth/login', { data: { identifier: managerEmail, password: managerPassword, deviceId: `e2e-m6-seed-${stamp}` } }),
          200,
        );
        const headers = { authorization: `Bearer ${login.accessToken}` };
        const projects = await json<{ projects: { id: string; name: string }[] }>(await api.get('/projects', { headers }), 200);
        projectId = projects.projects.find((p) => p.name === PROJECT)!.id;
        const category = await json<{ id: string }>(
          await api.post('/catalog/categories', { headers, data: { nameEn: 'Building', nameAr: 'مواد بناء' } }),
          201,
        );
        itemId = (await json<{ id: string }>(
          await api.post('/catalog/items', { headers, data: { ...ITEM, categoryId: category.id } }),
          201,
        )).id;
      } finally {
        await api.dispose();
      }
      await signIn(manager, managerEmail, managerPassword);
    });

    await test.step('the simulated clock moves the trial end into the past', async () => {
      const moved = await admin.$executeRawUnsafe(
        `UPDATE subscriptions SET "trialEndsAt" = now() - interval '1 minute'
          WHERE "companyId" = (SELECT id FROM companies WHERE name = $1)`,
        company,
      );
      expect(moved).toBe(1);
    });

    await test.step('after a reload the company is read-only: banner, entry screen, exports and the API', async () => {
      await founder.reload();
      const banner = founder.getByTestId('subscription-banner');
      await expect(banner).toContainText(arBilling.banner.readOnly);
      // MANAGEMENT is sent to billing from the banner (D-054); the page agrees.
      await banner.getByRole('link', { name: arBilling.banner.goToBilling }).click();
      await expect(founder.getByTestId('billing-status')).toContainText(arBilling.status.READ_ONLY);

      // A report export is refused in the page, with its reason, and no download request is made (D-049, D-054).
      await founder.getByRole('navigation', { name: arCommon.nav.label }).getByRole('link', { name: arCommon.nav.reports }).click();
      const exportRequests: string[] = [];
      founder.on('request', (r) => { if (/\/api\/reports\/[^/?]+\.(pdf|xlsx)/.test(r.url())) exportRequests.push(r.url()); });
      await founder.getByRole('button', { name: arReports.pdf }).click();
      await expect(founder.getByText(arBilling.readOnly.download)).toBeVisible();
      await founder.getByRole('button', { name: arReports.excel }).click();
      expect(exportRequests).toEqual([]);

      // The stores manager's entry screen: the banner (he is told to ask his manager), and submit is off with its reason.
      // The bearer the page itself sends is captured on the way, for the direct POST below.
      const authorized = manager.waitForRequest((r) => r.url().includes('/api/') && Boolean(r.headers().authorization));
      await manager.goto('/movements/new');
      const authorization = (await authorized).headers().authorization!;
      await expect(manager.getByTestId('subscription-banner')).toContainText(arBilling.banner.askManager);
      await expect(manager.getByTestId('read-only-reason')).toContainText(arBilling.readOnly.reason);
      await expect(manager.getByRole('button', { name: arMovements.entry.submit, exact: true })).toBeDisabled();

      // The server decides (D-049): a receipt he may otherwise write, POSTed from his page with his session.
      const refused = await manager.evaluate(
        async ({ authorization, body }) => {
          const res = await fetch('/api/movements/receipt', {
            method: 'POST',
            headers: { authorization, 'content-type': 'application/json' },
            body: JSON.stringify(body),
          });
          return { status: res.status, body: (await res.json()) as { code?: string } };
        },
        { authorization, body: { projectId, itemId, qty: '1', unitPrice: '10', occurredAt: new Date().toISOString() } },
      );
      expect(refused.status).toBe(403);
      expect(refused.body.code).toBe('SUBSCRIPTION_READ_ONLY');
    });

    await test.step('the founder renews by card through the fake checkout and the company is active again', async () => {
      await founder.getByRole('link', { name: arCommon.nav.billing, exact: true }).click();
      await expect(founder.getByTestId('billing-status')).toContainText(arBilling.status.READ_ONLY);
      await founder.getByRole('button', { name: arBilling.actions.renewNow }).click();

      const panel = founder.getByRole('region', { name: new RegExp(interpolate(arBilling.pay.region, { number: '.+' })) });
      await panel.getByLabel(arBilling.pay.card, { exact: true }).check();
      await panel.getByRole('button', { name: arBilling.pay.continueCard }).click();

      await founder.waitForURL(/\/billing\/fake-checkout\?ref=/);
      await expect(founder.getByRole('heading', { name: arBilling.fake.title })).toBeVisible();
      await founder.getByRole('button', { name: arBilling.fake.pay, exact: true }).click();

      await founder.waitForURL(/\/settings\/billing$/);
      await expect(founder.getByTestId('billing-status')).toContainText(arBilling.status.ACTIVE);
      await expect(founder.getByRole('table', { name: arBilling.invoices.title })).toContainText(arBilling.invoices.status_PAID);
      // The banner goes with the read-only state, without a reload.
      await expect(founder.getByTestId('subscription-banner')).toHaveCount(0);
    });

    await test.step('the entry screen works again: the stores manager saves a receipt', async () => {
      await manager.reload();
      await expect(manager.getByTestId('subscription-banner')).toHaveCount(0);
      await manager.getByRole('radio', { name: arMovements.types.RECEIPT, exact: true }).click();
      await manager.getByLabel(arMovements.picker.label, { exact: true }).fill(ITEM.code);
      await manager.getByRole('listbox', { name: arMovements.picker.results }).getByRole('option', { name: ITEM.code }).click();
      await manager.getByLabel(new RegExp(`^${arMovements.entry.qty}`)).fill('10');
      await manager.getByLabel(PRICE_LABEL, { exact: true }).fill('800');
      const created = manager.waitForResponse((r) => /\/api\/movements\/receipt$/.test(r.url()) && r.request().method() === 'POST');
      await manager.getByRole('button', { name: arMovements.entry.submit, exact: true }).click();
      expect((await created).status()).toBe(201);
      await expect(manager.getByText(arMovements.entry.saved)).toBeVisible();
    });

    await test.step('the platform admin sees the company active and records a setup fee', async () => {
      const consoleContext = await browser.newContext();
      try {
        const ops = await consoleContext.newPage();
        await platformPasswordStep(ops, platformEmail, PLATFORM_ADMIN_PASSWORD);
        await enrolThroughUi(ops);

        const row = ops.getByRole('row').filter({ hasText: company });
        await expect(row).toHaveCount(1);
        await expect(row).toContainText(arPlatform.status.ACTIVE);
        await row.getByRole('link', { name: company }).click();

        await expect(ops.getByRole('heading', { name: company, level: 1 })).toBeVisible();
        await ops.getByRole('button', { name: arPlatform.detail.setupFee.title, exact: true }).click();
        const fee = ops.getByRole('dialog', { name: arPlatform.detail.setupFee.title });
        await fee.getByRole('button', { name: interpolate(arPlatform.detail.setupFee.suggestWithout, { amount: '20,000' }) }).click();
        await expect(fee.getByLabel(arPlatform.detail.setupFee.amount, { exact: true })).toHaveValue('20000');
        await fee.getByLabel(arPlatform.detail.record.reference, { exact: true }).fill(`BANK-${stamp}`);
        const recorded = ops.waitForResponse((r) => /\/api\/platform\/companies\/[^/]+\/setup-fee$/.test(r.url()));
        await fee.getByRole('button', { name: arPlatform.detail.setupFee.submit }).click();
        expect((await recorded).status()).toBe(201);
        await expect(fee).toHaveCount(0);
        await expect(ops.getByRole('status').filter({ hasText: arPlatform.detail.setupFee.done })).toBeVisible();
        // The detail re-reads: the renewal invoice and the PAID setup fee, and the payment under its reference.
        const invoices = ops.getByRole('region', { name: arPlatform.detail.invoices, exact: true });
        await expect(invoices.locator('tbody tr')).toHaveCount(2);
        await expect(invoices.locator('tbody tr').filter({ hasText: interpolate(arPlatform.kes, { amount: '20,000' }) })).toContainText(arPlatform.invoiceStatus.PAID);
        await expect(ops.getByRole('region', { name: arPlatform.detail.payments, exact: true })).toContainText(`BANK-${stamp}`);
      } finally {
        await consoleContext.close();
      }
    });
  } finally {
    await admin.$disconnect();
    await managerContext.close();
  }
});

// M16 (audit-18 B6): the GRACE step the test above never reaches. A paid period that ended less than GRACE_DAYS (5)
// ago resolves to GRACE (D-048): every role sees a red banner with the days left until read-only, and writes still go
// through. In English, with a company of its own, so the trial-to-paid story above is left as it is. The status is
// moved on the ADMIN connection as above: ACTIVE with `periodEndsAt` a minute in the past, which the server resolves
// on every request to GRACE with 5 x 24 h less a minute to go, shown as 5 days.
test.describe('M6: a payment overdue (GRACE), in English', () => {
  test.use({
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:5173', localStorage: [{ name: 'raseed.locale', value: 'en' }] }] },
  });

  test('the grace banner shows the days left, and the stores manager still records a receipt', async ({ page }) => {
    const stamp = Date.now();
    const company = `Grace Contractors ${stamp}`;
    const item = { code: 'CEM-GRACE', nameEn: 'Cement grace', nameAr: 'أسمنت للمهلة', unit: 'bag' };
    const manager = { email: `e2e-${stamp}-m6-grace-stores@example.com`, password: '' };

    const api = await request.newContext({ baseURL: API });
    try {
      const founderEmail = `e2e-${stamp}-m6-grace@example.com`;
      await json(
        await api.post('/auth/signup', { data: { companyName: company, name: 'Grace Founder', email: founderEmail, password: PASSWORD, locale: 'en' } }),
        201,
      );
      const founderLogin = async () => ({
        authorization: `Bearer ${(await json<{ accessToken: string }>(
          await api.post('/auth/login', { data: { identifier: founderEmail, password: PASSWORD, deviceId: `e2e-m6-grace-founder-${stamp}` } }),
          200,
        )).accessToken}`,
      });
      let founder = await founderLogin();
      const projectId = (await json<{ id: string }>(await api.post('/projects', { headers: founder, data: { name: PROJECT } }), 201)).id;
      founder = await founderLogin();
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', {
          headers: founder,
          data: { name: 'Grace Stores', email: manager.email, role: 'STORES_MANAGER', homeProjectId: projectId, locale: 'en' },
        }),
        201,
      );
      // M8: the temporary password must change before the API admits anything else.
      manager.password = await settleTemporaryPassword(api, manager.email, created.temporaryPassword, `e2e-m6-grace-settle-${stamp}`);
      // His only API session, ended by the browser sign-in below (single device).
      const login = await json<{ accessToken: string }>(
        await api.post('/auth/login', { data: { identifier: manager.email, password: manager.password, deviceId: `e2e-m6-grace-seed-${stamp}` } }),
        200,
      );
      const headers = { authorization: `Bearer ${login.accessToken}` };
      const category = await json<{ id: string }>(
        await api.post('/catalog/categories', { headers, data: { nameEn: 'Building', nameAr: 'مواد بناء' } }),
        201,
      );
      await json(await api.post('/catalog/items', { headers, data: { ...item, categoryId: category.id } }), 201);
    } finally {
      await api.dispose();
    }

    await test.step('the stores manager signs in during the trial: no banner', async () => {
      await page.goto('/login');
      await page.getByLabel(enAuth.login.identifier, { exact: true }).fill(manager.email);
      await page.getByLabel(enAuth.login.password, { exact: true }).fill(manager.password);
      await page.getByRole('button', { name: enAuth.login.submit }).click();
      await expect(page.getByRole('heading', { name: enCommon.dashboard.title })).toBeVisible();
      await expect(page.getByTestId('subscription-banner')).toHaveCount(0);
    });

    await test.step('the simulated clock: a paid period that ended a minute ago', async () => {
      const admin = adminClient();
      try {
        const moved = await admin.$executeRawUnsafe(
          `UPDATE subscriptions
              SET status = 'ACTIVE', "trialEndsAt" = NULL, "graceEndsAt" = NULL,
                  "periodStartsAt" = now() - interval '1 month' - interval '1 minute',
                  "periodEndsAt" = now() - interval '1 minute'
            WHERE "companyId" = (SELECT id FROM companies WHERE name = $1)`,
          company,
        );
        expect(moved).toBe(1);
      } finally {
        await admin.$disconnect();
      }
    });

    await test.step('on the next page load the red grace banner counts the days to read-only, and a receipt is still recorded', async () => {
      await page.goto('/movements/new');
      const banner = page.getByTestId('subscription-banner');
      await expect(banner).toContainText(interpolate(enBilling.banner.grace_other, { count: '5' }));
      await expect(banner).toHaveAttribute('data-tone', 'danger');
      // Not management: told to ask their manager rather than sent to billing (D-054).
      await expect(banner).toContainText(enBilling.banner.askManager);
      await expect(page.getByTestId('read-only-reason')).toHaveCount(0);

      await page.getByRole('radio', { name: enMovements.types.RECEIPT, exact: true }).click();
      await page.getByLabel(enMovements.picker.label, { exact: true }).fill(item.code);
      await page.getByRole('listbox', { name: enMovements.picker.results }).getByRole('option', { name: item.code }).click();
      await page.getByLabel(new RegExp(`^${enMovements.entry.qty}`)).fill('10');
      await page.getByLabel(interpolate(enMovements.entry.price, { currency: enCommon.currency.KES }), { exact: true }).fill('800');
      const created = page.waitForResponse((r) => /\/api\/movements\/receipt$/.test(r.url()) && r.request().method() === 'POST');
      await page.getByRole('button', { name: enMovements.entry.submit, exact: true }).click();
      expect((await created).status()).toBe(201);
      await expect(page.getByText(enMovements.entry.saved)).toBeVisible();
    });
  });
});
