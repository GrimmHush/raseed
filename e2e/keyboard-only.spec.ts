import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { seedScreens, type SeededScreens } from './helpers/seed-screens.ts';
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import enReports from '../apps/web/src/locales/en/reports.json' with { type: 'json' };
import arReports from '../apps/web/src/locales/ar/reports.json' with { type: 'json' };
import enTransfers from '../apps/web/src/locales/en/transfers.json' with { type: 'json' };
import arTransfers from '../apps/web/src/locales/ar/transfers.json' with { type: 'json' };

// M12 Task 13 (checklist 02 "keyboard-only script"): the stores manager's working day with the keyboard alone, in
// English and Arabic. Sign in, record an issue, open the transfer in transit and confirm its receipt, then run a
// report. Nothing is clicked, filled or selected through Playwright's pointer or form helpers: after the one
// page.goto('/login') every step is keyboard.press or keyboard.type, and the locators below only read the page.
//
// Focus must be visible at every stop: after each Tab, Shift+Tab or arrow key, the focused element must match
// :focus-visible and draw an indicator of at least 2 CSS px (WCAG 2.4.7, and the thickness of 2.4.13). Two forms
// count, because the app has both (apps/web/src/index.css and the ui components):
//  - an outline: outline-style not `none`, width >= 2px, a colour that is not transparent (the global :focus-visible
//    rule; Tailwind's `outline-none` is a TRANSPARENT 2px outline, so a control that hides it does not pass here);
//  - a ring: the outermost box-shadow band `0 0 0 <spread>`, at least 2px wider than the band under it (Button's
//    white ring-offset is such a band, so it is never taken for the ring), with a colour that is not transparent
//    (Input, SelectField, Button and the other controls that draw `focus-visible:ring-2` instead of the outline).
// Either must also differ from the background it is drawn on (the nearest opaque ancestor background).
// The browser's own default ring (`auto`, 1px) does not pass, so this check fails if the global rule is removed.
// One exception, narrow and recorded as an annotation on the test: a native date field's calendar button. Tab stops
// on it inside the browser's closed shadow root, where the field matches only :focus-within and the ring drawn is the
// browser's own; the page cannot read its style. The same field's date parts, one stop earlier, are checked as usual.

const ORIGIN = 'http://localhost:5173';
const DESKTOP = { width: 1280, height: 720 };
/** Tab stops tried before a target is declared unreachable. */
const MAX_STOPS = 80;

