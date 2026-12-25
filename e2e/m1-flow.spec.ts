import { type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import arCatalog from '../apps/web/src/locales/ar/catalog.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import arSettings from '../apps/web/src/locales/ar/settings.json' with { type: 'json' };
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import enCatalog from '../apps/web/src/locales/en/catalog.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };
import enSettings from '../apps/web/src/locales/en/settings.json' with { type: 'json' };
import { completeForcedChange } from './temporary-password.ts';
import { qtyUnit } from './helpers/qty-unit.ts';

// Every user-visible string is read from the catalogue the app renders from, as in auth-session.spec.ts, so a
// wording change cannot make a working product look broken. M16 (audit-18 B4): the whole flow runs twice, once in
// each language, chosen by the stored locale a fresh context starts with. Both use Western digits (section 12), which
// is what makes the figures below the same in both runs; the Arabic run is the one that proves them inside an RTL
// document.
const COPY = {
  ar: { auth: arAuth, catalog: arCatalog, common: arCommon, movements: arMovements, settings: arSettings },
  en: { auth: enAuth, catalog: enCatalog, common: enCommon, movements: enMovements, settings: enSettings },
} as const;
type Lang = keyof typeof COPY;
type Copy = (typeof COPY)[Lang];

const FOUNDER_PASSWORD = 'correct horse battery';
const COMPANY = 'Cement Contractors';
const PROJECT = 'SYMPHONY';
const ITEM_CODE = 'CEMENT-01';
const UNIT = 'bag';
const CATEGORY = { en: 'Cement', ar: 'أسمنت' };

/** A storekeeper's phone (HANDOVER section 8.4). jsdom has no layout, so 360px means nothing there. */
const PHONE = { width: 360, height: 740 };

/** The catalogue holds i18next placeholders; the app interpolates them and so must a selector. */
const interpolate = (template: string, values: Record<string, string>): string =>
  template.replace(/{{(\w+)}}/g, (_match, key: string) => values[key] ?? '');

/** The price label names the company currency (M8, R7); a new company's is KES. */
const priceLabel = (copy: Copy): string => interpolate(copy.movements.entry.price, { currency: copy.common.currency.KES });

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
async function goTo(page: Page, copy: Copy, name: string): Promise<void> {
  const menu = page.getByRole('button', { name: copy.common.nav.open, exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('link', { name, exact: true }).click();
}

interface Entry {
  /** The type as the select offers it, in the run's language. */
  type: string;
  qty: string;
  /** Receipts carry their price inline; an issue has no price field. */
  price?: string;
  /** The quantity the screen should say is available before this entry is made. */
  available?: string;
}

/** One movement through the mobile entry screen, waiting for the server's answer rather than the notice alone. */
async function enterMovement(page: Page, copy: Copy, entry: Entry): Promise<void> {
  const { movements } = copy;
  await page.getByRole('radio', { name: entry.type, exact: true }).click();
  // One active project, so the project select has already chosen it.
  await page.getByLabel(movements.picker.label, { exact: true }).fill(ITEM_CODE);
  await page
    .getByRole('listbox', { name: movements.picker.results })
    .getByRole('option', { name: ITEM_CODE })
    .click();

  if (entry.available !== undefined) {
    const line = interpolate(movements.entry.available, { qty: qtyUnit(entry.available, UNIT) });
    await expect(page.getByText(line)).toBeVisible();
  }

  await page.getByLabel(new RegExp(`^${movements.entry.qty}`)).fill(entry.qty);
  if (entry.price !== undefined) {
    await page.getByLabel(priceLabel(copy), { exact: true }).fill(entry.price);
  }

  // The notice alone would also be satisfied by the notice left over from the previous
  // entry, so the created status is what the save is waited on.
  const created = page.waitForResponse(
    (r) => /\/api\/movements\/(receipt|issue)$/.test(r.url()) && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: movements.entry.submit, exact: true }).click();
  expect((await created).status()).toBe(201);
  await expect(page.getByText(movements.entry.saved)).toBeVisible();
  // The confirmation stands in for the form until the next entry is asked for (M12 Task 8).
  await page.getByRole('button', { name: movements.entry.confirm.recordAnother, exact: true }).click();
  await expect(page.getByLabel(movements.picker.label, { exact: true })).toBeFocused();
}

for (const lang of ['en', 'ar'] as const) {
  const copy = COPY[lang];
  const { auth, catalog, common, movements, settings } = copy;
  const LANGUAGE = { en: 'English', ar: 'Arabic' }[lang];

  test.describe(`M1 in ${LANGUAGE}`, () => {
    test.use({
      storageState: { cookies: [], origins: [{ origin: 'http://localhost:5173', localStorage: [{ name: 'raseed.locale', value: lang }] }] },
    });

    test(`a company can go from signup to a valued item card in ${LANGUAGE}`, async ({ page }) => {
      // Signup, a project, a second user, a category, an item, three movements and the card:
      // well past the default per-test timeout.
      test.slow();

      const stamp = Date.now();
      const founderEmail = `e2e-${stamp}-m1-${lang}@example.com`;
      const managerEmail = `e2e-${stamp}-stores-${lang}@example.com`;
      let temporaryPassword = '';

      await test.step('the founder signs up and creates SYMPHONY', async () => {
        await page.goto('/signup');
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        await page.getByLabel(auth.signup.companyName, { exact: true }).fill(COMPANY);
        await page.getByLabel(auth.signup.name, { exact: true }).fill('M1 Founder');
        await page.getByLabel(auth.signup.email, { exact: true }).fill(founderEmail);
        await page.getByLabel(auth.signup.password, { exact: true }).fill(FOUNDER_PASSWORD);
        // M16 Task 6: the terms checkbox renders only once a Terms version is published (terms_versions, M17c); none is today.
        await expect(page.getByRole('checkbox')).toHaveCount(0);
        await page.getByRole('button', { name: auth.signup.submit }).click();

        await page.getByRole('link', { name: common.nav.projects, exact: true }).click();
        await page.getByLabel(settings.projects.nameLabel, { exact: true }).fill(PROJECT);
        await page.getByRole('button', { name: settings.projects.add }).click();
        await expect(page.getByRole('list', { name: settings.projects.listLabel })).toContainText(PROJECT);
      });

      await test.step('the founder adds a stores manager and is read the temporary password', async () => {
        await page.getByRole('link', { name: common.nav.users }).click();
        await page.getByLabel(settings.users.nameLabel, { exact: true }).fill('Stores Manager');
        await page.getByLabel(settings.users.emailLabel, { exact: true }).fill(managerEmail);
        // Catalog writes are the stores manager's (HANDOVER section 4): the form's default
        // STOREKEEPER is refused by the API and by the /items/new route alike.
        await page
          .getByLabel(settings.users.roleLabel, { exact: true })
          .selectOption({ label: settings.users.roles.STORES_MANAGER });
        const addUser = page.getByRole('button', { name: settings.users.add });
        await addUser.click();

        // There is no mail transport (D-011), so the password is shown once. The dialog
        // ignores Escape, backdrop clicks and any close button, and asks before an unload:
        // read it, tick the confirmation, press Done. Never navigate while it is open.
        const dialog = page.getByRole('dialog');
        temporaryPassword = (await dialog.locator('code').innerText()).trim();
        expect(temporaryPassword).toHaveLength(16);
        await dialog.getByLabel(settings.users.password.confirm, { exact: true }).check();
        await dialog.getByRole('button', { name: settings.users.password.done, exact: true }).click();

        // Carried from Task 12: the page is inert while the dialog is open, and jsdom does
        // not enforce inertness, so where focus lands once it closes can only be asserted
        // in a real browser. It must come back to the control that opened the dialog.
        await expect(addUser).toBeFocused();
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
      });

      await test.step('the stores manager signs in with that password, on a phone-sized screen', async () => {
        await page.getByTestId('account-menu').click();
        await page.getByRole('button', { name: common.nav.logout }).click();
        await page.setViewportSize(PHONE);
        await page.getByLabel(auth.login.identifier, { exact: true }).fill(managerEmail);
        await page.getByLabel(auth.login.password, { exact: true }).fill(temporaryPassword);
        await page.getByRole('button', { name: auth.login.submit }).click();
        // M8 (R8, superseding D-011's "no forced change"): a temporary password lands the new user on the
        // change screen, with no navigation, whatever they open; choosing their own password goes home.
        await expect(page.getByRole('navigation')).toHaveCount(0);
        // M17 (M17-h): a user the users screen creates starts in the creating manager's stored language (the founder
        // signed up in this run's language, and the form sends no locale), and a sign-in applies the user's own
        // language: the change screen is already in the run's language.
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        await completeForcedChange(page, temporaryPassword, auth);
        await expect(page.getByRole('heading', { name: common.dashboard.title })).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
      });

      await test.step('the stores manager adds the category and CEMENT-01', async () => {
        await goTo(page, copy, common.nav.items);
        await page.getByLabel(catalog.form.nameEn, { exact: true }).fill(CATEGORY.en);
        await page.getByLabel(catalog.form.nameAr, { exact: true }).fill(CATEGORY.ar);
        await page.getByRole('button', { name: catalog.categories.add }).click();
        // An item needs a category, so the category has to exist first. It is listed under the run's own name for it.
        await expect(page.getByRole('list', { name: catalog.categories.listLabel })).toContainText(CATEGORY[lang]);

        // The catalog is still empty, so its empty state offers Add item as well as the header (M12 Task 10):
        // the first item is added from the empty state's call to action.
        await page.getByTestId('empty-state').getByRole('link', { name: catalog.add }).click();
        await page.getByLabel(catalog.form.code, { exact: true }).fill(ITEM_CODE);
        await page.getByLabel(catalog.form.nameEn, { exact: true }).fill('Cement 50kg');
        await page.getByLabel(catalog.form.nameAr, { exact: true }).fill('أسمنت 50 كجم');
        await page.getByLabel(catalog.form.category, { exact: true }).selectOption({ label: CATEGORY[lang] });
        await page.getByLabel(catalog.form.unit, { exact: true }).fill(UNIT);
        await page.getByRole('button', { name: common.actions.save }).click();
        await expect(page.getByRole('table', { name: catalog.listLabel })).toContainText(ITEM_CODE);
      });

      await test.step('the three movements are entered on the mobile screen', async () => {
        await page.getByRole('navigation', { name: common.nav.bottomLabel }).getByRole('link', { name: common.nav.movements }).click();
        // Carried from Task 14, whose narrow-viewport test asserts class names only because
        // jsdom has no layout. This is the actual requirement of section 8.4.
        await expectNoHorizontalScroll(page, 'the movement entry screen');

        await test.step('a focused field near the end of the form scrolls above the sticky bar', async () => {
          // An issue has the longest form; at 360x740 it runs well past the screen, so the submit row sticks to the foot.
          await page.getByRole('radio', { name: movements.types.ISSUE, exact: true }).click();
          await expect(page.getByLabel(movements.entry.tags.block, { exact: true })).toBeVisible();
          const date = page.getByLabel(movements.entry.date, { exact: true });
          const bar = page.locator('.entry-submit-bar');
          // M23 (D-192 ruling 2): the bottom bar shares the foot of the screen; the submit bar sits directly above it.
          const bottomNav = page.getByRole('navigation', { name: common.nav.bottomLabel, exact: true });
          // At the suite's phone width and at 320px, the narrowest the checklist names.
          for (const size of [PHONE, { width: 320, height: 740 }]) {
            await page.setViewportSize(size);
            await expectNoHorizontalScroll(page, `the movement entry screen at ${size.width}px`);
            await page.getByRole('radio', { name: movements.types.ISSUE, exact: true }).focus();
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

            // Pre-flight R7 (c): jsdom has no layout, so only a browser shows the two bars do not overlap. The bottom bar
            // is its 3.5rem links and 1px border (--bottom-nav, no inset here), at the very foot of the screen, and the
            // submit bar ends at or above its top edge. Neither moves when the field loses focus (a tap on Submit blurs
            // it first; a bar that moved then would move the button under the finger).
            const focused = { bar: (await bar.boundingBox())!, nav: (await bottomNav.boundingBox())! };
            expect(focused.nav.height, `at ${size.width}px the bottom bar is no taller than the room kept for it`).toBeLessThanOrEqual(57.5);
            expect(focused.nav.y + focused.nav.height, `at ${size.width}px the bottom bar sits at the foot of the screen`).toBeCloseTo(size.height, 0);
            expect(focused.bar.y + focused.bar.height, `at ${size.width}px the submit bar ends above the bottom bar`).toBeLessThanOrEqual(focused.nav.y + 0.5);
            await date.blur();
            const blurred = { bar: (await bar.boundingBox())!, nav: (await bottomNav.boundingBox())! };
            expect(blurred, `at ${size.width}px a blur moves neither bar`).toEqual(focused);
          }
          await page.setViewportSize(PHONE);
        });

        await enterMovement(page, copy, { type: movements.types.RECEIPT, qty: '100', price: '800' });
        await enterMovement(page, copy, { type: movements.types.RECEIPT, qty: '50', price: '860' });
        // 100 @ 800 with 50 @ 860 is 150 @ 820, and the screen says so before the issue is
        // entered: the quantity available is what stops an over-issue being typed at all.
        await enterMovement(page, copy, { type: movements.types.ISSUE, qty: '60', available: '150' });
      });

      await test.step('the item card values what is left', async () => {
        await goTo(page, copy, common.nav.items);
        await page
          .getByRole('link', { name: interpolate(catalog.cardLabel, { code: ITEM_CODE }), exact: true })
          .click();

        // HANDOVER section 7.3's own numbers: 90 bags left, valued at 73,800.00, averaging
        // 820.00 — in Western digits in both languages, inside an RTL document in Arabic (section 12).
        await expect(page.getByTestId('balance-qty')).toHaveText('90');
        await expect(page.getByTestId('balance-value')).toHaveText('73,800.00');
        await expect(page.getByTestId('balance-avg')).toHaveText('820.00');
        await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');

        // The ledger itself (section 8.5): three movements, newest first, with the running balance
        // of the newest agreeing with the figures above, and the issue valued at the average.
        const runningQty = page.getByTestId('running-qty');
        await expect(runningQty).toHaveCount(3);
        await expect(runningQty.first()).toHaveText('90');
        await expect(page.getByTestId('running-value').first()).toHaveText('73,800.00');
        const issue = page.getByRole('row').filter({ hasText: movements.types.ISSUE });
        await expect(issue).toHaveCount(1);
        await expect(issue).toContainText('49,200.00');

        await expectNoHorizontalScroll(page, 'the item card');
      });

      await test.step('a receipt with no price waits for one, and the card names its project and its day', async () => {
        await page.getByRole('navigation', { name: common.nav.bottomLabel }).getByRole('link', { name: common.nav.movements }).click();
        // Section 14: most of the pilot customer's receipts arrive with no price at all.
        await enterMovement(page, copy, { type: movements.types.RECEIPT, qty: '10', available: '90' });

        await goTo(page, copy, common.nav.items);
        await page
          .getByRole('link', { name: interpolate(catalog.cardLabel, { code: ITEM_CODE }), exact: true })
          .click();

        // The quantity counts at once; the value does not, because the cost is unknown (section 7.3).
        await expect(page.getByTestId('balance-qty')).toHaveText('100');
        await expect(page.getByTestId('balance-value')).toHaveText('73,800.00');
        await expect(page.getByTestId('balance-avg')).toHaveText('738.00');
        const provisional = interpolate(movements.card.provisional_one, { n: '1' });
        await expect(page.getByText(provisional)).toBeVisible();

        // A stores manager sees the consolidated card, so every row says which site it belongs to.
        // This step runs at phone width, where the ledger is cards and its header row is not displayed (M23 final
        // review I1), so the Project column header is read from the DOM rather than the accessibility tree.
        const table = page.getByRole('table');
        await expect(table.locator('thead th').filter({ hasText: movements.card.project })).toHaveCount(1);
        await expect(table).toContainText(PROJECT);

        // The day is the company's (D-024): a new company's zone is Africa/Nairobi, whatever the
        // machine's. en-CA formats as YYYY-MM-DD.
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        // The first row with cells: at this width the header row is not displayed, so it is not counted (final review I1).
        const firstRow = page.getByRole('row').filter({ has: page.getByRole('cell') }).first();
        await expect(firstRow.getByRole('cell').first()).toHaveText(today);
      });

      await test.step('the stores manager prices it late and the whole ledger is revalued', async () => {
        // The notice leads to the row rather than only counting it.
        await page.getByRole('button', { name: movements.card.goToPending, exact: true }).click();
        await expect(page.locator('#card-first-price-pending')).toBeFocused();

        await page.getByRole('button', { name: movements.card.price.action, exact: true }).click();
        await page.getByLabel(interpolate(movements.card.price.label, { currency: common.currency.KES }), { exact: true }).fill('900');

        const priced = page.waitForResponse(
          (r) => /\/api\/movements\/[^/]+\/price$/.test(r.url()) && r.request().method() === 'PATCH',
        );
        await page.getByRole('button', { name: movements.card.price.save, exact: true }).click();
        expect((await priced).status()).toBe(200);

        // 90 bags at 820 with 10 at 900 is 100 bags at 828: the server replayed the ledger and the card
        // read it again. Nothing on this screen could have computed these from the PATCH response.
        await expect(page.getByText(movements.card.price.saved)).toBeVisible();
        await expect(page.getByTestId('balance-value')).toHaveText('82,800.00');
        await expect(page.getByTestId('balance-avg')).toHaveText('828.00');
        await expect(page.getByTestId('balance-qty')).toHaveText('100');
        await expect(page.getByText(interpolate(movements.card.provisional_one, { n: '1' }))).toBeHidden();
        await expect(page.getByRole('button', { name: movements.card.price.action })).toHaveCount(0);
      });
    });
  });
}
