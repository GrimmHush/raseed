import { expect, request, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { withoutTour } from './fixtures.ts';
import { seedScreens, type Credentials } from './helpers/seed-screens.ts';
import auth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import common from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import movements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };

// M23-b Task 4: the global search dialog in a real browser. A stores manager opens it from the top bar, finds an item
// by the start of its code and opens its card with the keyboard, finds a receipt by the start of its document number
// (in the other case) and lands on the card window that receipt names, and meets the two-step Escape (the first closes
// the result list and keeps the dialog, the second closes the dialog and gives the focus back to the button), which
// jsdom could not prove. A storekeeper has no search button. The axe scans of the dialog are in a11y.spec.ts.
//
// Runs on its own seeded company (seedScreens, English), like every other spec: one worker, no shared state with the
// others. Specs are picked up by playwright.config.ts `testMatch: '*.spec.ts'`; this one needs no other spec's data.

const ORIGIN = 'http://localhost:5173';
const API = 'http://localhost:3000';
/** The company's timezone (DEFAULT_TIMEZONE, which signup gives every company): the search names a day in it. */
const COMPANY_TIMEZONE = 'Africa/Nairobi';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function signIn(page: Page, who: Credentials, home: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(auth.login.identifier, { exact: true }).fill(who.email);
  await page.getByLabel(auth.login.password, { exact: true }).fill(who.password);
  await page.getByRole('button', { name: auth.login.submit }).click();
  await expect(page.getByRole('heading', { level: 1, name: home })).toBeVisible();
}

/** A browser context in English (the suite's stored state is Arabic-first), as a11y.spec.ts opens one. */
async function englishPage(browser: Browser, contexts: BrowserContext[]): Promise<Page> {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: 'raseed.locale', value: 'en' }] }] },
  });
  await withoutTour(context);
  contexts.push(context);
  return context.newPage();
}

test('the stores manager searches from the top bar and opens what it finds; a storekeeper has no search', async ({ browser }) => {
  const contexts: BrowserContext[] = [];
  try {
    const seeded = await seedScreens('en', 'm23b');
    const { item, item2, projectA } = seeded;
    const s = common.search;

    // Side traffic through the API (one device per user: a login here ends that user's browser session, so it is done
    // before the browser signs in). The seed holds no document number, and the search finds receipts by theirs, so
    // one receipt of the second item is written with one, as the stores manager. Its day is the company-zone day of
    // its instant, which is what the dialog puts in the link.
    const docNo = `M23B-${seeded.stamp.replace(/\D/g, '').slice(-8)}`;
    const occurredAt = new Date(Date.now() - 60 * 60 * 1000);
    const receiptDay = new Intl.DateTimeFormat('en-CA', {
      timeZone: COMPANY_TIMEZONE,
      numberingSystem: 'latn',
      calendar: 'gregory',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(occurredAt);
    const api = await request.newContext({ baseURL: API });
    try {
      const login = await api.post('/auth/login', {
        data: { identifier: seeded.storesManager.email, password: seeded.storesManager.password, deviceId: `e2e-m23b-side-${seeded.stamp}` },
      });
      expect(login.status(), await login.text()).toBe(200);
      const { accessToken } = (await login.json()) as { accessToken: string };
      const receipt = await api.post('/movements/receipt', {
        headers: { authorization: `Bearer ${accessToken}` },
        data: { projectId: projectA.id, itemId: item2.id, qty: '4', unitPrice: '25', docNo, occurredAt: occurredAt.toISOString() },
      });
      expect(receipt.status(), await receipt.text()).toBe(201);
    } finally {
      await api.dispose();
    }

    const page = await englishPage(browser, contexts);
    await signIn(page, seeded.storesManager, common.dashboard.title);

    const topBarButton = page.getByTestId('topbar-search');
    const dialog = page.getByRole('dialog', { name: s.title, exact: true });
    const box = dialog.getByRole('combobox', { name: s.label, exact: true });
    const listbox = dialog.getByRole('listbox', { name: s.results, exact: true });
    const option = (group: string, name: RegExp) => listbox.getByRole('group', { name: group, exact: true }).getByRole('option', { name });

    // 1. An item by the start of its code: ArrowDown makes the first row active, Enter opens it.
    await topBarButton.click();
    await expect(dialog).toBeVisible();
    await expect(box).toBeFocused();
    await box.fill(item.code.slice(0, -1));
    const itemRow = option(s.groups.items, new RegExp(escape(item.code)));
    await expect(itemRow.first()).toBeVisible();
    await box.press('ArrowDown');
    // The first row of the list is the shortest code that starts with the term: the item itself, not "<code>-S".
    await expect(listbox.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
    // toContainText only shows the row is the item's: the "-S" item's code contains this code too. The toHaveURL
    // assertion below is what proves the shorter code came first.
    await expect(listbox.getByRole('option').first()).toContainText(item.code);
    await box.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/items/${item.id}/card$`));
    await expect(page.getByRole('heading', { level: 1, name: item.nameEn })).toBeVisible();
    await expect(page.getByText(item.code, { exact: true }).first()).toBeVisible();

    // 2. A receipt by the start of its document number, typed in the other case (the match ignores case): the
    //    Movements group, and the link carries the receipt's project and its day as the card's window.
    await topBarButton.click();
    await expect(dialog).toBeVisible();
    await box.fill(docNo.slice(0, -1).toLowerCase());
    const movementRow = option(s.groups.movements, new RegExp(escape(docNo)));
    await expect(movementRow).toBeVisible();
    await box.press('ArrowDown');
    await box.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/items/${item2.id}/card\\?`));
    const landed = new URL(page.url());
    expect(landed.searchParams.get('projectId'), 'the card opens on the receipt\'s project').toBe(projectA.id);
    expect(landed.searchParams.get('from'), 'the window starts on the receipt\'s day').toBe(receiptDay);
    expect(landed.searchParams.get('to'), 'the window ends on the receipt\'s day').toBe(receiptDay);
    await expect(page.getByRole('heading', { level: 1, name: item2.nameEn })).toBeVisible();
    await expect(page.getByText(item2.code, { exact: true }).first()).toBeVisible();

    // 3. The two-step Escape. With results showing, the first closes the list and keeps the dialog; the second closes
    //    the dialog and the focus goes back to the button that opened it.
    await topBarButton.click();
    await expect(dialog).toBeVisible();
    await box.fill(item.code.slice(0, -1));
    await expect(itemRow.first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(listbox).toHaveCount(0); // a closed list is `hidden`, so it is out of the role tree
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(topBarButton).toBeFocused();

    // 4. A storekeeper's top bar has no search button (the server refuses the route to that role as well).
    const keeper = await englishPage(browser, contexts);
    await signIn(keeper, seeded.storekeeper, movements.entry.title);
    await expect(keeper.getByRole('banner')).toBeVisible();
    await expect(keeper.getByTestId('topbar-search')).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
