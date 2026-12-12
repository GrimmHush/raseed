import { type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCatalog from '../apps/web/src/locales/ar/catalog.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arSettings from '../apps/web/src/locales/ar/settings.json' with { type: 'json' };
import { completeForcedChange } from './temporary-password.ts';
import { qtyUnit } from './helpers/qty-unit.ts';

// The price label names the company currency (M8, R7); a new company's is KES.
const PRICE_LABEL = arMovements.entry.price.replace('{{currency}}', arCommon.currency.KES);

// Every user-visible string is read from the catalogue the app renders from, as in
// auth-session.spec.ts, so a wording change cannot make a working product look broken.
// A fresh browser context has no stored locale, so the app is in Arabic (its default)
// throughout: that is what makes the Western-digit figures below meaningful, and it is
// the one assertion in this milestone that can only be made at this layer.

const FOUNDER_PASSWORD = 'correct horse battery';
const COMPANY = 'Cement Contractors';
const PROJECT = 'SYMPHONY';
const ITEM_CODE = 'CEMENT-01';
const UNIT = 'bag';
const CATEGORY_AR = 'أسمنت';

/** A storekeeper's phone (HANDOVER section 8.4). jsdom has no layout, so 360px means nothing there. */
const PHONE = { width: 360, height: 740 };

/** The catalogue holds i18next placeholders; the app interpolates them and so must a selector. */
const interpolate = (template: string, values: Record<string, string>): string =>
  template.replace(/{{(\w+)}}/g, (_match, key: string) => values[key] ?? '');

/**
 * A horizontal scrollbar on a phone is the failure "mobile-first" exists to prevent.
 * Both numbers are read so a failure says how far over the page ran. Soft on purpose,
 * and the only soft assertion here: it is asked of two screens, and knowing whether
 * both overflow or only one is the difference between a layout bug and a shared one.
 */
async function expectNoHorizontalScroll(page: Page, where: string): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => {
    const el = document.scrollingElement ?? document.documentElement;
    return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
  });
  expect.soft(scrollWidth, `${where} scrolls sideways at ${PHONE.width}px`).toBeLessThanOrEqual(clientWidth);
}

/**
 * Follows a main-navigation link. Below the lg breakpoint the links live in a drawer behind the
 * menu button; at desktop width the sidebar is always there, so the button is not rendered visible.
 */
