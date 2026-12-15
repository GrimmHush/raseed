import { request, type APIRequestContext, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enErrors from '../apps/web/src/locales/en/errors.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };
import enOffline from '../apps/web/src/locales/en/offline.json' with { type: 'json' };
import { settleTemporaryPassword } from './temporary-password.ts';

// M16 (audit-16 L41): "site work continues during short API outages". m5-offline.spec.ts covers the browser going
// offline (context.setOffline); this covers the other outage, the one Railway's proxy produces when the API is down:
// the browser stays online and every /api request is answered 502. M13-h's design (apps/web/src/offline/connectivity.ts
// and AuthProvider.checkConnection): a 502 while navigator.onLine sends two pings ~3 s apart, both fail, and the app
// enters offline mode; entries then go to the outbox. When the API answers again, the re-ping (15 s, then 30 s) or the
// sync engine's backoff retry (30 s) reconnects and the outbox syncs, with nobody touching anything.
//
// Service workers are blocked so the route sees every request the page makes. The worker never handles /api (D-047),
// and it only controls a page after a reload, which this test never makes, so nothing it would do is lost.
//
// The ledger, item OUT-50 in SITE OUTAGE: seeded receipt 20 @ 10; the storekeeper's online receipt 5 (the negative
// control: no route, no offline mode); her receipt 3, whose POST landed but whose answer the proxy turned into a 502
// before the indicator flipped (final review I3: queued under the id it carried, answered DUPLICATE at sync, recorded
// once); her receipt 7 queued during the outage and synced after it = 35.

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const PROJECT = 'SITE OUTAGE';
const ITEM = { code: 'OUT-50', nameEn: 'Cement outage', nameAr: 'أسمنت للانقطاع', unit: 'bag' };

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

interface Seeded { projectId: string; itemId: string; storekeeper: Credentials; storesManager: Credentials }

/** An English company: one project, a storekeeper and a stores manager on it, one item with 20 in stock. */
async function seed(): Promise<Seeded> {
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const founder = { email: `e2e-${stamp}-outage@example.com`, password: PASSWORD };
    await json(
      await api.post('/auth/signup', {
        data: { companyName: 'Outage Contractors', name: 'Outage Founder', email: founder.email, password: PASSWORD, locale: 'en' },
      }),
      201,
    );
    const founderLogin = () => bearer(api, founder, `e2e-outage-founder-${stamp}`);
    let founderAuth = await founderLogin();
    const projectId = (await json<{ id: string }>(await api.post('/projects', { headers: founderAuth, data: { name: PROJECT } }), 201)).id;
    founderAuth = await founderLogin();

    const user = async (slug: string, role: string): Promise<Credentials> => {
      const email = `e2e-${stamp}-outage-${slug}@example.com`;
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', { headers: founderAuth, data: { name: `Outage ${slug}`, email, role, homeProjectId: projectId, locale: 'en' } }),
        201,
      );
      // M8: the temporary password must change before the API admits anything else.
      return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-outage-settle-${stamp}-${slug}`) };
    };
    const storekeeper = await user('sk', 'STOREKEEPER');
    const storesManager = await user('stores', 'STORES_MANAGER');

    const manager = await bearer(api, storesManager, `e2e-outage-sm-${stamp}`);
    const category = await json<{ id: string }>(
      await api.post('/catalog/categories', { headers: manager, data: { nameEn: 'Cement', nameAr: 'أسمنت' } }),
      201,
    );
    const itemId = (await json<{ id: string }>(
      await api.post('/catalog/items', { headers: manager, data: { ...ITEM, categoryId: category.id } }),
      201,
    )).id;
    await json(
      await api.post('/movements/receipt', {
        headers: manager,
        data: { projectId, itemId, qty: '20', unitPrice: '10', occurredAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() },
      }),
      201,
    );
    return { projectId, itemId, storekeeper, storesManager };
  } finally {
    await api.dispose();
  }
}

/** Fills a receipt on the entry screen (no price: the project does not let a storekeeper enter one). */
async function fillReceipt(page: Page, qty: string): Promise<void> {
  await page.getByRole('radio', { name: enMovements.types.RECEIPT, exact: true }).click();
  // One project, so the project select has already chosen it.
  await page.getByLabel(enMovements.picker.label, { exact: true }).fill(ITEM.code);
  await page.getByRole('listbox', { name: enMovements.picker.results }).getByRole('option', { name: ITEM.code }).click();
  await page.getByLabel(new RegExp(`^${enMovements.entry.qty}`)).fill(qty);
}

/** The rows of the reference cache (D-045) in this origin's IndexedDB: what the entry screen works from offline. */
const referenceRows = (page: Page) => page.evaluate(() => new Promise<number>((resolve, reject) => {
  const open = indexedDB.open('raseed');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains('reference')) { db.close(); resolve(0); return; }
    const count = db.transaction('reference').objectStore('reference').count();
    count.onsuccess = () => { db.close(); resolve(count.result); };
    count.onerror = () => { db.close(); reject(count.error); };
  };
}));

const isReceiptPost = (r: { url(): string; request(): { method(): string } }) =>
  /\/api\/movements\/receipt$/.test(r.url()) && r.request().method() === 'POST';

const isSyncPost = (r: { url(): string; request(): { method(): string }; status(): number }) =>
  r.url().endsWith('/api/sync/commands') && r.request().method() === 'POST' && r.status() === 200;

const BAD_GATEWAY = { status: 502, contentType: 'text/html', body: '<h1>502 Bad Gateway</h1>' };

test.describe('offline mode when the API is down and the browser online, in English', () => {
  test.use({
    serviceWorkers: 'block',
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:5173', localStorage: [{ name: 'raseed.locale', value: 'en' }] }] },
  });

  test('a receipt queues while every /api request answers 502, and syncs on its own once the API is back', async ({ page }) => {
    // Two sync backoff waits (up to 30 s each: after the I3 step and after the outage) plus two pings 3 s apart to go
    // offline: about 70 s locally, so the 90 s of test.slow() is too thin for a CI runner.
    test.setTimeout(240_000);
    const seeded = await seed();

    await test.step('the storekeeper signs in online and the reference cache loads', async () => {
      await page.goto('/login');
      await page.getByLabel(enAuth.login.identifier, { exact: true }).fill(seeded.storekeeper.email);
      await page.getByLabel(enAuth.login.password, { exact: true }).fill(seeded.storekeeper.password);
      await page.getByRole('button', { name: enAuth.login.submit }).click();
      // D-100: a storekeeper's home is the entry screen.
      await expect(page.getByRole('heading', { name: enMovements.entry.title, exact: true })).toBeVisible();
      await expect(page.getByTestId('sync-status')).toHaveText(enOffline.indicator.online);
      // The reference table is written after the response is read; wait for the cache, not the network.
      await expect.poll(() => referenceRows(page)).toBeGreaterThan(0);
    });

    await test.step('negative control: with the API up, a receipt is recorded directly and the app stays online', async () => {
      await fillReceipt(page, '5');
      const created = page.waitForResponse(isReceiptPost);
      await page.getByRole('button', { name: enMovements.entry.submit, exact: true }).click();
      expect((await created).status()).toBe(201);
      await expect(page.getByText(enMovements.entry.saved)).toBeVisible();
      await expect(page.getByTestId('sync-status')).toHaveText(enOffline.indicator.online);
      await expect(page.getByTestId('sync-pending')).toHaveCount(0);
      await page.getByRole('button', { name: enMovements.entry.confirm.recordAnother, exact: true }).click();
    });

    await test.step('I3: a 502 before the indicator flips queues the receipt, shows no error, and it syncs once', async () => {
      // The proxy loses the answer to a POST the API did record: the request goes through, the browser gets a 502.
      // Only this POST and the sync POST are answered 502; the liveness ping still answers, so the app stays online.
      let landed = 0;
      await page.route('**/api/movements/receipt', async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        const real = await route.fetch();
        if (real.status() === 201) landed += 1;
        return route.fulfill(BAD_GATEWAY);
      });
      // Held until the gateway is back, so the sync below is the one after it.
      await page.route('**/api/sync/commands', (route) => (route.request().method() === 'POST' ? route.fulfill(BAD_GATEWAY) : route.continue()));
      await fillReceipt(page, '3');
      await expect(page.getByTestId('sync-status')).toHaveText(enOffline.indicator.online);
      await page.getByRole('button', { name: enMovements.entry.submit, exact: true }).click();

      await expect(page.getByText(enOffline.queued.saved)).toBeVisible();
      await expect(page.getByText(enErrors.INTERNAL)).toHaveCount(0);
      await expect(page.getByTestId('sync-pending')).toHaveText(interpolate(enOffline.indicator.waiting_one, { count: '1' }));
      expect(landed).toBe(1);
      // Inside the window: the indicator never flipped.
      await expect(page.getByTestId('sync-status')).toHaveText(enOffline.indicator.online);

      // The gateway is back: the sync engine's backoff retry (30 s) sends the queued receipt under the id its POST
      // carried, and the server answers DUPLICATE: it already holds that receipt.
      const synced = page.waitForResponse(isSyncPost, { timeout: 90_000 });
      await page.unroute('**/api/movements/receipt');
      await page.unroute('**/api/sync/commands');
      const response = await synced;
      const body = (await response.json()) as { results: { status: string }[] };
      expect(body.results.map((r) => r.status)).toEqual(['DUPLICATE']);
      expect((response.request().postDataJSON() as { commands: { payload: { qty?: string } }[] }).commands[0]!.payload.qty).toBe('3');
      await expect(page.getByTestId('sync-pending')).toHaveCount(0);
      await expect(page.getByTestId('sync-issues')).toHaveCount(0);
    });

    await test.step('the API goes down behind its proxy: the next requests answer 502 and the pings put the app offline', async () => {
      const gateway: string[] = [];
      await page.route('**/api/**', (route) => {
        gateway.push(new URL(route.request().url()).pathname);
        return route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>502 Bad Gateway</h1>' });
      });
      // The browser itself still says online: this is not context.setOffline.
      expect(await page.evaluate(() => navigator.onLine)).toBe(true);
      // The entry screen's own requests while the item is chosen answer 502, and that starts the pings. The receipt is
      // submitted only once the app is offline, so which request comes first cannot decide whether it is posted or queued.
      await fillReceipt(page, '7');
      // Two failed pings PING_CONFIRM_MS (3 s) apart, each with up to PING_TIMEOUT_MS (4 s): well inside 15 s.
      await expect(page.getByTestId('sync-status')).toHaveText(enOffline.indicator.offline, { timeout: 15_000 });
      // The way it went offline: the liveness ping, answered 502 like everything else.
      expect(gateway).toContain('/api/health/live');
      expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    });

    await test.step('the receipt is saved on the device and waits to sync, with no request for it', async () => {
      const posted: string[] = [];
      page.on('request', (r) => { if (/\/api\/movements\/receipt$/.test(r.url()) && r.method() === 'POST') posted.push(r.url()); });
      await page.getByRole('button', { name: enMovements.entry.submit, exact: true }).click();
      await expect(page.getByText(enOffline.queued.saved)).toBeVisible();
      await expect(page.getByTestId('sync-pending')).toHaveText(interpolate(enOffline.indicator.waiting_one, { count: '1' }));
      // Offline mode queues instead of posting (MovementEntry: mustQueue when !online).
      expect(posted).toEqual([]);
    });

    await test.step('the API comes back: with no action from her, the app reconnects and the outbox syncs', async () => {
      const synced = page.waitForResponse(isSyncPost, { timeout: 90_000 });
      await page.unroute('**/api/**');
      const response = await synced;
      const body = (await response.json()) as { results: { status: string }[] };
      expect(body.results.map((r) => r.status)).toEqual(['APPLIED']);
      expect((response.request().postDataJSON() as { commands: { payload: { qty?: string } }[] }).commands[0]!.payload.qty).toBe('7');

      await expect(page.getByTestId('sync-status')).toHaveText(enOffline.indicator.online);
      await expect(page.getByTestId('sync-pending')).toHaveCount(0);
      await expect(page.getByTestId('sync-issues')).toHaveCount(0);
    });

    await test.step('the server holds each receipt once: 20 + 5 + 3 + 7', async () => {
      // As the stores manager: a login as the storekeeper would end her browser session.
      const api = await request.newContext({ baseURL: API });
      try {
        const auth = await bearer(api, seeded.storesManager, `e2e-outage-check-${Date.now()}`);
        const balance = await json<{ qty: string }>(
          await api.get(`/stock/balance?itemId=${seeded.itemId}&projectId=${seeded.projectId}`, { headers: auth }),
          200,
        );
        expect(balance.qty).toBe('35');
        // I3: the receipt of 3 was recorded once, by its POST; the replay at sync was answered DUPLICATE.
        const card = await json<{ rows: { qty: string; direction: string }[]; nextCursor: string | null }>(
          await api.get(`/items/${seeded.itemId}/card?projectId=${seeded.projectId}`, { headers: auth }),
          200,
        );
        expect(card.nextCursor).toBeNull();
        expect(card.rows.filter((r) => Number(r.qty) === 3)).toHaveLength(1);
        expect(card.rows.map((r) => Number(r.qty)).sort((a, b) => a - b)).toEqual([3, 5, 7, 20]);
      } finally {
        await api.dispose();
      }
    });
  });
});
