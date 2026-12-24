import { createRequire } from 'node:module';
import { request, type APIRequestContext, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { homeHeading } from './helpers/home.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arTransfers from '../apps/web/src/locales/ar/transfers.json' with { type: 'json' };
import { databaseNameFromUrl } from './assert-test-database.ts';
import { settleTemporaryPassword } from './temporary-password.ts';
import { qtyUnit } from './helpers/qty-unit.ts';

// The price label names the company currency (M8, R7); a new company's is KES.
const PRICE_LABEL = arMovements.entry.price.replace('{{currency}}', arCommon.currency.KES);

// M2's two flows end to end, in Arabic, against the built bundle (playwright.config.ts): a
// two-step transfer with a shortfall, and a correction past the 24h window approved by a stores
// manager. Every user-visible string is read from the catalogue the app renders from, as in
// m1-flow.spec.ts. The company, its projects and its users are seeded through the API in
// beforeAll; what each role then does is done through the screens.
//
// Two things here cannot be done through the API, and are done through the ADMIN connection the
// API e2e suites use for the same purposes (apps/api/test/helpers/app.ts: the migration role is
// subject to RLS since M0's Task 4, so it cannot reach another tenant's rows either): moving the
// company onto a plan with two projects, and ageing an issue past the 24h window. That connection
// is refused unless it names the database the API itself was verified to use (global-setup.ts).

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const PROJECT_A = 'SITE A';
const PROJECT_B = 'SITE B';
const ITEM_CODE = 'CEMENT-02';
const ITEM_NAME_AR = 'أسمنت 50 كجم';
const UNIT = 'bag';
const CHANGE_REASON = 'خطأ في العد';

/** The catalogue holds i18next placeholders; the app interpolates them and so must a selector. */
const interpolate = (template: string, values: Record<string, string>): string =>
  template.replace(/{{(\w+)}}/g, (_match, key: string) => values[key] ?? '');

/** What the app wraps a user-supplied name in, so it cannot reorder an Arabic sentence. */
const isolate = (name: string) => `⁨${name}⁩`;

interface AdminClient {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  $disconnect(): Promise<void>;
}

/**
 * The root package has no database client of its own; the API's generated Prisma client is
 * borrowed rather than a second driver added for two statements.
 */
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

interface Seeded {
  itemId: string;
  users: { storekeeperA: Credentials; storekeeperB: Credentials; storesManager: Credentials };
}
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

/** The company, two projects, three users and one item, through the API as each role would make them. */
async function seed(admin: AdminClient): Promise<Seeded> {
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const founderEmail = `e2e-${stamp}-m2@example.com`;
    const signup = await json<{ company: { id: string } }>(
      await api.post('/auth/signup', {
        data: { companyName: 'Transfer Contractors', name: 'M2 Founder', email: founderEmail, password: PASSWORD, locale: 'ar' },
      }),
      201,
    );
    // As the API e2e suites do: a token is taken from a login on a named device, not from signup.
    const founderLogin = () => bearer(api, { email: founderEmail, password: PASSWORD }, `e2e-founder-${stamp}`);
    let founder = await founderLogin();

    // BASIC allows one project; a transfer needs two. Billing is M6, so the plan is set directly.
    await admin.$executeRawUnsafe(
      `UPDATE subscriptions SET "planId" = 'PROFESSIONAL' WHERE "companyId" = $1::uuid`,
      signup.company.id,
    );

    const project = async (name: string) =>
      (await json<{ id: string }>(await api.post('/projects', { headers: founder, data: { name } }), 201)).id;
    const projectA = await project(PROJECT_A);
    // The first project becomes the founder's home project, so the token's claim is stale: the
    // server refuses it until a refresh or a new login (TenantTransactionInterceptor).
    founder = await founderLogin();
    const projectB = await project(PROJECT_B);
    // The storekeeper prices her own receipt, so A's unit cost is hers (section 4).
    await json(await api.patch(`/projects/${projectA}`, { headers: founder, data: { storekeeperCanEnterPrices: true } }), 200);

    const user = async (slug: string, role: string, homeProjectId: string): Promise<Credentials> => {
      const email = `e2e-${stamp}-${slug}@example.com`;
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', { headers: founder, data: { name: `M2 ${slug}`, email, role, homeProjectId } }),
        201,
      );
      // M8: the temporary password must change before the API admits anything else.
      return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-settle-${stamp}-${slug}`) };
    };
    const storekeeperA = await user('sk-a', 'STOREKEEPER', projectA);
    const storekeeperB = await user('sk-b', 'STOREKEEPER', projectB);
    const storesManager = await user('stores', 'STORES_MANAGER', projectA);

    // Catalog writes are the stores manager's alone (section 4).
    const manager = await bearer(api, storesManager, `e2e-seed-${stamp}`);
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
    return { itemId: item.id, users: { storekeeperA, storekeeperB, storesManager } };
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

/** Chooses the seeded item in whichever ItemPicker is on the page. */
async function pickItem(page: Page): Promise<void> {
  await page.getByLabel(arMovements.picker.label, { exact: true }).fill(ITEM_CODE);
  await page
    .getByRole('listbox', { name: arMovements.picker.results })
    .getByRole('option', { name: ITEM_CODE })
    .click();
}

/** One movement through the entry screen; returns the id the server gave it. */
async function enterMovement(page: Page, entry: { type: string; qty: string; price?: string }): Promise<string> {
  await page.goto('/movements/new');
  await page.getByRole('radio', { name: entry.type, exact: true }).click();
  // A storekeeper's only project is her home project, so the project select has already chosen it.
  await pickItem(page);
  await page.getByLabel(new RegExp(`^${arMovements.entry.qty}`)).fill(entry.qty);
  if (entry.price !== undefined) await page.getByLabel(PRICE_LABEL, { exact: true }).fill(entry.price);
  const created = page.waitForResponse(
    (r) => /\/api\/movements\/(receipt|issue)$/.test(r.url()) && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: arMovements.entry.submit, exact: true }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  await expect(page.getByText(arMovements.entry.saved)).toBeVisible();
  return ((await response.json()) as { id: string }).id;
}

/** The card's balance for one project, as a company-wide reader picks it. */
async function expectBalance(page: Page, itemId: string, project: string | null, figures: { qty: string; value: string; avg: string }) {
  await page.goto(`/items/${itemId}/card`);
  if (project !== null) {
    await page.getByLabel(arMovements.card.project, { exact: true }).selectOption({ label: project });
  }
  await expect(page.getByTestId('balance-qty')).toHaveText(figures.qty);
  await expect(page.getByTestId('balance-value')).toHaveText(figures.value);
  await expect(page.getByTestId('balance-avg')).toHaveText(figures.avg);
}

test.describe.serial('M2: transfers and approved corrections, in Arabic', () => {
  let admin: AdminClient;
  let seeded: Seeded;

  test.beforeAll(async () => {
    admin = adminClient();
    seeded = await seed(admin);
  });
  test.afterAll(async () => {
    await admin?.$disconnect();
  });

  test('a transfer dispatched from A arrives short at B, and the shortfall is valued at A\'s cost', async ({ page }) => {
    test.slow();
    const { storekeeperA, storekeeperB, storesManager } = seeded.users;
    // 5 bags short at A's 50.00 a bag.
    const shortBadge = interpolate(arTransfers.status.shortValue, { value: '250.00' });

    await test.step('storekeeper A receives 100 and dispatches 40 to B', async () => {
      await signIn(page, storekeeperA);
      await enterMovement(page, { type: arMovements.types.RECEIPT, qty: '100', price: '50' });

      await page.getByRole('link', { name: arCommon.nav.transfers }).click();
      // The page header's action: an empty list repeats it in its empty state (M12 Task 10), and whether that
      // has rendered yet depends on the list read, so the header is the one that is always there.
      await page.getByRole('main').locator('header').getByRole('link', { name: arTransfers.newTransfer }).click();
      // The destinations come from GET /transfers/destinations: a storekeeper's own project list holds only A.
      const destination = page.getByLabel(arTransfers.new.destination, { exact: true });
      await expect(destination.locator('option', { hasText: PROJECT_B })).toHaveCount(1);
      await destination.selectOption({ label: PROJECT_B });
      await pickItem(page);
      await expect(page.getByText(interpolate(arTransfers.new.available, { qty: qtyUnit('100', UNIT) }))).toBeVisible();
      await page.getByLabel(arTransfers.new.qty, { exact: true }).fill('40');

      const dispatched = page.waitForResponse((r) => /\/api\/transfers$/.test(r.url()) && r.request().method() === 'POST');
      await page.getByRole('button', { name: arTransfers.new.submit, exact: true }).click();
      expect((await dispatched).status()).toBe(201);
      await expect(page.getByRole('heading', { name: arTransfers.detail.title, exact: true })).toBeVisible();
      await expect(page.getByText(arTransfers.status.DISPATCHED, { exact: true })).toBeVisible();
      await signOut(page);
    });

    await test.step('storekeeper B opens it, receives 35, and the short line is highlighted', async () => {
      await signIn(page, storekeeperB);
      await page.getByRole('link', { name: arCommon.nav.transfers }).click();
      // A storekeeper lands on Incoming.
      await page.getByRole('link').filter({ hasText: PROJECT_A }).click();

      const received = page.getByLabel(interpolate(arTransfers.receive.qty, { name: isolate(ITEM_NAME_AR) }), { exact: true });
      // Prefilled with what was sent: the common case is one tap.
      await expect(received).toHaveValue('40');
      await received.fill('35');
      await expect(page.locator('[data-short="true"]')).toHaveCount(1);
      await expect(page.getByText(arTransfers.receive.belowSent, { exact: true })).toBeVisible();

      const done = page.waitForResponse((r) => /\/api\/transfers\/[^/]+\/receive$/.test(r.url()) && r.request().method() === 'POST');
      await page.getByRole('button', { name: arTransfers.receive.confirm, exact: true }).click();
      expect((await done).ok()).toBe(true);
      await expect(page.getByText(arTransfers.receive.done)).toBeVisible();

      // The received transfer: the short line stays highlighted, with the server's short quantity and value.
      const shortRow = page.getByRole('row').filter({ hasText: ITEM_CODE });
      await expect(shortRow).toHaveClass(/bg-danger-50/);
      // Item, sent, received, short, short value.
      const cells = shortRow.getByRole('cell');
      await expect(cells.nth(2)).toContainText('35');
      await expect(cells.nth(3)).toHaveText(qtyUnit('5', UNIT));
      await expect(cells.nth(4)).toHaveText('250.00');
      await expect(page.getByText(shortBadge, { exact: true })).toBeVisible();
      await signOut(page);
    });

    await test.step('the stores manager\'s transfer list shows the red short badge with its value', async () => {
      await signIn(page, storesManager);
      await page.getByRole('link', { name: arCommon.nav.transfers }).click();
      const badge = page.getByRole('list').getByText(shortBadge, { exact: true });
      await expect(badge).toBeVisible();
      await expect(badge).toHaveClass(/bg-danger-50/);
    });

    await test.step('A holds 60 and B holds 35, both at A\'s unit cost', async () => {
      await expectBalance(page, seeded.itemId, PROJECT_A, { qty: '60', value: '3,000.00', avg: '50.00' });
      await expectBalance(page, seeded.itemId, PROJECT_B, { qty: '35', value: '1,750.00', avg: '50.00' });
      await signOut(page);
    });
  });

  test('an issue past the 24h window is corrected through a request the stores manager approves', async ({ page }) => {
    test.slow();
    const { storekeeperA, storesManager } = seeded.users;
    const issueRows = () => page.getByRole('row').filter({ hasText: arMovements.types.ISSUE });

    await test.step('storekeeper A issues 10, and the row is aged past 24h', async () => {
      await signIn(page, storekeeperA);
      const issueId = await enterMovement(page, { type: arMovements.types.ISSUE, qty: '10' });
      // The window runs from the server's createdAt, never occurredAt (section 7.4).
      const aged = await admin.$executeRawUnsafe(
        `UPDATE movements SET "createdAt" = now() - interval '25 hours' WHERE id = $1::uuid`,
        issueId,
      );
      expect(aged).toBe(1);
    });

    await test.step('A sees only Request change on that row, and asks for 8', async () => {
      await page.goto(`/items/${seeded.itemId}/card`);
      const issue = issueRows();
      await expect(issue).toHaveCount(1);
      await expect(issue.getByRole('link', { name: arMovements.card.rowActions.requestEdit, exact: true })).toBeVisible();
      await expect(issue.getByRole('button', { name: arMovements.card.rowActions.void, exact: true })).toHaveCount(0);
      await expect(issue.getByRole('link', { name: arMovements.card.rowActions.correct, exact: true })).toHaveCount(0);

      await issue.getByRole('link', { name: arMovements.card.rowActions.requestEdit, exact: true }).click();
      await expect(page.getByRole('heading', { name: arMovements.entry.mode.requestTitle })).toBeVisible();
      const qty = page.getByLabel(new RegExp(`^${arMovements.entry.qty}`));
      await expect(qty).toHaveValue('10');
      await qty.fill('8');
      await page.getByLabel(arMovements.entry.mode.changeReason, { exact: true }).fill(CHANGE_REASON);

      const submitted = page.waitForResponse((r) => /\/api\/edit-requests$/.test(r.url()) && r.request().method() === 'POST');
      await page.getByRole('button', { name: arMovements.entry.mode.submitRequest, exact: true }).click();
      expect((await submitted).status()).toBe(201);
      await expect(page.getByText(arMovements.entry.mode.requestSaved)).toBeVisible();
      await signOut(page);
    });

    await test.step('the stores manager approves it on /edit-requests', async () => {
      await signIn(page, storesManager);
      // The nav link carries the pending count, so its name is matched as a prefix.
      await page.getByRole('link', { name: arCommon.nav.editRequests }).click();
      const pending = page.getByTestId('edit-request');
      await expect(pending).toHaveCount(1);
      await expect(pending).toContainText(CHANGE_REASON);

      const approved = page.waitForResponse((r) => /\/api\/edit-requests\/[^/]+\/approve$/.test(r.url()) && r.request().method() === 'POST');
      await pending.getByRole('button', { name: arMovements.editRequests.approve, exact: true }).click();
      expect((await approved).ok()).toBe(true);
      await expect(pending).toHaveCount(0);
      await signOut(page);
    });

    await test.step('A\'s card shows the 10 struck through with the reason, and an 8 issue', async () => {
      await signIn(page, storekeeperA);
      await page.goto(`/items/${seeded.itemId}/card`);
      await expect(issueRows()).toHaveCount(2);

      const voided = issueRows().filter({ hasText: arMovements.card.voided });
      await expect(voided).toHaveCount(1);
      await expect(voided).toHaveClass(/line-through/);
      await expect(voided.locator('[data-cell="qty"]')).toHaveText('10');
      await expect(voided).toContainText(`${arMovements.card.voidReason}: ${CHANGE_REASON}`);

      const replacement = issueRows().filter({ hasNotText: arMovements.card.voided });
      await expect(replacement).toHaveCount(1);
      await expect(replacement.locator('[data-cell="qty"]')).toHaveText('8');
      // 60 after the transfer, less the 8 that stands.
      await expect(page.getByTestId('balance-qty')).toHaveText('52');
    });
  });
});
