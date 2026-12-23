import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { homeHeading } from './helpers/home.ts';
import { seedScreens, type Credentials, type SeededScreens } from './helpers/seed-screens.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arImports from '../apps/web/src/locales/ar/imports.json' with { type: 'json' };
import enImports from '../apps/web/src/locales/en/imports.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };

// `pnpm screens:capture` (playwright.screens.config.ts; in CI only by the `screens` workflow, never by ci.yml): a
// screenshot of every screen each role may open, at a phone and a desktop size, in English and Arabic (checklist 01's
// Verify item, M12 Task 13), written to out/evidence/m12-screens/<lang>/<viewport>/<role>/<route>.png. The data comes
// from helpers/seed-screens.ts, which writes only through the API and the TEST_DATABASE_URL-guarded admin client, one
// company per language.
//
// Each role signs in once (one device per user: a second sign-in would end the first session) and visits its routes
// with page.goto, at each viewport in turn. A screenshot is taken once the screen's h1 is up and the network is quiet.
// A route that lands anywhere else (a redirect would mean this table and App.tsx disagree) fails the run, after
// every other screenshot has been taken.
//
// The routes are App.tsx `appRoutes` with each RequireRole guard, minus `/billing/fake-checkout` (the fake payment
// provider's page, opened only from a checkout with its query) and the catch-all. `/` is the dashboard for MANAGEMENT
// and the stores manager only: the storekeeper and the accountant are sent on to their own home (D-100), which is
// captured under its own route.

const OUT = `${import.meta.dirname}/../out/evidence/m12-screens`;
const VIEWPORTS = [
  { name: '360x800', width: 360, height: 800 },
  { name: '1440x900', width: 1440, height: 900 },
] as const;

type Role = 'MANAGEMENT' | 'STORES_MANAGER' | 'STOREKEEPER' | 'ACCOUNTANT';
const ALL: Role[] = ['MANAGEMENT', 'STORES_MANAGER', 'STOREKEEPER', 'ACCOUNTANT'];
const COMPANY_WIDE: Role[] = ['STORES_MANAGER', 'MANAGEMENT'];
const ENTRY: Role[] = ['STOREKEEPER', 'STORES_MANAGER'];

/**
 * `via`: a screen that only opens from an item card's row action (it is handed the movement in the navigation state;
 * opened by its URL it says to start from the card). The card is opened and the first row offering the action is
 * followed; `path` is then the card's.
 */
interface Route {
  name: string;
  path: (s: SeededScreens) => string;
  roles: Role[];
  via?: { action: 'correct' | 'requestEdit'; lands: RegExp };
}

const ROUTES: Route[] = [
  { name: 'dashboard', path: () => '/', roles: ['MANAGEMENT', 'STORES_MANAGER'] },
  { name: 'account-password', path: () => '/account/password', roles: ALL },
  { name: 'settings-projects', path: () => '/settings/projects', roles: COMPANY_WIDE },
  { name: 'settings-project-lists', path: (s) => `/settings/projects/${s.projectA.id}/lists`, roles: ['STORES_MANAGER'] },
  { name: 'settings-users', path: () => '/settings/users', roles: COMPANY_WIDE },
  { name: 'settings-audit', path: () => '/settings/audit', roles: ['MANAGEMENT'] },
  { name: 'settings-company', path: () => '/settings/company', roles: ['MANAGEMENT'] },
  { name: 'settings-custom-fields', path: () => '/settings/custom-fields', roles: ['MANAGEMENT'] },
  { name: 'settings-billing', path: () => '/settings/billing', roles: ['MANAGEMENT'] },
  { name: 'items', path: () => '/items', roles: ALL },
  { name: 'items-new', path: () => '/items/new', roles: ['STORES_MANAGER'] },
  { name: 'items-edit', path: (s) => `/items/${s.item.id}/edit`, roles: ['STORES_MANAGER'] },
  { name: 'items-card', path: (s) => `/items/${s.item.id}/card`, roles: ALL },
  { name: 'movements-new', path: () => '/movements/new', roles: ENTRY },
  // The storekeeper has no row he may correct directly in the seed (his issue inside the window carries a pending
  // request; the older one is past the window), so his correction screen is the request one.
  {
    name: 'movements-correct',
    path: (s) => `/items/${s.item.id}/card`,
    roles: ['STORES_MANAGER'],
    via: { action: 'correct', lands: /^\/movements\/[0-9a-f-]+\/correct$/ },
  },
  {
    name: 'movements-request-edit',
    path: (s) => `/items/${s.item.id}/card`,
    roles: ['STOREKEEPER'],
    via: { action: 'requestEdit', lands: /^\/movements\/[0-9a-f-]+\/request-edit$/ },
  },
  { name: 'edit-requests', path: () => '/edit-requests', roles: ENTRY },
  { name: 'transfers', path: () => '/transfers', roles: ALL },
  { name: 'transfers-new', path: () => '/transfers/new', roles: ENTRY },
  { name: 'transfers-detail', path: (s) => `/transfers/${s.transferId}`, roles: ALL },
  { name: 'plan', path: () => '/plan', roles: ALL },
  { name: 'alerts', path: () => '/alerts', roles: ALL },
  { name: 'reports', path: () => '/reports', roles: ALL },
  { name: 'imports', path: () => '/imports', roles: ['STORES_MANAGER'] },
  { name: 'imports-guide', path: () => '/imports/guide', roles: COMPANY_WIDE },
  { name: 'assets', path: () => '/assets', roles: ALL },
  // The accountant's picture is the refusal: the seeded asset is out at a project that is not theirs (O4, D-107).
  { name: 'assets-detail', path: (s) => `/assets/${s.asset.id}`, roles: ALL },
  { name: 'sync', path: () => '/sync', roles: ALL },
];

