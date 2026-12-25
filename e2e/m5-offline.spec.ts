import { createRequire } from 'node:module';
import { request, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { homeHeading } from './helpers/home.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arErrors from '../apps/web/src/locales/ar/errors.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arOffline from '../apps/web/src/locales/ar/offline.json' with { type: 'json' };
import arTransfers from '../apps/web/src/locales/ar/transfers.json' with { type: 'json' };
import { databaseNameFromUrl } from './assert-test-database.ts';
import { settleTemporaryPassword } from './temporary-password.ts';

// The price label names the company currency (M8, R7); a new company's is KES.
const PRICE_LABEL = arMovements.entry.price.replace('{{currency}}', arCommon.currency.KES);

// M5's airplane-mode test (HANDOVER section 16, row M5: "record 10 movements offline, reconnect, all
// sync or surface issues"), in Arabic, against the built bundle and its service worker
// (playwright.config.ts serves `vite preview`). A storekeeper signs in online, the reference cache
// loads and the service worker takes control; the context goes offline; ten movements are recorded
// (receipts, issues and one return against a cached source); a reload while offline opens the app in
// offline mode with the outbox intact (cold start, D-046); a transfer dispatched to her project before
// she went offline is received from the cache; and on reconnect everything syncs except one issue,
// which comes back as an INSUFFICIENT_STOCK sync issue, is edited to a smaller quantity, retried, and
// syncs. The final balances are read from the API.
//
// The refused issue is amendment B8's case. The storekeeper's offline issue of 70 is recorded first
// (B8's "10:00"); meanwhile the stores manager, online, issues 60 of the same item from the same
// project through the API (B8's "14:00"), and then receives 50 more. At sync the issue is judged on its
// own (D-044): the current balance covers 70, so the online pre-check passes, but the issue lands at
// its recorded instant, BEFORE the stores manager's issue, and would leave that later issue short.
// The server refuses it with the added-negative shape `{negativeAt, addedAt}`
// (ValuationService.assertNoNewNegatives), which the sync page renders as `reasons.insufficientLater`.
// Without the later receipt the refusal would be the pre-check shape `{available, requested}`: every
// other movement on this ledger at sync time is either earlier than the offline issue or queued after
// it, so only an online movement after "14:00" can make the pre-check pass and the replay fail.
// Real time orders the two issues; the browser clock is not faked, because a future instant is refused
// and the cache's staleness is measured on the device clock.
//
// Sessions are single-device (HANDOVER section 5): the storekeeper is never logged in through the API
// once she is signed in in the browser. Everything the API does after that is done as the stores
// manager. The ADMIN connection is used for one thing, as in m2-flow.spec.ts: moving the company onto
// a plan with two projects, which a transfer needs.
//
// The ledger, item CEM-OFF in SITE OFFLINE (the storekeeper's project), with I = issue, R = receipt:
//   seeded online:  R 100, I 10 (the return's source)                                   =  90
//   offline (1-10): R 20, I 70 (refused), I 5, R 6, I 3, and a return of 4 from the I 10
//   meanwhile:      stores manager I 60, then R 50
//   offline (11):   transfer in 20 from SITE MAIN
//   after retry:    the I 70 becomes I 30
//   final:          90 + 20 - 30 - 5 + 6 - 3 + 4 - 60 + 50 + 20                          =  92
// Item SAND-OFF in SITE OFFLINE: R 50 seeded; offline I 5, R 10, I 3, I 2 = 50.
// Item CEM-OFF in SITE MAIN: R 40 seeded, transfer out 20 = 20.

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const PROJECT = 'SITE OFFLINE';
const PROJECT_MAIN = 'SITE MAIN';
const CEMENT = { code: 'CEM-OFF', nameEn: 'Cement offline', nameAr: 'أسمنت للعمل دون اتصال', unit: 'bag' };
const SAND = { code: 'SAND-OFF', nameEn: 'Sand offline', nameAr: 'رمل للعمل دون اتصال', unit: 'm3' };
const TIME_ZONE = 'Africa/Nairobi';

/** The catalogue holds i18next placeholders; the app interpolates them and so must a selector. */
const interpolate = (template: string, values: Record<string, string>): string =>
  template.replace(/{{(\w+)}}/g, (_match, key: string) => values[key] ?? '');

/** What the app wraps a user-supplied name in, so it cannot reorder an Arabic sentence. */
const isolate = (name: string) => `⁨${name}⁩`;

/** A counted string as i18next renders it: Arabic has six plural forms, chosen by the same Intl rules. */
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

interface Credentials { email: string; password: string }
interface Seeded {
  projectId: string;
  mainProjectId: string;
  cementId: string;
  sandId: string;
  transferId: string;
  storekeeper: Credentials;
  storesManager: Credentials;
}

async function json<T>(response: Awaited<ReturnType<APIRequestContext['post']>>, status: number): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return (await response.json()) as T;
}