const COPY = {
  en: { auth: enAuth, common: enCommon, movements: enMovements, reports: enReports, transfers: enTransfers },
  ar: { auth: arAuth, common: arCommon, movements: arMovements, reports: arReports, transfers: arTransfers },
} as const;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{{${key}}}`, value), template);

interface FocusStop { described: string; focusVisible: boolean; indicator: string | null; nativePicker: boolean }

/** What has focus, and the visible indicator it draws (null when none qualifies). */
async function focusStop(page: Page): Promise<FocusStop> {
  return page.evaluate(async () => {
    const el = document.activeElement;
    if (!el || el === document.body) return { described: '(nothing: the body)', focusVisible: false, indicator: null, nativePicker: false };
    // A control that fades its ring in (Input's `transition`) is read once the fade is over.
    await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => undefined)));
    const name = (el.getAttribute('aria-label') ?? (el as HTMLElement).innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const described = `<${el.tagName.toLowerCase()}${el.getAttribute('role') ? ` role=${el.getAttribute('role')}` : ''}${el.id ? ` #${el.id}` : ''}> "${name}"`;
    const style = getComputedStyle(el);
    const alpha = (colour: string) => {
      const m = /rgba?\(([^)]+)\)/.exec(colour);
      if (!m) return 1;
      const parts = m[1]!.split(/[\s,/]+/).filter(Boolean);
      return parts.length > 3 ? Number(parts[3]) : 1;
    };
    const channels = (colour: string) => (/rgba?\(([^)]+)\)/.exec(colour)?.[1] ?? '').split(/[\s,/]+/).filter(Boolean).slice(0, 3).map(Number).join(',');
    // What the indicator is drawn on: the first opaque background among the ancestors, or null on a gradient (whose
    // stops gradientContrast in a11y.spec.ts judges), where a colour cannot be compared with one value.
    const backdrop = (() => {
      for (let at = el.parentElement; at; at = at.parentElement) {
        const own = getComputedStyle(at);
        if (own.backgroundImage.includes('gradient')) return null;
        if (alpha(own.backgroundColor) > 0) return own.backgroundColor;
      }
      return 'rgb(255, 255, 255)';
    })();
    /** Not transparent, and not the colour of what it sits on (a white ring on a white card shows nothing). */
    const shows = (colour: string) => alpha(colour) > 0 && (backdrop === null || channels(colour) !== channels(backdrop));
    let indicator: string | null = null;
    if (style.outlineStyle !== 'none' && style.outlineStyle !== 'auto' && parseFloat(style.outlineWidth) >= 2 && shows(style.outlineColor)) {
      indicator = `outline ${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor}`;
    } else if (style.boxShadow !== 'none') {
      // Every outset, unblurred, zero-offset layer is a band around the control. Tailwind stacks the ring-offset band
      // (Button: white, 2px) under the ring (4px), so the band that shows outermost is the one with the largest spread,
      // and its visible width is its spread less the next band's. Only that band is judged.
      const bands = style.boxShadow
        .split(/,(?![^(]*\))/)
        .map((layer) => layer.trim())
        .filter((layer) => !layer.includes('inset'))
        .map((layer) => {
          const colour = /rgba?\([^)]+\)/.exec(layer)?.[0] ?? 'rgb(0, 0, 0)';
          const [x = 0, y = 0, blur = 0, spread = 0] = layer.replace(colour, '').trim().split(/\s+/).filter((part) => part.endsWith('px')).map(parseFloat);
          return { colour, x, y, blur, spread };
        })
        .filter((band) => band.x === 0 && band.y === 0 && band.blur === 0 && band.spread > 0)
        .sort((a, b) => b.spread - a.spread);
      const [outer, inner] = bands;
      const width = outer ? outer.spread - (inner?.spread ?? 0) : 0;
      if (outer && width >= 2 && shows(outer.colour)) indicator = `ring ${width}px ${outer.colour}`;
    }
    // The calendar button of a native date field lives in the browser's closed shadow root: the field matches only
    // :focus-within, and the ring on the button is the browser's own, which the page cannot read.
    const nativePicker = el instanceof HTMLInputElement && el.type === 'date' && !el.matches(':focus') && el.matches(':focus-within');
    return { described, focusVisible: el.matches(':focus-visible'), indicator, nativePicker };
  });
}

/** Fails unless the focused element shows a keyboard focus indicator (see the header). */
async function expectFocusVisible(page: Page, step: string): Promise<FocusStop> {
  const stop = await focusStop(page);
  if (stop.nativePicker) {
    // The one stop the page cannot measure (focusStop). Recorded on the test, so the report can count it.
    test.info().annotations.push({ type: 'native date picker button', description: `${step}: ${stop.described}` });
    tally.nativePicker += 1;
    return stop;
  }
  expect(stop.focusVisible, `${step}: ${stop.described} does not match :focus-visible`).toBe(true);
  expect(stop.indicator, `${step}: ${stop.described} has no visible focus indicator (outline or ring of 2px or more)`).not.toBeNull();
  tally[stop.indicator!.startsWith('ring') ? 'ring' : 'outline'] += 1;
  return stop;
}

/** The stops checked in the running test, by the indicator found; reported as an annotation when it ends. */
const tally = { outline: 0, ring: 0, nativePicker: 0 };

const isFocused = (target: Locator) => target.evaluate((el) => el === document.activeElement);

/**
 * Presses Tab (or Shift+Tab) until `target` has focus, checking the focus indicator at every stop on the way.
 * Fails if it is not reached within MAX_STOPS.
 */
async function tabTo(page: Page, target: Locator, step: string, direction: 'forward' | 'backward' = 'forward'): Promise<void> {
  await expect(target, `${step}: the target is on the page`).toBeVisible();
  const key = direction === 'forward' ? 'Tab' : 'Shift+Tab';
  const passed: string[] = [];
  for (let i = 0; i < MAX_STOPS; i += 1) {
    await page.keyboard.press(key);
    const stop = await expectFocusVisible(page, `${step}, stop ${i + 1}`);
    passed.push(stop.described);
    if (await isFocused(target)) return;
  }
  throw new Error(`${step}: not reached after ${MAX_STOPS} presses of ${key}; passed ${passed.join(' -> ')}`);
}

/** Presses `key` (an arrow key on a focused control), then checks the focus indicator on whatever now has focus. */
async function press(page: Page, key: string, step: string): Promise<void> {
  await page.keyboard.press(key);
  await expectFocusVisible(page, `${step} (${key})`);
}

/** The selected option's text of a focused native select. */
const selectedText = (select: Locator) => select.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? '');

for (const lang of ['en', 'ar'] as const) {
  const { auth, common, movements, reports, transfers } = COPY[lang];

  test.describe(`keyboard only, in ${lang}`, () => {
    test('sign in, record an issue, receive the transfer, run a report', async ({ browser }) => {
      // Seeding, and a day's work in two languages through a key at a time.
      test.slow();
      Object.assign(tally, { outline: 0, ring: 0, nativePicker: 0 });
      const seeded: SeededScreens = await seedScreens(lang, 'kbd');
      const context = await browser.newContext({
        baseURL: ORIGIN,
        viewport: DESKTOP,
        storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: 'raseed.locale', value: lang }] }] },
      });
      const page = await context.newPage();
      const forward = lang === 'ar' ? 'ArrowLeft' : 'ArrowRight';
      const nav = page.getByRole('navigation', { name: common.nav.label });

      // ---- Sign in ---------------------------------------------------------------------------------------------------
      await page.goto('/login');
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      const identifier = page.getByLabel(auth.login.identifier, { exact: true });
      await tabTo(page, identifier, 'sign in: the identifier');
      await page.keyboard.type(seeded.storesManager.email);
      await tabTo(page, page.getByLabel(auth.login.password, { exact: true }), 'sign in: the password');
      await page.keyboard.type(seeded.storesManager.password);
      await tabTo(page, page.getByRole('button', { name: auth.login.submit, exact: true }), 'sign in: the button');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1, name: common.dashboard.title })).toBeVisible();

      // ---- Record an issue -------------------------------------------------------------------------------------------
      // The sidebar comes before the screen in the tab order: back from the dashboard's heading to the nav link.
      await tabTo(page, nav.getByRole('link', { name: new RegExp(`^${escape(common.nav.movements)}`) }), 'record: the nav link', 'backward');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1, name: movements.entry.title })).toBeFocused();

      const types = page.getByRole('radiogroup', { name: movements.entry.type, exact: true });
      // One tab stop for the group (roving tabindex): it lands on the checked type.
      await tabTo(page, types.getByRole('radio', { checked: true }), 'record: the movement type');
      const issue = types.getByRole('radio', { name: movements.types.ISSUE, exact: true });
      // The arrow that moves forward follows the reading direction: Left in Arabic.
      for (let i = 0; i < 6 && (await issue.getAttribute('aria-checked')) !== 'true'; i += 1) {
        await press(page, forward, 'record: the movement type');
      }
      await expect(issue).toHaveAttribute('aria-checked', 'true');
      await expect(issue).toBeFocused();

      // Two projects: the select starts on its placeholder. Arrow keys change a closed select.
      const project = page.getByLabel(movements.entry.project, { exact: true });
      await tabTo(page, project, 'record: the project');
      for (let i = 0; i < 4 && (await selectedText(project)) !== seeded.projectA.name; i += 1) {
        await press(page, 'ArrowDown', 'record: the project');
      }
      expect(await selectedText(project)).toBe(seeded.projectA.name);

      const picker = page.getByRole('combobox', { name: movements.picker.label });
      await tabTo(page, picker, 'record: the item picker');
      await page.keyboard.type(seeded.item.code);
      const option = page.getByRole('listbox', { name: movements.picker.results }).getByRole('option', { name: new RegExp(escape(seeded.item.code)) });
      await expect(option.first()).toBeVisible();
      for (let i = 0; i < 5 && (await option.first().getAttribute('aria-selected')) !== 'true'; i += 1) {
        await press(page, 'ArrowDown', 'record: the picker results');
      }
      await expect(option.first()).toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('Enter');

      const qty = page.getByLabel(new RegExp(`^${escape(movements.entry.qty)}`));
      await tabTo(page, qty, 'record: the quantity');
      await page.keyboard.type('1');
      const created = page.waitForResponse((r) => /\/api\/movements\/issue$/.test(r.url()) && r.request().method() === 'POST');
      await tabTo(page, page.getByRole('button', { name: movements.entry.submit, exact: true }), 'record: the submit button');
      await page.keyboard.press('Enter');
      expect((await created).status()).toBe(201);
      await expect(page.getByText(movements.entry.saved)).toBeVisible();
      await expect(page.getByRole('button', { name: movements.entry.confirm.recordAnother, exact: true })).toBeVisible();

      // ---- Open the transfer and confirm its receipt -----------------------------------------------------------------
      await tabTo(page, nav.getByRole('link', { name: new RegExp(`^${escape(common.nav.transfers)}`) }), 'transfer: the nav link', 'backward');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1, name: transfers.title })).toBeFocused();
      const route = fill(transfers.list.route, { from: seeded.projectA.name, to: seeded.projectB.name });
      const row = page.getByRole('link').filter({ hasText: seeded.projectB.name }).filter({ hasText: seeded.projectA.name });
      await expect(row, `the list shows "${route}"`).toHaveCount(1);
      await tabTo(page, row, 'transfer: the row');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/transfers/${seeded.transferId}$`));
      await expect(page.getByRole('heading', { level: 1, name: transfers.detail.title })).toBeFocused();
      const received = page.waitForResponse((r) => /\/api\/transfers\/[0-9a-f-]+\/receive$/.test(r.url()) && r.request().method() === 'POST');
      await tabTo(page, page.getByRole('button', { name: transfers.receive.confirm, exact: true }), 'transfer: Confirm receipt');
      await page.keyboard.press('Enter');
      expect((await received).ok()).toBe(true);
      await expect(page.getByText(transfers.receive.done)).toBeVisible();

      // ---- Run a report ----------------------------------------------------------------------------------------------
      await tabTo(page, nav.getByRole('link', { name: new RegExp(`^${escape(common.nav.reports)}`) }), 'report: the nav link', 'backward');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1, name: reports.title })).toBeFocused();
      const picked = page.getByLabel(reports.picker, { exact: true });
      await tabTo(page, picked, 'report: the report picker');
      const before = await selectedText(picked);
      await press(page, 'ArrowDown', 'report: the report picker');
      // The select is controlled by the URL (?report=), so the new choice shows once the route has re-rendered.
      await expect(page).toHaveURL(/[?&]report=/);
      await expect.poll(() => selectedText(picked), { message: 'ArrowDown chose another report' }).not.toBe(before);
      expect(Object.values(reports.names)).toContain(await selectedText(picked));
      // Its result, as a focusable "Table: <title>" region (TableWrap), reached from the picker.
      const table = page.getByRole('region', { name: new RegExp(`^${escape(fill(common.tableRegion, { name: '' }))}`) });
      await expect(table.first()).toBeVisible();
      await tabTo(page, table.first(), 'report: the result table');

      test.info().annotations.push({
        type: 'focus stops checked',
        description: `${tally.outline + tally.ring + tally.nativePicker}: outline ${tally.outline}, ring ${tally.ring}, native date picker button ${tally.nativePicker}`,
      });

      await context.close();
    });
  });
}
