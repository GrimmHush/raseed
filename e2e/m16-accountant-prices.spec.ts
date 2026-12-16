import { request, type APIRequestContext } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };
import enReports from '../apps/web/src/locales/en/reports.json' with { type: 'json' };
import { settleTemporaryPassword } from './temporary-password.ts';

// M16 (audit-18 B5): pricing a receipt that arrived without one is the ACCOUNTANT's job (HANDOVER section 4), and
// until now only the stores manager had done it in a browser (m1-flow.spec.ts). Here an accountant, in English, opens
// the item card of their project, prices the pending receipt, and the card's totals change to what the server's
// replay of the ledger says.
//
// Everything before the accountant signs in is seeded through the API (one device per user: nobody signed in in the
// browser is ever logged in through the API). The ledger, item ACC-50 in SITE ACCOUNTS:
//   receipt 100 @ 20, then receipt 10 with no price      = 110 bags, valued 2,000.00 (provisional)
//   the accountant prices the 10 at 130                  = 110 bags, valued 3,300.00, average 30.00

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const PROJECT = 'SITE ACCOUNTS';
const ITEM = { code: 'ACC-50', nameEn: 'Cement for accounts', nameAr: 'أسمنت للحسابات', unit: 'bag' };

/** The catalogue holds i18next placeholders; the app interpolates them and so must a selector. */
const interpolate = (template: string, values: Record<string, string>): string =>
  template.replace(/{{(\w+)}}/g, (_match, key: string) => values[key] ?? '');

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

/** An English company with one project, a stores manager and an accountant, one item, a priced and an unpriced receipt. */
async function seed(): Promise<{ itemId: string; accountant: Credentials }> {
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const founder = { email: `e2e-${stamp}-m16-acc@example.com`, password: PASSWORD };
    await json(
      await api.post('/auth/signup', {
        data: { companyName: 'Accounts Contractors', name: 'M16 Founder', email: founder.email, password: PASSWORD, locale: 'en' },
      }),
      201,
    );
    const founderLogin = () => bearer(api, founder, `e2e-m16-acc-founder-${stamp}`);
    let founderAuth = await founderLogin();
    const projectId = (await json<{ id: string }>(await api.post('/projects', { headers: founderAuth, data: { name: PROJECT } }), 201)).id;
    // A new project changes what the founder's token may reach: sign in again, as m3b-flow.spec.ts does.
    founderAuth = await founderLogin();

    const user = async (slug: string, role: string): Promise<Credentials> => {
      const email = `e2e-${stamp}-m16-${slug}@example.com`;
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', { headers: founderAuth, data: { name: `M16 ${slug}`, email, role, homeProjectId: projectId, locale: 'en' } }),
        201,
      );
      // M8: the temporary password must change before the API admits anything else.
      return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-m16-settle-${stamp}-${slug}`) };
    };
    const storesManager = await user('stores', 'STORES_MANAGER');
    const accountant = await user('accountant', 'ACCOUNTANT');

    const manager = await bearer(api, storesManager, `e2e-m16-acc-sm-${stamp}`);
    const category = await json<{ id: string }>(
      await api.post('/catalog/categories', { headers: manager, data: { nameEn: 'Cement', nameAr: 'أسمنت' } }),
      201,
    );
    const itemId = (await json<{ id: string }>(
      await api.post('/catalog/items', { headers: manager, data: { ...ITEM, categoryId: category.id } }),
      201,
    )).id;
    const hourAgo = Date.now() - 60 * 60 * 1000;
    await json(
      await api.post('/movements/receipt', {
        headers: manager,
        data: { projectId, itemId, qty: '100', unitPrice: '20', occurredAt: new Date(hourAgo).toISOString() },
      }),
      201,
    );
    // Section 14: the receipt that arrives with no price at all.
    await json(
      await api.post('/movements/receipt', {
        headers: manager,
        data: { projectId, itemId, qty: '10', occurredAt: new Date(hourAgo + 10 * 60 * 1000).toISOString() },
      }),
      201,
    );
    return { itemId, accountant };
  } finally {
    await api.dispose();
  }
}

test.describe('M16: an accountant prices a pending receipt, in English', () => {
  test.use({
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:5173', localStorage: [{ name: 'raseed.locale', value: 'en' }] }] },
  });

  test('the accountant prices the receipt on the item card and the card is revalued', async ({ page }) => {
    const { itemId, accountant } = await seed();

    await test.step('the accountant signs in and lands on reports', async () => {
      await page.goto('/login');
      await page.getByLabel(enAuth.login.identifier, { exact: true }).fill(accountant.email);
      await page.getByLabel(enAuth.login.password, { exact: true }).fill(accountant.password);
      await page.getByRole('button', { name: enAuth.login.submit }).click();
      // D-100: an accountant's home is Reports.
      await expect(page.getByRole('heading', { level: 1, name: enReports.title, exact: true })).toBeVisible();
    });

    await test.step('the item card of their project is provisional, with one receipt waiting for a price', async () => {
      await page.goto(`/items/${itemId}/card`);
      await expect(page.getByTestId('balance-qty')).toHaveText('110');
      await expect(page.getByTestId('balance-value')).toHaveText('2,000.00');
      await expect(page.getByText(interpolate(enMovements.card.provisional_one, { n: '1' }))).toBeVisible();
    });

    await test.step('the accountant enters the price, and the card reads the replayed ledger', async () => {
      await page.getByRole('button', { name: enMovements.card.goToPending, exact: true }).click();
      await expect(page.locator('#card-first-price-pending')).toBeFocused();
      await page.getByRole('button', { name: enMovements.card.price.action, exact: true }).click();
      await page
        .getByLabel(interpolate(enMovements.card.price.label, { currency: enCommon.currency.KES }), { exact: true })
        .fill('130');

      const priced = page.waitForResponse(
        (r) => /\/api\/movements\/[^/]+\/price$/.test(r.url()) && r.request().method() === 'PATCH',
      );
      await page.getByRole('button', { name: enMovements.card.price.save, exact: true }).click();
      expect((await priced).status()).toBe(200);

      // 100 at 20 with 10 at 130 is 110 bags worth 3,300.00, averaging 30.00: figures only the server's replay gives.
      await expect(page.getByText(enMovements.card.price.saved)).toBeVisible();
      await expect(page.getByTestId('balance-value')).toHaveText('3,300.00');
      await expect(page.getByTestId('balance-avg')).toHaveText('30.00');
      await expect(page.getByTestId('balance-qty')).toHaveText('110');
      await expect(page.getByText(interpolate(enMovements.card.provisional_one, { n: '1' }))).toBeHidden();
      await expect(page.getByRole('button', { name: enMovements.card.price.action })).toHaveCount(0);

      // M17 (T16c): the same figures from the server after a reload, not only the live page the save left behind.
      await page.reload();
      await expect(page.getByTestId('balance-value')).toHaveText('3,300.00');
      await expect(page.getByTestId('balance-avg')).toHaveText('30.00');
      await expect(page.getByTestId('balance-qty')).toHaveText('110');
      await expect(page.getByText(interpolate(enMovements.card.provisional_one, { n: '1' }))).toBeHidden();
    });
  });
});