/**
 * A token from a login on a named device. Sessions are single-device, so this is only ever done for
 * a user who is not signed in in the browser at that moment: it would end that browser session.
 */
async function bearer(api: APIRequestContext, who: Credentials, deviceId: string): Promise<{ authorization: string }> {
  const login = await json<{ accessToken: string }>(
    await api.post('/auth/login', { data: { identifier: who.email, password: who.password, deviceId } }),
    200,
  );
  return { authorization: `Bearer ${login.accessToken}` };
}

/** One API session as one user, on a context of its own. */
async function asUser<T>(who: Credentials, deviceId: string, run: (api: APIRequestContext, auth: { authorization: string }) => Promise<T>): Promise<T> {
  const api = await request.newContext({ baseURL: API });
  try {
    return await run(api, await bearer(api, who, deviceId));
  } finally {
    await api.dispose();
  }
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000).toISOString();

/**
 * Two projects, a storekeeper on SITE OFFLINE and a stores manager, two items, the opening stock, the
 * issue the offline return will name as its source, and a transfer of 20 bags dispatched from SITE MAIN
 * to SITE OFFLINE: all before the storekeeper signs in, so all of it is in her first reference download.
 */
async function seed(admin: AdminClient): Promise<Seeded> {
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const founderEmail = `e2e-${stamp}-m5@example.com`;
    const signup = await json<{ company: { id: string } }>(
      await api.post('/auth/signup', {
        data: { companyName: 'Offline Contractors', name: 'M5 Founder', email: founderEmail, password: PASSWORD, locale: 'ar' },
      }),
      201,
    );
    const founderLogin = () => bearer(api, { email: founderEmail, password: PASSWORD }, `e2e-founder-${stamp}`);
    let founder = await founderLogin();
    // BASIC allows one project; a transfer needs two. Billing is M6, so the plan is set directly.
    await admin.$executeRawUnsafe(`UPDATE subscriptions SET "planId" = 'PROFESSIONAL' WHERE "companyId" = $1::uuid`, signup.company.id);

    const project = async (name: string) =>
      (await json<{ id: string }>(await api.post('/projects', { headers: founder, data: { name } }), 201)).id;
    const projectId = await project(PROJECT);
    // The first project becomes the founder's home project, so the token's claim is stale until a new login.
    founder = await founderLogin();
    const mainProjectId = await project(PROJECT_MAIN);
    // The storekeeper prices her own receipts, so none of them waits for a price (section 4).
    await json(await api.patch(`/projects/${projectId}`, { headers: founder, data: { storekeeperCanEnterPrices: true } }), 200);

    const user = async (slug: string, role: string): Promise<Credentials> => {
      const email = `e2e-${stamp}-${slug}@example.com`;
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', { headers: founder, data: { name: `M5 ${slug}`, email, role, homeProjectId: projectId } }),
        201,
      );
      // M8: the temporary password must change before the API admits anything else.
      return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-settle-${stamp}-${slug}`) };
    };
    const storekeeper = await user('sk', 'STOREKEEPER');
    const storesManager = await user('stores', 'STORES_MANAGER');

    const manager = await bearer(api, storesManager, `e2e-seed-sm-${stamp}`);
    const category = await json<{ id: string }>(
      await api.post('/catalog/categories', { headers: manager, data: { nameEn: 'Building', nameAr: 'مواد بناء' } }),
      201,
    );
    const item = async (spec: typeof CEMENT) =>
      (await json<{ id: string }>(
        await api.post('/catalog/items', {
          headers: manager,
          data: { code: spec.code, nameEn: spec.nameEn, nameAr: spec.nameAr, categoryId: category.id, unit: spec.unit },
        }),
        201,
      )).id;
    const cementId = await item(CEMENT);
    const sandId = await item(SAND);

    const post = async (path: string, data: Record<string, unknown>) => json<{ id: string }>(await api.post(path, { headers: manager, data }), 201);
    await post('/movements/receipt', { projectId, itemId: cementId, qty: '100', unitPrice: '10', occurredAt: minutesAgo(120) });
    await post('/movements/receipt', { projectId, itemId: sandId, qty: '50', unitPrice: '5', occurredAt: minutesAgo(120) });
    await post('/movements/receipt', { projectId: mainProjectId, itemId: cementId, qty: '40', unitPrice: '10', occurredAt: minutesAgo(120) });
    // The source the offline return names: the reference carries it as a returnable issue (B4).
    await post('/movements/issue', { projectId, itemId: cementId, qty: '10', occurredAt: minutesAgo(90) });
    const transfer = await post('/transfers', {
      fromProjectId: mainProjectId,
      toProjectId: projectId,
      occurredAt: minutesAgo(60),
      lines: [{ itemId: cementId, qty: '20' }],
    });
    return { projectId, mainProjectId, cementId, sandId, transferId: transfer.id, storekeeper, storesManager };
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

interface Entry {
  type: keyof typeof arMovements.types;
  item: typeof CEMENT;
  qty: string;
  price?: string;
  /** A return from site: picks the first cached returnable issue and this reason. */
  returnReason?: keyof typeof arMovements.entry.returnReasons;
}

/** Records one movement on the entry screen while offline and waits for the outbox to hold `expectWaiting`. */
async function recordOffline(page: Page, entry: Entry, expectWaiting: number): Promise<void> {
  await page.getByRole('radio', { name: arMovements.types[entry.type], exact: true }).click();
  // The storekeeper has one project, so the project select has already chosen it.
  await page.getByLabel(arMovements.picker.label, { exact: true }).fill(entry.item.code);
  await page.getByRole('listbox', { name: arMovements.picker.results }).getByRole('option', { name: entry.item.code }).click();
  await page.getByLabel(new RegExp(`^${arMovements.entry.qty}`)).fill(entry.qty);
  if (entry.price !== undefined) await page.getByLabel(PRICE_LABEL, { exact: true }).fill(entry.price);
  if (entry.returnReason !== undefined) {
    // The source list is read from the reference cache offline (B4); its one entry is the seeded issue of 10.
    const source = page.getByLabel(arMovements.entry.source.label, { exact: true });
    await expect(source.locator('option')).toHaveCount(2);
    await source.selectOption({ index: 1 });
    await page
      .getByLabel(arMovements.entry.returnReason, { exact: true })
      .selectOption({ label: arMovements.entry.returnReasons[entry.returnReason] });
  }
  await page.getByRole('button', { name: arMovements.entry.submit, exact: true }).click();
  // The notice alone would be satisfied by the previous entry's; the count is what moves.
  await expect(page.getByTestId('sync-pending')).toHaveText(counted(arOffline.indicator, 'waiting', expectWaiting));
  await expect(page.getByText(arOffline.queued.saved)).toBeVisible();
}

/** A stores manager's read of one ledger's quantity, through the API. */
async function balance(api: APIRequestContext, auth: { authorization: string }, itemId: string, projectId: string): Promise<string> {
  const response = await api.get(`/stock/balance?itemId=${itemId}&projectId=${projectId}`, { headers: auth });
  return (await json<{ qty: string }>(response, 200)).qty;
}

/** Fails if the page can still reach the API: the proof that the context is really offline. */
async function expectApiUnreachable(page: Page): Promise<void> {
  const probe = await page.evaluate(async () => {
    try {
      await fetch('/api/health', { cache: 'no-store' });
      return { online: navigator.onLine, reached: true };
    } catch {
      return { online: navigator.onLine, reached: false };
    }
  });
  expect(probe).toEqual({ online: false, reached: false });
}

test.describe.serial('M5: airplane mode, in Arabic', () => {
  let seeded: Seeded;
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    const admin = adminClient();
    try {
      seeded = await seed(admin);
    } finally {
      await admin.$disconnect();
    }
    // One context with its service worker allowed: the worker is what serves the shell on the offline reload.
    context = await browser.newContext({ baseURL: 'http://localhost:5173', serviceWorkers: 'allow' });
    page = await context.newPage();
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test('ten movements and a transfer receipt recorded offline sync on reconnect, and the one refused is edited and retried', async () => {
    test.slow();
    const companyDay = (instant: string) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
    // The stores manager's online issue of 60, and the refused offline issue of 70, as recorded (C-3).
    let issue60At = '';
    let refusedDay = '';

    await test.step('the storekeeper signs in online; the reference cache loads and the service worker takes control', async () => {
      await signIn(page, seeded.storekeeper);
      // D-100: a storekeeper's home is the entry screen.
      await expect(page.getByRole('heading', { name: arMovements.entry.title, exact: true })).toBeVisible();
      // The worker registers in prompt mode and does not claim the page that installed it, so it
      // controls the page only after a reload. The reload restores the session online and downloads
      // the reference again; both must have happened before the network goes (B8).
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      const reference = page.waitForResponse((r) => r.url().endsWith('/api/sync/reference') && r.request().method() === 'GET');
      await page.reload();
      expect((await reference).status()).toBe(200);
      await expect(page.getByRole('heading', { name: arMovements.entry.title, exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
      await expect(page.getByTestId('sync-status')).toHaveText(arOffline.indicator.online);
      // The reference table is written after the response is read; wait for the cache, not the network.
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
    });

    await test.step('the network goes, and the page can no longer reach the API', async () => {
      await context.setOffline(true);
      await expectApiUnreachable(page);
      await expect(page.getByTestId('sync-status')).toHaveText(arOffline.indicator.offline);
    });

    await test.step('ten movements are recorded offline: receipts, issues and a return against a cached source', async () => {
      await page.getByRole('navigation', { name: arCommon.nav.label }).getByRole('link', { name: arCommon.nav.movements, exact: true }).click();
      await expect(page.getByRole('heading', { name: arMovements.entry.title, exact: true })).toBeVisible();
      const entries: Entry[] = [
        { type: 'RECEIPT', item: CEMENT, qty: '20', price: '10' },
        // B8's "10:00": covered by the cache (90 + 20 queued in), refused at sync.
        { type: 'ISSUE', item: CEMENT, qty: '70' },
        { type: 'ISSUE', item: SAND, qty: '5' },
        { type: 'RECEIPT', item: SAND, qty: '10', price: '5' },
        { type: 'RETURN_FROM_SITE', item: CEMENT, qty: '4', returnReason: 'EXCESS' },
        { type: 'ISSUE', item: CEMENT, qty: '5' },
        { type: 'ISSUE', item: SAND, qty: '3' },
        { type: 'RECEIPT', item: CEMENT, qty: '6', price: '10' },
        { type: 'ISSUE', item: SAND, qty: '2' },
        { type: 'ISSUE', item: CEMENT, qty: '3' },
      ];
      for (const [index, entry] of entries.entries()) await recordOffline(page, entry, index + 1);
      await expect(page.getByTestId('sync-pending')).toHaveText(counted(arOffline.indicator, 'waiting', 10));
    });

    await test.step('meanwhile the stores manager, online, issues 60 bags and then receives 50 (B8\'s "14:00")', async () => {
      await asUser(seeded.storesManager, `e2e-sm-meanwhile-${Date.now()}`, async (api, auth) => {
        issue60At = new Date().toISOString();
        await json(await api.post('/movements/issue', {
          headers: auth,
          data: { projectId: seeded.projectId, itemId: seeded.cementId, qty: '60', occurredAt: issue60At },
        }), 201);
        await json(await api.post('/movements/receipt', {
          headers: auth,
          data: { projectId: seeded.projectId, itemId: seeded.cementId, qty: '50', unitPrice: '10', occurredAt: new Date().toISOString() },
        }), 201);
        expect(await balance(api, auth, seeded.cementId, seeded.projectId)).toBe('80');
      });
    });

    await test.step('a reload while offline opens the app in offline mode, with the cache and all ten entries', async () => {
      await page.reload();
      // The shell comes from the service worker; the refresh fails with NETWORK and the snapshot opens offline mode,
      // back on the entry screen the reload was made from.
      await expect(page.getByRole('heading', { name: arMovements.entry.title, exact: true })).toBeVisible();
      await expect(page.getByTestId('sync-status')).toHaveText(arOffline.indicator.offline);
      await expect(page.getByTestId('sync-pending')).toHaveText(counted(arOffline.indicator, 'waiting', 10));
      await expectApiUnreachable(page);
    });

    await test.step('the incoming transfer is opened from the cache and received offline', async () => {
      await page.getByRole('link', { name: arCommon.nav.transfers, exact: true }).click();
      await expect(page.getByRole('heading', { name: arOffline.transfers.title, exact: true })).toBeVisible();
      await expect(page.getByText(arOffline.transfers.offlineNote)).toBeVisible();
      await page.getByRole('link').filter({ hasText: PROJECT_MAIN }).click();
      const received = page.getByLabel(interpolate(arTransfers.receive.qty, { name: isolate(CEMENT.nameAr) }), { exact: true });
      await expect(received).toHaveValue('20');
      await page.getByRole('button', { name: arTransfers.receive.confirm, exact: true }).click();
      await expect(page.getByText(arOffline.queued.saved)).toBeVisible();
      await expect(page.getByTestId('sync-pending')).toHaveText(counted(arOffline.indicator, 'waiting', 11));
    });

    await test.step('back online: ten sync, and the issue of 70 comes back refused as INSUFFICIENT_STOCK', async () => {
      const synced = page.waitForResponse((r) => r.url().endsWith('/api/sync/commands') && r.request().method() === 'POST');
      await context.setOffline(false);
      const response = await synced;
      expect(response.status()).toBe(200);
      const body = (await response.json()) as { results: { status: string; code?: string; details?: Record<string, unknown> }[] };
      expect(body.results.map((r) => r.status)).toEqual([
        'APPLIED', 'REJECTED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED',
      ]);
      // The added-negative shape: the pre-check passed (80 + 20 on hand), the replay at 70's instant did not.
      const refused = body.results[1]!;
      expect(refused.code).toBe('INSUFFICIENT_STOCK');
      // The refusal rests on the ordering: the offline issue of 70 was recorded (occurredAt) before the stores
      // manager's issue of 60, so replayed at its own instant it leaves the later 60 short.
      const sent = response.request().postDataJSON() as { commands: { payload: { qty?: string; occurredAt: string } }[] };
      const refusedCommand = sent.commands[1]!.payload;
      expect(refusedCommand.qty).toBe('70');
      expect(Date.parse(refusedCommand.occurredAt)).toBeLessThan(Date.parse(issue60At));
      // The day the sync page names is the refused entry's own company day, not the day the test started.
      refusedDay = companyDay(refusedCommand.occurredAt);
      expect(refused.details).toMatchObject({ negativeAt: expect.any(Array), addedAt: expect.any(Array) });
      expect(refused.details).not.toHaveProperty('available');

      await expect(page.getByTestId('sync-status')).toHaveText(arOffline.indicator.online);
      await expect(page.getByTestId('sync-pending')).toHaveCount(0);
      await expect(page.getByTestId('sync-issues')).toHaveText(counted(arOffline.indicator, 'issues', 1));
    });

    await test.step('the sync page explains the refusal; edit and retry with 30 syncs, and the issue is gone', async () => {
      await page.getByTestId('sync-issues').click();
      await expect(page.getByRole('heading', { name: arOffline.sync.title, exact: true })).toBeVisible();
      const issue = page.getByTestId('sync-issue');
      await expect(issue).toHaveCount(1);
      await expect(issue).toContainText(interpolate(arOffline.reasons.insufficientLater, { date: refusedDay }));
      await expect(issue).toContainText(CEMENT.code);

      await issue.getByRole('link', { name: arOffline.sync.editRetry, exact: true }).click();
      await expect(page.getByRole('heading', { name: arOffline.retry.title, exact: true })).toBeVisible();
      const qty = page.getByLabel(new RegExp(`^${arMovements.entry.qty}`));
      await expect(qty).toHaveValue('70');
      await qty.fill('30');
      const retried = page.waitForResponse((r) => r.url().endsWith('/api/sync/commands') && r.request().method() === 'POST');
      await page.getByRole('button', { name: arOffline.retry.submit, exact: true }).click();
      const response = await retried;
      expect(((await response.json()) as { results: { status: string }[] }).results.map((r) => r.status)).toEqual(['APPLIED']);

      await expect(page.getByRole('heading', { name: arOffline.sync.title, exact: true })).toBeVisible();
      await expect(page.getByTestId('sync-issue')).toHaveCount(0);
      await expect(page.getByText(arOffline.sync.issuesEmpty)).toBeVisible();
      await expect(page.getByText(arOffline.sync.pendingEmpty)).toBeVisible();
      await expect(page.getByTestId('sync-issues')).toHaveCount(0);
      await expect(page.getByTestId('sync-pending')).toHaveCount(0);
    });

    await test.step('the balances on the server are the ones the ledger above adds up to', async () => {
      await asUser(seeded.storesManager, `e2e-sm-check-${Date.now()}`, async (api, auth) => {
        expect(await balance(api, auth, seeded.cementId, seeded.projectId)).toBe('92');
        expect(await balance(api, auth, seeded.sandId, seeded.projectId)).toBe('50');
        expect(await balance(api, auth, seeded.cementId, seeded.mainProjectId)).toBe('20');
        const transfer = await json<{ status: string }>(await api.get(`/transfers/${seeded.transferId}`, { headers: auth }), 200);
        expect(transfer.status).toBe('RECEIVED');
      });
    });
  });
});

// M12 Task 2: every screen but the sign-in and the home gate is a lazy chunk. Workbox precaches every chunk,
// TenantApp preloads the offline screens' chunks once idle, and lazyRoute reloads once on a failed chunk.
// Both tests sign in as a fresh company's founder (MANAGEMENT), each in a context of its own.
test.describe.serial('M12: lazy route chunks and the network going away', () => {
  let founder: Credentials;

  test.beforeAll(async () => {
    const api = await request.newContext({ baseURL: API });
    try {
      const email = `e2e-${Date.now()}-m12-chunks@example.com`;
      await json(await api.post('/auth/signup', {
        data: { companyName: 'Chunk Contractors', name: 'M12 Founder', email, password: PASSWORD, locale: 'ar' },
      }), 201);
      founder = { email, password: PASSWORD };
    } finally {
      await api.dispose();
    }
  });

  test('a never-visited offline screen opens from precache', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: 'http://localhost:5173', serviceWorkers: 'allow' });
    // The idle preload never runs in this context, so the /sync chunk can only come from the worker's precache.
    await context.addInitScript(() => {
      window.requestIdleCallback = () => 0;
    });
    const page = await context.newPage();
    try {
      await signIn(page, founder);
      // The same sequence as the M5 test: the worker controls the page only after a reload.
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await page.reload();
      await expect(page.getByRole('heading', { name: arCommon.dashboard.title })).toBeVisible();
      await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

      await context.setOffline(true);
      await expectApiUnreachable(page);
      // /sync has not been visited in this context; the header's sync status links to it.
      await page.getByTestId('sync-status').click();
      await expect(page).toHaveURL(/\/sync$/);
      await expect(page.getByRole('heading', { name: arOffline.sync.title, level: 1 })).toBeVisible();
      await expect(page.getByText(arErrors.chunkLoad)).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('first session, before the worker controls the page: a chunk failure reloads into the app', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: 'http://localhost:5173', serviceWorkers: 'allow' });
    const page = await context.newPage();
    try {
      await signIn(page, founder);
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      // No reload yet: the worker is active but does not control this page, so a chunk this page has not
      // loaded is fetched from the network.
      expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
      let loads = 0;
      page.on('load', () => { loads += 1; });

      // The chunk is gone from the server, as after a deploy that replaced it (offline is no longer the way to get here:
      // a screen opened without a network never asks for its chunk, D-218). The import fails and lazyRoute reloads. The
      // reload is a navigation the worker now serves, chunk included, from precache.
      await page.route('**/assets/Reports-*.js', (route) => route.abort());
      await page.getByRole('navigation', { name: arCommon.nav.label }).getByRole('link', { name: arCommon.nav.reports, exact: true }).click();
      await expect(page).toHaveURL(/\/reports$/);
      await expect(page.getByRole('heading', { name: arCommon.nav.reports, level: 1 })).toBeVisible();
      await expect.poll(() => loads).toBe(1);
      // The chunk that loaded cleared lazyRoute's flag, so a later failure may reload again.
      expect(await page.evaluate(() => sessionStorage.getItem('raseed.chunkReload'))).toBeNull();
      expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
      await page.waitForTimeout(500);
      expect(loads).toBe(1);
      await expect(page.getByText(arErrors.chunkLoad)).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});

// M12: each language is its own chunk and only the stored one loads at start. Offline, the Arabic chunk and the
// Arabic font come from the worker's precache, so a cold start in Arabic still renders Arabic, right to left.
test.describe('M12: per-language locale chunks offline', () => {
  test('boots offline in Arabic', async ({ browser }) => {
    const api = await request.newContext({ baseURL: API });
    const email = `e2e-${Date.now()}-m12-arabic@example.com`;
    try {
      await json(await api.post('/auth/signup', {
        data: { companyName: 'Arabic Offline Contractors', name: 'M12 Arabic Founder', email, password: PASSWORD, locale: 'ar' },
      }), 201);
    } finally {
      await api.dispose();
    }
    // The stored choice, as e2e/arabic-first.storage.json sets it.
    const context = await browser.newContext({
      baseURL: 'http://localhost:5173',
      serviceWorkers: 'allow',
      storageState: { cookies: [], origins: [{ origin: 'http://localhost:5173', localStorage: [{ name: 'raseed.locale', value: 'ar' }] }] },
    });
    const page = await context.newPage();
    try {
      await signIn(page, { email, password: PASSWORD });
      // The same sequence as the M5 test: the worker controls the page only after a reload.
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await page.reload();
      await expect(page.getByRole('heading', { name: arCommon.dashboard.title })).toBeVisible();
      await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

      await context.setOffline(true);
      await expectApiUnreachable(page);
      await page.reload();
      await expect(page.locator('html[lang="ar"][dir="rtl"]')).toHaveCount(1);
      // The dashboard needs the network, so the offline cold start lands on the screen that says so, in Arabic.
      await expect(page.getByRole('heading', { name: arOffline.needsConnection.title, level: 1 })).toBeVisible();
      await expect(page.getByText(arErrors.chunkLoad)).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});

// M13 Task 7 (checklist 07): two devices, a replaced session and a reload with a pending outbox. One company, one
// project (SITE OFFLINE) with 10 bags of CEM-OFF, a stores manager, and four storekeepers on it: A and B for the
// conflict, C for the replaced session, D for the reload. Each storekeeper has a browser context of her own, so the
// sessions never collide (single active device, HANDOVER section 5).
//
// Judgement calls (the channel changes, never the intent):
//  - The two "devices" are two browser contexts of two distinct storekeepers, as the brief says.
//  - The replaced session is made through the API as the same user, on another device id, which is exactly what a
//    second phone signing in does.
//  - A real second build of the app cannot be driven here. "Entries queued before a reload under a new service
//    worker" is the unregister plus reload, where the worker registers again. The reload must be online (an
//    unregistered worker serves no shell), and an online page would sync at once, so POST /api/sync/commands is
//    aborted at the network until the reload is done. Only that call is blocked, so the app boots online as it would
//    after an update.
//  - Offline is context.setOffline, not a failing server: the two-ping rule (Task 5) is not what these tests prove.
async function referenceCached(page: Page): Promise<void> {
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
}

const isSyncCommands = (r: { url(): string; request(): { method(): string } }) =>
  r.url().endsWith('/api/sync/commands') && r.request().method() === 'POST';

interface SyncAnswer { results: { status: string; code?: string; details?: Record<string, unknown> }[] }

test.describe.serial('M13: offline sync verification, in Arabic', () => {
  interface Fixture { projectId: string; cementId: string; storekeepers: Record<'a' | 'b' | 'c' | 'd', Credentials> }
  let fixture: Fixture;
  const openContexts: BrowserContext[] = [];

  test.beforeAll(async () => {
    const admin = adminClient();
    const api = await request.newContext({ baseURL: API });
    try {
      const stamp = Date.now();
      const founderEmail = `e2e-${stamp}-m13@example.com`;
      const signup = await json<{ company: { id: string } }>(
        await api.post('/auth/signup', {
          data: { companyName: 'Two Device Contractors', name: 'M13 Founder', email: founderEmail, password: PASSWORD, locale: 'ar' },
        }),
        201,
      );
      const login = () => bearer(api, { email: founderEmail, password: PASSWORD }, `e2e-m13-founder-${stamp}`);
      await admin.$executeRawUnsafe(`UPDATE subscriptions SET "planId" = 'PROFESSIONAL' WHERE "companyId" = $1::uuid`, signup.company.id);
      let founder = await login();
      const projectId = (await json<{ id: string }>(await api.post('/projects', { headers: founder, data: { name: PROJECT } }), 201)).id;
      founder = await login();
      // Three seats come with a project and this one has a founder, a manager and four storekeepers; billing is M6.
      await admin.$executeRawUnsafe(`UPDATE projects SET "extraSeats" = 10 WHERE id = $1::uuid`, projectId);
      // Storekeepers price their own receipts, so the reload test's receipts wait for nothing.
      await json(await api.patch(`/projects/${projectId}`, { headers: founder, data: { storekeeperCanEnterPrices: true } }), 200);

      const user = async (slug: string, role: string): Promise<Credentials> => {
        const email = `e2e-${stamp}-m13-${slug}@example.com`;
        const created = await json<{ temporaryPassword: string }>(
          await api.post('/users', { headers: founder, data: { name: `M13 ${slug}`, email, role, homeProjectId: projectId } }),
          201,
        );
        return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-m13-settle-${stamp}-${slug}`) };
      };
      const manager = await user('stores', 'STORES_MANAGER');
      const storekeepers = { a: await user('sk-a', 'STOREKEEPER'), b: await user('sk-b', 'STOREKEEPER'), c: await user('sk-c', 'STOREKEEPER'), d: await user('sk-d', 'STOREKEEPER') };

      const auth = await bearer(api, manager, `e2e-m13-sm-${stamp}`);
      const category = await json<{ id: string }>(
        await api.post('/catalog/categories', { headers: auth, data: { nameEn: 'Building', nameAr: 'مواد بناء' } }),
        201,
      );
      const cementId = (await json<{ id: string }>(
        await api.post('/catalog/items', {
          headers: auth,
          data: { code: CEMENT.code, nameEn: CEMENT.nameEn, nameAr: CEMENT.nameAr, categoryId: category.id, unit: CEMENT.unit },
        }),
        201,
      )).id;
      await json(await api.post('/movements/receipt', {
        headers: auth, data: { projectId, itemId: cementId, qty: '10', unitPrice: '10', occurredAt: minutesAgo(120) },
      }), 201);
      fixture = { projectId, cementId, storekeepers };
    } finally {
      await api.dispose();
      await admin.$disconnect();
    }
  });

  test.afterAll(async () => {
    for (const context of openContexts) await context.close();
  });

  /** A browser context of its own, signed in online with the reference cache loaded. */
  async function signedInDevice(browser: import('@playwright/test').Browser, who: Credentials): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext({ baseURL: 'http://localhost:5173', serviceWorkers: 'allow' });
    openContexts.push(context);
    const page = await context.newPage();
    await signIn(page, who);
    await expect(page.getByRole('heading', { name: arMovements.entry.title, exact: true })).toBeVisible();
    await referenceCached(page);
    await expect(page.getByTestId('sync-status')).toHaveText(arOffline.indicator.online);
    return { context, page };
  }

  test('two storekeepers issue the last stock offline; the second to sync is rejected and shown as a sync issue', async ({ browser }) => {
    test.slow();
    const a = await signedInDevice(browser, fixture.storekeepers.a);
    const b = await signedInDevice(browser, fixture.storekeepers.b);

    // Task 5 left GET /api/health/live unverified against the real stack (its unit tests stub it).
    const live = await a.context.request.get('/api/health/live');
    expect(live.status(), await live.text()).toBe(200);

    await a.context.setOffline(true);
    await b.context.setOffline(true);
    await expectApiUnreachable(a.page);
    await expectApiUnreachable(b.page);
    // Both see the full balance of 10 in their cache and issue all of it.
    await recordOffline(a.page, { type: 'ISSUE', item: CEMENT, qty: '10' }, 1);
    await recordOffline(b.page, { type: 'ISSUE', item: CEMENT, qty: '10' }, 1);

    // A reconnects first: its issue is APPLIED.
    const answerA = a.page.waitForResponse(isSyncCommands);
    await a.context.setOffline(false);
    const responseA = await answerA;
    expect(responseA.status()).toBe(200);
    expect(((await responseA.json()) as SyncAnswer).results.map((r) => r.status)).toEqual(['APPLIED']);
    await expect(a.page.getByTestId('sync-pending')).toHaveCount(0);
    await expect(a.page.getByTestId('sync-issues')).toHaveCount(0);

    // B reconnects second: the stock is gone. The server refuses with INSUFFICIENT_STOCK (the pre-check shape).
    const answerB = b.page.waitForResponse(isSyncCommands);
    await b.context.setOffline(false);
    const responseB = await answerB;
    expect(responseB.status()).toBe(200);
    const bodyB = (await responseB.json()) as SyncAnswer;
    expect(bodyB.results.map((r) => r.status)).toEqual(['REJECTED']);
    expect(bodyB.results[0]!.code).toBe('INSUFFICIENT_STOCK');
    expect(bodyB.results[0]!.details).toMatchObject({ available: '0', requested: '10' });

    await expect(b.page.getByTestId('sync-pending')).toHaveCount(0);
    await expect(b.page.getByTestId('sync-issues')).toHaveText(counted(arOffline.indicator, 'issues', 1));
    await b.page.getByTestId('sync-issues').click();
    await expect(b.page.getByRole('heading', { name: arOffline.sync.title, exact: true })).toBeVisible();
    const issue = b.page.getByTestId('sync-issue');
    await expect(issue).toHaveCount(1);
    // The figures are formatted with the unit; the sentence up to them is the pre-check reason.
    await expect(issue).toContainText(arOffline.reasons.insufficient.split('{{')[0]!.trim());
    await expect(issue).toContainText(CEMENT.code);

    await a.context.close();
    await b.context.close();
  });

  test('a session replaced while offline keeps the outbox, and it syncs after signing in again', async ({ browser }) => {
    test.slow();
    const who = fixture.storekeepers.c;
    const { context, page } = await signedInDevice(browser, who);
    await context.setOffline(true);
    await expectApiUnreachable(page);
    await recordOffline(page, { type: 'RECEIPT', item: CEMENT, qty: '2', price: '10' }, 1);
    await recordOffline(page, { type: 'RECEIPT', item: CEMENT, qty: '3', price: '10' }, 2);

    // Another device signs the same user in: the browser's session is replaced (single active device).
    await asUser(who, `e2e-m13-other-phone-${Date.now()}`, async () => {});

    // Back online, the refresh is refused with SESSION_REPLACED: the login screen explains, the outbox stays.
    await context.setOffline(false);
    await expect(page.getByRole('heading', { name: arAuth.login.title, level: 1 })).toBeVisible();
    await expect(page.getByText(arErrors.SESSION_REPLACED)).toBeVisible();

    // Signing in again sends both entries. Waited for by its REQUEST: the replaced session's own sync call may still be
    // unanswered here, and its 401 would be taken for the new session's answer (seen once in CI, M28).
    const sent = page.waitForRequest((r) => r.url().endsWith('/api/sync/commands') && r.method() === 'POST');
    await signIn(page, who);
    const response = (await (await sent).response())!;
    expect(response.status()).toBe(200);
    expect(((await response.json()) as SyncAnswer).results.map((r) => r.status)).toEqual(['APPLIED', 'APPLIED']);
    await expect(page.getByTestId('sync-pending')).toHaveCount(0);
    await expect(page.getByTestId('sync-issues')).toHaveCount(0);
    await context.close();
  });

  test('entries queued before a reload under a new service worker survive and sync', async ({ browser }) => {
    test.slow();
    const { context, page } = await signedInDevice(browser, fixture.storekeepers.d);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await context.setOffline(true);
    await expectApiUnreachable(page);
    await recordOffline(page, { type: 'RECEIPT', item: CEMENT, qty: '2', price: '10' }, 1);
    await recordOffline(page, { type: 'RECEIPT', item: CEMENT, qty: '3', price: '10' }, 2);

    // Online again, but the sync call goes nowhere until the reload is done.
    await context.route('**/api/sync/commands', (route) => route.abort('connectionfailed'));
    await context.setOffline(false);
    await expect(page.getByTestId('sync-pending')).toHaveText(counted(arOffline.indicator, 'waiting', 2));

    // The old worker goes; the reload brings the app up and a worker registers again.
    const unregistered = await page.evaluate(async () => {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((r) => r.unregister()));
      return (await navigator.serviceWorker.getRegistrations()).length;
    });
    expect(unregistered).toBe(0);
    await page.reload();
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(1);
    await expect(page.getByRole('heading', { name: arMovements.entry.title, exact: true })).toBeVisible();
    await expect(page.getByTestId('sync-pending')).toHaveText(counted(arOffline.indicator, 'waiting', 2));

    // The network is back for the sync call; an offline-to-online flip makes the app sync at once.
    await context.unroute('**/api/sync/commands');
    const synced = page.waitForResponse(isSyncCommands);
    await context.setOffline(true);
    await context.setOffline(false);
    const response = await synced;
    expect(response.status()).toBe(200);
    expect(((await response.json()) as SyncAnswer).results.map((r) => r.status)).toEqual(['APPLIED', 'APPLIED']);
    await expect(page.getByTestId('sync-pending')).toHaveCount(0);
    await expect(page.getByTestId('sync-issues')).toHaveCount(0);
    await context.close();
  });
});
