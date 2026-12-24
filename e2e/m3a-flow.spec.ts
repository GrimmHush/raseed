import { request, type APIRequestContext, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { homeHeading } from './helpers/home.ts';
import arAlerts from '../apps/web/src/locales/ar/alerts.json' with { type: 'json' };
import arAssets from '../apps/web/src/locales/ar/assets.json' with { type: 'json' };
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arPlan from '../apps/web/src/locales/ar/plan.json' with { type: 'json' };
import arSettings from '../apps/web/src/locales/ar/settings.json' with { type: 'json' };
import { settleTemporaryPassword } from './temporary-password.ts';
import { qtyUnit } from './helpers/qty-unit.ts';

// M3a's flow end to end, in Arabic, against the built bundle (playwright.config.ts): a project
// list and a plan line kept by the stores manager, an issue held to the list's spelling, a second
// issue past the plan refused and filed for approval, the approval, the plan screen and the alert
// banner showing the overrun, and an asset assigned and returned lost. Every user-visible string is
// read from the catalogue the app renders from, as in m1-flow.spec.ts and m2-flow.spec.ts. The
// company, its project, its users, its item and the opening stock are seeded through the API in
// beforeAll; what each role then does is done through the screens, except three steps that use the
// API, each explained where it happens: the requireApprovalOverPlan PATCH (no screen carries the
// setting), the first issue's lower-case "block a" (the entry screen can only send the list's
// spelling), and the card's own GET response, read for the block (the card table has no tag column).
//
// Unlike m2-flow.spec.ts this spec needs no ADMIN connection: one project fits the BASIC plan, and
// nothing has to be aged. So nothing here writes to the database except through the API.

const API = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
const PROJECT = 'SITE PLAN';
const ITEM_CODE = 'REBAR-12';
const ITEM_NAME_AR = 'حديد تسليح 12 مم';
const UNIT = 'bar';
const BLOCK = 'Block A';
const APPROVAL_REASON = 'صب إضافي للأعمدة';
const ASSET_NAME = 'هزاز خرسانة';

/** The catalogue holds i18next placeholders; the app interpolates them and so must a selector. */
const interpolate = (template: string, values: Record<string, string>): string =>
  template.replace(/{{(\w+)}}/g, (_match, key: string) => values[key] ?? '');

interface Credentials { email: string; password: string }
interface Seeded {
  projectId: string;
  itemId: string;
  users: { founder: Credentials; storekeeper: Credentials; storesManager: Credentials };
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

/** One API call made as one user, on a context of its own. */
async function asUser<T>(who: Credentials, deviceId: string, run: (api: APIRequestContext, auth: { authorization: string }) => Promise<T>): Promise<T> {
  const api = await request.newContext({ baseURL: API });
  try {
    return await run(api, await bearer(api, who, deviceId));
  } finally {
    await api.dispose();
  }
}

/** The company, one project, two users, one item and 100 bars in stock, through the API as each role would make them. */
async function seed(): Promise<Seeded> {
  const api = await request.newContext({ baseURL: API });
  try {
    const stamp = Date.now();
    const founderEmail = `e2e-${stamp}-m3a@example.com`;
    await json(
      await api.post('/auth/signup', {
        data: { companyName: 'Plan Contractors', name: 'M3a Founder', email: founderEmail, password: PASSWORD, locale: 'ar' },
      }),
      201,
    );
    const founderCredentials = { email: founderEmail, password: PASSWORD };
    const founderLogin = () => bearer(api, founderCredentials, `e2e-founder-${stamp}`);
    let founder = await founderLogin();

    const projectId = (await json<{ id: string }>(await api.post('/projects', { headers: founder, data: { name: PROJECT } }), 201)).id;
    // The first project becomes the founder's home project, so the token's claim is stale until a new login.
    founder = await founderLogin();
    // The storekeeper prices her own receipt, so the opening stock carries no pending price (section 4).
    await json(await api.patch(`/projects/${projectId}`, { headers: founder, data: { storekeeperCanEnterPrices: true } }), 200);

    const user = async (slug: string, role: string): Promise<Credentials> => {
      const email = `e2e-${stamp}-${slug}@example.com`;
      const created = await json<{ temporaryPassword: string }>(
        await api.post('/users', { headers: founder, data: { name: `M3a ${slug}`, email, role, homeProjectId: projectId } }),
        201,
      );
      // M8: the temporary password must change before the API admits anything else.
      return { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-settle-${stamp}-${slug}`) };
    };
    const storekeeper = await user('sk', 'STOREKEEPER');
    const storesManager = await user('stores', 'STORES_MANAGER');

    // Catalog writes are the stores manager's alone (section 4).
    const manager = await bearer(api, storesManager, `e2e-seed-sm-${stamp}`);
    const category = await json<{ id: string }>(
      await api.post('/catalog/categories', { headers: manager, data: { nameEn: 'Steel', nameAr: 'حديد' } }),
      201,
    );
    const item = await json<{ id: string }>(
      await api.post('/catalog/items', {
        headers: manager,
        data: { code: ITEM_CODE, nameEn: 'Rebar 12mm', nameAr: ITEM_NAME_AR, categoryId: category.id, unit: UNIT },
      }),
      201,
    );

    const keeper = await bearer(api, storekeeper, `e2e-seed-sk-${stamp}`);
    await json(
      await api.post('/movements/receipt', {
        headers: keeper,
        data: { projectId, itemId: item.id, qty: '100', unitPrice: '20', occurredAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() },
      }),
      201,
    );
    return { projectId, itemId: item.id, users: { founder: founderCredentials, storekeeper, storesManager } };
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

test.describe.serial('M3a: plan, approval beyond plan, alerts and assets, in Arabic', () => {
  let seeded: Seeded;

  test.beforeAll(async () => {
    seeded = await seed();
  });

  test('an issue beyond plan is approved, the plan shows it red with an alert, and an asset is assigned and lost', async ({ page }) => {
    test.slow();
    const { founder, storekeeper, storesManager } = seeded.users;
    const stamp = Date.now();

    await test.step('the stores manager adds Block A to the project list and plans 10 bars for it', async () => {
      await signIn(page, storesManager);
      await page.goto(`/settings/projects/${seeded.projectId}/lists`);
      await expect(page.getByRole('heading', { name: interpolate(arSettings.lists.title, { name: PROJECT }) })).toBeVisible();
      const blocks = page.getByRole('region', { name: arSettings.lists.BLOCK, exact: true });
      await expect(blocks.getByText(arSettings.lists.empty)).toBeVisible();
      await blocks.getByLabel(arSettings.lists.newValue, { exact: true }).fill(BLOCK);
      await blocks.getByRole('button', { name: arSettings.lists.add, exact: true }).click();
      await expect(blocks.getByRole('listitem').filter({ hasText: BLOCK })).toHaveCount(1);

      await page.getByRole('link', { name: arCommon.nav.plan, exact: true }).click();
      await expect(page.getByRole('heading', { name: arPlan.title, exact: true })).toBeVisible();
      await expect(page.getByText(arPlan.empty)).toBeVisible();
      await pickItem(page);
      // The list has an entry, so block is a select of the list's values (D-025).
      await page.getByLabel(arMovements.entry.tags.block, { exact: true }).selectOption({ label: BLOCK });
      await page.getByLabel(arPlan.planned, { exact: true }).fill('10');
      const added = page.waitForResponse((r) => /\/api\/plans$/.test(r.url()) && r.request().method() === 'POST');
      await page.getByRole('button', { name: arPlan.add, exact: true }).click();
      expect((await added).status()).toBe(201);
      const row = page.getByTestId('plan-row');
      await expect(row).toHaveCount(1);
      await expect(row).toHaveAttribute('data-overrun', 'false');
      await expect(row.getByRole('cell').nth(0)).toHaveText(BLOCK);
      await expect(row.getByRole('cell').nth(2)).toHaveText(qtyUnit('10', UNIT));
      await signOut(page);
    });

    await test.step('the project is set to require approval beyond plan', async () => {
      // No screen carries this setting yet; PATCH /projects/:id is the route a screen would call.
      // Made as the founder (MANAGEMENT), who is not signed in in the browser.
      const updated = await asUser(founder, `e2e-founder-setting-${stamp}`, async (api, auth) =>
        json<{ requireApprovalOverPlan: boolean }>(
          await api.patch(`/projects/${seeded.projectId}`, { headers: auth, data: { requireApprovalOverPlan: true } }),
          200,
        ),
      );
      expect(updated.requireApprovalOverPlan).toBe(true);
    });

    await test.step('the storekeeper issues 8 to "block a", and the card holds it as "Block A"', async () => {
      // The entry screen offers the list's values as a select, so it cannot send another spelling:
      // the lower-case spelling is sent the way an older client or the offline outbox would, and the
      // server must store the list's spelling (D-025).
      const issued = await asUser(storekeeper, `e2e-sk-issue-${stamp}`, async (api, auth) =>
        json<{ block: string | null }>(
          await api.post('/movements/issue', {
            headers: auth,
            data: { projectId: seeded.projectId, itemId: seeded.itemId, qty: '8', block: 'block a', occurredAt: new Date().toISOString() },
          }),
          201,
        ),
      );
      expect(issued.block).toBe(BLOCK);

      await signIn(page, storekeeper);
      const card = page.waitForResponse((r) => new RegExp(`/api/items/${seeded.itemId}/card`).test(r.url()) && r.request().method() === 'GET');
      await page.goto(`/items/${seeded.itemId}/card`);
      const body = (await (await card).json()) as { rows: { type: string; qty: string; block: string | null }[] };
      // The card table has no tag column; the card read the screen made is what holds the spelling.
      expect(body.rows.filter((r) => r.type === 'ISSUE').map((r) => [r.qty, r.block])).toEqual([['8', BLOCK]]);
      const issueRow = page.getByRole('row').filter({ hasText: arMovements.types.ISSUE });
      await expect(issueRow).toHaveCount(1);
      await expect(issueRow.locator('[data-cell="qty"]')).toHaveText('8');
      await expect(page.getByTestId('balance-qty')).toHaveText('92');
    });

    await test.step('a second issue of 5 is refused as beyond plan, and the storekeeper requests approval', async () => {
      await page.goto('/movements/new');
      await page.getByRole('radio', { name: arMovements.types.ISSUE, exact: true }).click();
      await pickItem(page);
      await page.getByLabel(arMovements.entry.tags.block, { exact: true }).selectOption({ label: BLOCK });
      await page.getByLabel(new RegExp(`^${arMovements.entry.qty}`)).fill('5');
      const refused = page.waitForResponse((r) => /\/api\/movements\/issue$/.test(r.url()) && r.request().method() === 'POST');
      await page.getByRole('button', { name: arMovements.entry.submit, exact: true }).click();
      const refusal = await refused;
      expect(refusal.status()).toBe(409);
      expect(((await refusal.json()) as { code: string }).code).toBe('PLAN_APPROVAL_REQUIRED');

      const overPlan = page.getByRole('region', { name: arMovements.entry.overPlan.title, exact: true });
      await expect(overPlan).toBeVisible();
      await expect(overPlan.getByTestId('over-plan-lines').getByRole('listitem')).toHaveText([
        interpolate(arMovements.entry.overPlan.line, { planned: '10', actual: '8', requested: '5' }),
      ]);
      await overPlan.getByLabel(arMovements.entry.overPlan.reason, { exact: true }).fill(APPROVAL_REASON);
      const filed = page.waitForResponse((r) => /\/api\/edit-requests$/.test(r.url()) && r.request().method() === 'POST');
      await overPlan.getByRole('button', { name: arMovements.entry.overPlan.request, exact: true }).click();
      expect((await filed).status()).toBe(201);
      await expect(page.getByText(arMovements.entry.mode.requestSaved)).toBeVisible();
      await signOut(page);
    });

    await test.step('the stores manager approves; the plan shows 13 of 10 in red and the banner leads to PLAN_EXCEEDED', async () => {
      await signIn(page, storesManager);
      // The nav link carries the pending count, so its name is matched as a prefix.
      await page.getByRole('link', { name: arCommon.nav.editRequests }).click();
      const pending = page.getByTestId('edit-request');
      await expect(pending).toHaveCount(1);
      await expect(pending).toContainText(APPROVAL_REASON);
      await expect(pending).toContainText(ITEM_CODE);
      const approved = page.waitForResponse((r) => /\/api\/edit-requests\/[^/]+\/approve$/.test(r.url()) && r.request().method() === 'POST');
      await pending.getByRole('button', { name: arMovements.editRequests.approve, exact: true }).click();
      expect((await approved).ok()).toBe(true);
      await expect(pending).toHaveCount(0);

      await page.getByRole('link', { name: arCommon.nav.plan, exact: true }).click();
      const row = page.getByTestId('plan-row');
      await expect(row).toHaveAttribute('data-overrun', 'true');
      await expect(row).toHaveClass(/bg-danger-50/);
      await expect(row).toContainText(arPlan.overrun);
      // Block, element, planned, issued, returned, actual, remaining.
      const cells = row.getByRole('cell');
      await expect(cells.nth(2)).toHaveText(qtyUnit('10', UNIT));
      await expect(cells.nth(3)).toHaveText('13');
      await expect(cells.nth(5)).toHaveText('13');

      const banner = page.getByTestId('alert-banner');
      await expect(banner).toBeVisible();
      await expect(banner).toHaveClass(/bg-danger-700/);
      // The overrun is the company's only alert: the stock has a price and the request is decided. A plan overrun is
      // urgent (M21 severity tiers), so the bar stays red and counts one urgent alert, with nothing more to check.
      await expect(banner).toContainText(arAlerts.banner_urgent_one);
      await expect(page.getByTestId('alert-banner-more')).toHaveCount(0);
      await banner.click();
      await expect(page.getByRole('heading', { name: arAlerts.title, exact: true })).toBeVisible();
      // A group is named by its heading: the type, then its count in a separately spaced span ("(1)").
      const exceeded = page.getByRole('region', { name: `${arAlerts.types.PLAN_EXCEEDED}(1)`, exact: true });
      await expect(exceeded).toBeVisible();
      await expect(exceeded.getByTestId('alert-row')).toHaveCount(1);
      await expect(exceeded.getByTestId('alert-row')).toContainText(ITEM_CODE);
    });

    await test.step('the stores manager creates an asset of 5, assigns 2 to the project, and returns 1 lost: 3 available', async () => {
      await page.getByRole('link', { name: arCommon.nav.assets, exact: true }).click();
      await expect(page.getByRole('heading', { name: arAssets.title, exact: true })).toBeVisible();
      // No asset yet: the empty state offers New asset beside the header's (M12 Task 10); the first comes from it.
      await page.getByTestId('empty-state').getByRole('button', { name: arAssets.form.new, exact: true }).click();
      const form = page.getByRole('dialog', { name: arAssets.form.newTitle });
      await form.getByLabel(arAssets.form.name, { exact: true }).fill(ASSET_NAME);
      await form.getByLabel(arAssets.form.unitPrice, { exact: true }).fill('1500');
      await form.getByLabel(arAssets.form.totalQty, { exact: true }).fill('5');
      const created = page.waitForResponse((r) => /\/api\/assets$/.test(r.url()) && r.request().method() === 'POST');
      await form.getByRole('button', { name: arAssets.form.save, exact: true }).click();
      expect((await created).status()).toBe(201);
      await expect(form).toHaveCount(0);

      await page.getByTestId('asset-row').getByRole('link', { name: ASSET_NAME }).click();
      await expect(page.getByRole('heading', { name: ASSET_NAME })).toBeVisible();
      await expect(page.getByTestId('fig-available')).toHaveText('5');

      // A return takes back one whole assignment, so the 2 go out as two assignments of 1 and one comes back.
      for (const expected of ['4', '3']) {
        await page.getByRole('button', { name: arAssets.assign.open, exact: true }).click();
        const assign = page.getByRole('dialog', { name: interpolate(arAssets.assign.title, { name: ASSET_NAME }) });
        await assign.getByLabel(arAssets.assign.qty, { exact: true }).fill('1');
        await assign.getByLabel(arAssets.assign.project, { exact: true }).selectOption({ label: PROJECT });
        const assigned = page.waitForResponse((r) => /\/api\/assets\/[^/]+\/assign$/.test(r.url()) && r.request().method() === 'POST');
        await assign.getByRole('button', { name: arAssets.assign.confirm, exact: true }).click();
        expect((await assigned).status()).toBe(201);
        await expect(assign).toHaveCount(0);
        await expect(page.getByTestId('fig-available')).toHaveText(expected);
      }
      await expect(page.getByTestId('fig-assigned')).toHaveText('2');
      await expect(page.getByTestId('assignment-row')).toHaveCount(2);

      await page.getByTestId('assignment-row').first().getByRole('button', { name: arAssets.return.open, exact: true }).click();
      const back = page.getByRole('dialog', { name: interpolate(arAssets.return.title, { qty: '1' }) });
      await back.getByLabel(arAssets.return.condition, { exact: true }).selectOption({ label: arAssets.conditions.LOST });
      const returned = page.waitForResponse((r) => /\/api\/assets\/assignments\/[^/]+\/return$/.test(r.url()) && r.request().method() === 'POST');
      await back.getByRole('button', { name: arAssets.return.confirm, exact: true }).click();
      expect((await returned).ok()).toBe(true);
      await expect(back).toHaveCount(0);

      // LOST never comes back to available (D-028): 5 total, 1 still out, 1 lost.
      await expect(page.getByTestId('fig-available')).toHaveText('3');
      await expect(page.getByTestId('fig-assigned')).toHaveText('1');
      await expect(page.getByTestId('fig-lost')).toHaveText('1');
      await expect(page.getByTestId('assignment-row').filter({ hasText: arAssets.conditions.LOST })).toHaveCount(1);
      await signOut(page);
    });
  });
});