const AUTH = { en: enAuth, ar: arAuth } as const;
const ROW_ACTIONS = { en: enMovements.card.rowActions, ar: arMovements.card.rowActions } as const;
const IMPORTS = { en: enImports, ar: arImports } as const;
const CHANGE_REASON = { en: enMovements.entry.mode.changeReason, ar: arMovements.entry.mode.changeReason } as const;

async function signIn(page: Page, lang: 'en' | 'ar', who: Credentials): Promise<void> {
  const copy = AUTH[lang].login;
  await page.goto('/login');
  await page.getByLabel(copy.identifier, { exact: true }).fill(who.email);
  await page.getByLabel(copy.password, { exact: true }).fill(who.password);
  await page.getByRole('button', { name: copy.submit }).click();
  await expect(homeHeading(page, lang)).toBeVisible();
}

/** The screen at rest: its h1, a quiet network, finished animations. */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  await page.evaluate(async () => {
    const running = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.all(running.map((a) => a.finished.catch(() => undefined)));
  });
}

/** Checklist 14: a workbook with broken rows, uploaded, and the preview naming each row's error. */
async function captureImportErrors(page: Page, lang: 'en' | 'ar', workbook: Buffer): Promise<void> {
  const copy = IMPORTS[lang];
  await page.goto('/imports');
  await settled(page);
  await page.getByLabel(copy.kind, { exact: true }).selectOption('ITEMS');
  await page.getByLabel(copy.file, { exact: true }).setInputFiles({
    name: 'items.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook,
  });
  await page.getByRole('button', { name: copy.upload, exact: true }).click();
  await expect(page.locator('tr[data-severity="ERROR"]').nth(3)).toBeVisible();
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await settled(page);
    await page.screenshot({ path: `${OUT}/${lang}/${viewport.name}/STORES_MANAGER/imports-row-errors.png`, fullPage: true });
  }
}

test.describe.serial('screens', () => {
  let seeded: SeededScreens;

  test.beforeAll(async ({ browserName: _browserName }, testInfo) => {
    testInfo.setTimeout(120_000);
    seeded = await seedScreens(testInfo.project.name as 'en' | 'ar', 'shots');
  });

  for (const role of ALL) {
    test(role, async ({ page }, testInfo) => {
      testInfo.setTimeout(15 * 60_000);
      const lang = testInfo.project.name as 'en' | 'ar';
      const who = { MANAGEMENT: seeded.founder, STORES_MANAGER: seeded.storesManager, STOREKEEPER: seeded.storekeeper, ACCOUNTANT: seeded.accountant }[role];
      await signIn(page, lang, who);
      for (const route of ROUTES.filter((r) => r.roles.includes(role))) {
        const path = route.path(seeded);
        for (const viewport of VIEWPORTS) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto(path);
          await settled(page);
          if (route.via) {
            await page.getByRole('link', { name: ROW_ACTIONS[lang][route.via.action], exact: true }).first().click();
            await settled(page);
            expect.soft(new URL(page.url()).pathname, `${role} ${route.name}: opened from the card`).toMatch(route.via.lands);
            // The form itself, not the "start from the item card" notice.
            await expect.soft(page.getByLabel(CHANGE_REASON[lang], { exact: true }), `${role} ${route.name}: the form`).toBeVisible();
          } else {
            expect.soft(new URL(page.url()).pathname, `${role} ${route.name}: stayed on ${path}`).toBe(path);
          }
          const dir = `${OUT}/${lang}/${viewport.name}/${role}`;
          await mkdir(dir, { recursive: true });
          await page.screenshot({ path: `${dir}/${route.name}.png`, fullPage: true });
        }
      }
      if (role === 'STORES_MANAGER') await captureImportErrors(page, lang, seeded.brokenImport);
    });
  }
});