async function goTo(page: Page, name: string): Promise<void> {
  const menu = page.getByRole('button', { name: arCommon.nav.open, exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('link', { name, exact: true }).click();
}

interface Entry {
  /** The type as the select offers it, in Arabic. */
  type: string;
  qty: string;
  /** Receipts carry their price inline; an issue has no price field. */
  price?: string;
  /** The quantity the screen should say is available before this entry is made. */
  available?: string;
}

/** One movement through the mobile entry screen, waiting for the server's answer rather than the notice alone. */
async function enterMovement(page: Page, entry: Entry): Promise<void> {
  await page.getByRole('radio', { name: entry.type, exact: true }).click();
  // One active project, so the project select has already chosen it.
  await page.getByLabel(arMovements.picker.label, { exact: true }).fill(ITEM_CODE);
  await page
    .getByRole('listbox', { name: arMovements.picker.results })
    .getByRole('option', { name: ITEM_CODE })
    .click();

  if (entry.available !== undefined) {
    const line = interpolate(arMovements.entry.available, { qty: qtyUnit(entry.available, UNIT) });
    await expect(page.getByText(line)).toBeVisible();
  }

  await page.getByLabel(new RegExp(`^${arMovements.entry.qty}`)).fill(entry.qty);
  if (entry.price !== undefined) {
    await page.getByLabel(PRICE_LABEL, { exact: true }).fill(entry.price);
  }

  // The notice alone would also be satisfied by the notice left over from the previous
  // entry, so the created status is what the save is waited on.
  const created = page.waitForResponse(
    (r) => /\/api\/movements\/(receipt|issue)$/.test(r.url()) && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: arMovements.entry.submit, exact: true }).click();
  expect((await created).status()).toBe(201);
  await expect(page.getByText(arMovements.entry.saved)).toBeVisible();
  // The confirmation stands in for the form until the next entry is asked for (M12 Task 8).
  await page.getByRole('button', { name: arMovements.entry.confirm.recordAnother, exact: true }).click();
  await expect(page.getByLabel(arMovements.picker.label, { exact: true })).toBeFocused();
}

test('a company can go from signup to a valued item card in Arabic', async ({ page }) => {
  // Signup, a project, a second user, a category, an item, three movements and the card:
  // well past the default per-test timeout.
  test.slow();

  const stamp = Date.now();
  const founderEmail = `e2e-${stamp}-m1@example.com`;
  const managerEmail = `e2e-${stamp}-stores@example.com`;
  let temporaryPassword = '';

  await test.step('the founder signs up and creates SYMPHONY', async () => {
    await page.goto('/signup');
    await page.getByLabel(arAuth.signup.companyName, { exact: true }).fill(COMPANY);
    await page.getByLabel(arAuth.signup.name, { exact: true }).fill('M1 Founder');
    await page.getByLabel(arAuth.signup.email, { exact: true }).fill(founderEmail);
    await page.getByLabel(arAuth.signup.password, { exact: true }).fill(FOUNDER_PASSWORD);
    await page.getByRole('button', { name: arAuth.signup.submit }).click();

    await page.getByRole('link', { name: arCommon.nav.projects, exact: true }).click();
    await page.getByLabel(arSettings.projects.nameLabel, { exact: true }).fill(PROJECT);
    await page.getByRole('button', { name: arSettings.projects.add }).click();
    await expect(page.getByRole('list', { name: arSettings.projects.listLabel })).toContainText(PROJECT);
  });

  await test.step('the founder adds a stores manager and is read the temporary password', async () => {
    await page.getByRole('link', { name: arCommon.nav.users }).click();
    await page.getByLabel(arSettings.users.nameLabel, { exact: true }).fill('Stores Manager');
    await page.getByLabel(arSettings.users.emailLabel, { exact: true }).fill(managerEmail);
    // Catalog writes are the stores manager's (HANDOVER section 4): the form's default
    // STOREKEEPER is refused by the API and by the /items/new route alike.
    await page
      .getByLabel(arSettings.users.roleLabel, { exact: true })
      .selectOption({ label: arSettings.users.roles.STORES_MANAGER });
    const addUser = page.getByRole('button', { name: arSettings.users.add });
    await addUser.click();

    // There is no mail transport (D-011), so the password is shown once. The dialog
    // ignores Escape, backdrop clicks and any close button, and asks before an unload:
    // read it, tick the confirmation, press Done. Never navigate while it is open.
    const dialog = page.getByRole('dialog');
    temporaryPassword = (await dialog.locator('code').innerText()).trim();
    expect(temporaryPassword).toHaveLength(16);
    await dialog.getByLabel(arSettings.users.password.confirm, { exact: true }).check();
    await dialog.getByRole('button', { name: arSettings.users.password.done, exact: true }).click();

    // Carried from Task 12: the page is inert while the dialog is open, and jsdom does
    // not enforce inertness, so where focus lands once it closes can only be asserted
    // in a real browser. It must come back to the control that opened the dialog.
    await expect(addUser).toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  });

  await test.step('the stores manager signs in with that password, on a phone-sized screen', async () => {
    await page.getByRole('button', { name: arCommon.nav.logout }).click();
    await page.setViewportSize(PHONE);
    await page.getByLabel(arAuth.login.identifier, { exact: true }).fill(managerEmail);
    await page.getByLabel(arAuth.login.password, { exact: true }).fill(temporaryPassword);
    await page.getByRole('button', { name: arAuth.login.submit }).click();
    // M8 (R8, superseding D-011's "no forced change"): a temporary password lands the new user on the
    // change screen, with no navigation, whatever they open; choosing their own password goes home.
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await completeForcedChange(page, temporaryPassword);
    await expect(page.getByRole('heading', { name: arCommon.dashboard.title })).toBeVisible();
  });

  await test.step('the stores manager adds the category and CEMENT-01', async () => {
    await goTo(page, arCommon.nav.items);
    await page.getByLabel(arCatalog.form.nameEn, { exact: true }).fill('Cement');
    await page.getByLabel(arCatalog.form.nameAr, { exact: true }).fill(CATEGORY_AR);
    await page.getByRole('button', { name: arCatalog.categories.add }).click();
    // An item needs a category, so the category has to exist first.
    await expect(page.getByRole('list', { name: arCatalog.categories.listLabel })).toContainText(CATEGORY_AR);

    // The catalog is still empty, so its empty state offers Add item as well as the header (M12 Task 10):
    // the first item is added from the empty state's call to action.
    await page.getByTestId('empty-state').getByRole('link', { name: arCatalog.add }).click();
    await page.getByLabel(arCatalog.form.code, { exact: true }).fill(ITEM_CODE);
    await page.getByLabel(arCatalog.form.nameEn, { exact: true }).fill('Cement 50kg');
    await page.getByLabel(arCatalog.form.nameAr, { exact: true }).fill('أسمنت 50 كجم');
    await page.getByLabel(arCatalog.form.category, { exact: true }).selectOption({ label: CATEGORY_AR });
    await page.getByLabel(arCatalog.form.unit, { exact: true }).fill(UNIT);
    await page.getByRole('button', { name: arCommon.actions.save }).click();
    await expect(page.getByRole('list', { name: arCatalog.listLabel })).toContainText(ITEM_CODE);
  });

  await test.step('the three movements are entered on the mobile screen', async () => {
    await page.getByRole('link', { name: arCommon.nav.movements }).click();
    // Carried from Task 14, whose narrow-viewport test asserts class names only because
    // jsdom has no layout. This is the actual requirement of section 8.4.
    await expectNoHorizontalScroll(page, 'the movement entry screen');

    await test.step('a focused field near the end of the form scrolls above the sticky bar', async () => {
      // An issue has the longest form; at 360x740 it runs well past the screen, so the submit row sticks to the foot.
      await page.getByRole('radio', { name: arMovements.types.ISSUE, exact: true }).click();
      await expect(page.getByLabel(arMovements.entry.tags.block, { exact: true })).toBeVisible();
      const date = page.getByLabel(arMovements.entry.date, { exact: true });
      const bar = page.locator('.entry-submit-bar');
      // At the suite's phone width and at 320px, the narrowest the checklist names.
      for (const size of [PHONE, { width: 320, height: 740 }]) {
        await page.setViewportSize(size);
        await expectNoHorizontalScroll(page, `the movement entry screen at ${size.width}px`);
        await page.getByRole('radio', { name: arMovements.types.ISSUE, exact: true }).focus();
        // Park the date field at the foot of the screen, inside the viewport but under the bar: focusing a field that
        // is already on screen does not scroll unless the page's scroll padding says that strip is covered.
        await date.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - (window.innerHeight - 16)));
        const parked = { date: (await date.boundingBox())!, bar: (await bar.boundingBox())! };
        expect(parked.date.y + parked.date.height, `at ${size.width}px the setup puts the field under the bar`).toBeGreaterThan(parked.bar.y);
        await date.focus();
        await expect(date).toBeFocused();
        await expect
          .poll(async () => {
            const [field, foot] = [(await date.boundingBox())!, (await bar.boundingBox())!];
            return field.y + field.height <= foot.y;
          }, { message: `at ${size.width}px the focused date field is above the sticky submit bar` })
          .toBe(true);
      }
      await page.setViewportSize(PHONE);
    });

    await enterMovement(page, { type: arMovements.types.RECEIPT, qty: '100', price: '800' });
    await enterMovement(page, { type: arMovements.types.RECEIPT, qty: '50', price: '860' });
    // 100 @ 800 with 50 @ 860 is 150 @ 820, and the screen says so before the issue is
    // entered: the quantity available is what stops an over-issue being typed at all.
    await enterMovement(page, { type: arMovements.types.ISSUE, qty: '60', available: '150' });
  });

  await test.step('the item card values what is left', async () => {
    await goTo(page, arCommon.nav.items);
    await page
      .getByRole('link', { name: interpolate(arCatalog.cardLabel, { code: ITEM_CODE }), exact: true })
      .click();

    // HANDOVER section 7.3's own numbers: 90 bags left, valued at 73,800.00, averaging
    // 820.00 — in Western digits inside an RTL document (section 12).
    await expect(page.getByTestId('balance-qty')).toHaveText('90');
    await expect(page.getByTestId('balance-value')).toHaveText('73,800.00');
    await expect(page.getByTestId('balance-avg')).toHaveText('820.00');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    // The ledger itself (section 8.5): three movements, with the running balance of the
    // last one agreeing with the figures above, and the issue valued at the average.
    const runningQty = page.getByTestId('running-qty');
    await expect(runningQty).toHaveCount(3);
    await expect(runningQty.last()).toHaveText('90');
    await expect(page.getByTestId('running-value').last()).toHaveText('73,800.00');
    const issue = page.getByRole('row').filter({ hasText: arMovements.types.ISSUE });
    await expect(issue).toHaveCount(1);
    await expect(issue).toContainText('49,200.00');

    await expectNoHorizontalScroll(page, 'the item card');
  });

  await test.step('a receipt with no price waits for one, and the card names its project and its day', async () => {
    await page.getByRole('link', { name: arCommon.nav.movements }).click();
    // Section 14: most of the pilot customer's receipts arrive with no price at all.
    await enterMovement(page, { type: arMovements.types.RECEIPT, qty: '10', available: '90' });

    await goTo(page, arCommon.nav.items);
    await page
      .getByRole('link', { name: interpolate(arCatalog.cardLabel, { code: ITEM_CODE }), exact: true })
      .click();

    // The quantity counts at once; the value does not, because the cost is unknown (section 7.3).
    await expect(page.getByTestId('balance-qty')).toHaveText('100');
    await expect(page.getByTestId('balance-value')).toHaveText('73,800.00');
    await expect(page.getByTestId('balance-avg')).toHaveText('738.00');
    await expect(page.getByText(arMovements.card.provisional_one)).toBeVisible();

    // A stores manager sees the consolidated card, so every row says which site it belongs to.
    const table = page.getByRole('table');
    await expect(table.getByRole('columnheader', { name: arMovements.card.project })).toBeVisible();
    await expect(table).toContainText(PROJECT);

    // The day is the company's (D-024): a new company's zone is Africa/Nairobi, whatever the
    // machine's. en-CA formats as YYYY-MM-DD.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    await expect(page.getByRole('row').nth(1).getByRole('cell').first()).toHaveText(today);
  });

  await test.step('the stores manager prices it late and the whole ledger is revalued', async () => {
    // The notice leads to the row rather than only counting it.
    await page.getByRole('button', { name: arMovements.card.goToPending, exact: true }).click();
    await expect(page.locator('#card-first-price-pending')).toBeFocused();

    await page.getByRole('button', { name: arMovements.card.price.action, exact: true }).click();
    await page.getByLabel(arMovements.card.price.label.replace('{{currency}}', arCommon.currency.KES), { exact: true }).fill('900');

    const priced = page.waitForResponse(
      (r) => /\/api\/movements\/[^/]+\/price$/.test(r.url()) && r.request().method() === 'PATCH',
    );
    await page.getByRole('button', { name: arMovements.card.price.save, exact: true }).click();
    expect((await priced).status()).toBe(200);

    // 90 bags at 820 with 10 at 900 is 100 bags at 828: the server replayed the ledger and the card
    // read it again. Nothing on this screen could have computed these from the PATCH response.
    await expect(page.getByText(arMovements.card.price.saved)).toBeVisible();
    await expect(page.getByTestId('balance-value')).toHaveText('82,800.00');
    await expect(page.getByTestId('balance-avg')).toHaveText('828.00');
    await expect(page.getByTestId('balance-qty')).toHaveText('100');
    await expect(page.getByText(arMovements.card.provisional_one)).toBeHidden();
    await expect(page.getByRole('button', { name: arMovements.card.price.action })).toHaveCount(0);
  });
});
