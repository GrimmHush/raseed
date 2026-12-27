import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { PLATFORM_ADMIN_PASSWORD } from './global-setup.ts';
import { homeHeading } from './helpers/home.ts';
import { focusStop, tabTo } from './helpers/keyboard-focus.ts';
import { enrolThroughUi, platformPasswordStep } from './helpers/platform-mfa.ts';
import { ALL_ROLES, SCREEN_ROUTES, type Role } from './helpers/screen-routes.ts';
import { seedScreens, type Credentials, type SeededScreens } from './helpers/seed-screens.ts';
import enAssets from '../apps/web/src/locales/en/assets.json' with { type: 'json' };
import arAssets from '../apps/web/src/locales/ar/assets.json' with { type: 'json' };
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import enPlatform from '../apps/web/src/locales/en/platform.json' with { type: 'json' };
import arPlatform from '../apps/web/src/locales/ar/platform.json' with { type: 'json' };
import enSettings from '../apps/web/src/locales/en/settings.json' with { type: 'json' };
import arSettings from '../apps/web/src/locales/ar/settings.json' with { type: 'json' };
import enTransfers from '../apps/web/src/locales/en/transfers.json' with { type: 'json' };
import arTransfers from '../apps/web/src/locales/ar/transfers.json' with { type: 'json' };

// M29 (checklist 02 "Every action reachable and operable by keyboard", D-210): every screen, in English and Arabic, with
// Tab alone. keyboard-only.spec.ts proves four whole jobs; this proves that no screen has a control the keyboard misses.
//
// On each screen, walk() finds every control on show and presses Tab from the start of the screen to its end. It reports:
//  - a control Tab never reached;
//  - a button, link or field taken out of the tab order (tabindex -1), unless it is a radio of a group or an option, which
//    the arrows reach;
//  - an element with a click handler that is not a control and holds none (a clickable div). React keeps an element's
//    handlers on the DOM node, in production builds too, so they can be read;
//  - a stop with no visible focus indicator (helpers/keyboard-focus.ts);
//  - a trap: the focus stays on one element.
// Native buttons, links and fields then work with Enter, Space and the arrows by the browser's own rules. What the app
// draws itself is tried: the buttons that expand something, the dialogs (opened by Enter, walked, closed by Escape, with
// the focus back on the opener), the phone's menu and bottom bar.
//
// Every role walks every screen it may open: one screen shows different controls to different roles. What only shows after
// an action, or with data the seed does not have, is walked where DIALOGS opens it and not otherwise.
//
// The sign-in forms are filled, not typed: keyboard-only.spec.ts signs in by keyboard. Findings are collected, so one run
// names them all.

const ORIGIN = 'http://localhost:5173';
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
const MAX_STOPS = 250;
/** A native date-and-time field is one element with a stop for each of its six parts and one for its calendar. */
const MAX_STOPS_IN_ONE = 8;
/** Expanders tried on one screen: a table repeats the same button on every row. */
const MAX_EXPANDERS = 3;

const COPY = {
  en: { assets: enAssets, auth: enAuth, common: enCommon, movements: enMovements, platform: enPlatform, settings: enSettings, transfers: enTransfers },
  ar: { assets: arAssets, auth: arAuth, common: arCommon, movements: arMovements, platform: arPlatform, settings: arSettings, transfers: arTransfers },
} as const;
type Lang = keyof typeof COPY;

const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{{${key}}}`, value), template);

const PUBLIC_PATHS = [
  '/', '/login', '/signup', '/forgot-password', `/reset-password?token=${'a'.repeat(64)}`, '/verify-email',
  '/terms', '/privacy', '/refunds', '/help', '/help/transfers', '/platform/login',
];

/** The dialogs a role's own buttons open on each screen. Opened and dismissed, never confirmed. */
type Dialogs = Record<string, (copy: (typeof COPY)[Lang]) => string[]>;
const DIALOGS: Partial<Record<Role, Dialogs>> = {
  MANAGEMENT: {
    'settings-custom-fields': ({ settings }) => [fill(settings.customFields.addTo, { entity: settings.customFields.entities.ITEM })],
    // The list opens on the first project; its storekeeper is there (seed-screens.ts).
    'settings-users': ({ settings }) => [
      fill(settings.users.deactivateFor, { name: 'A11y Keeper' }),
      fill(settings.users.resetPasswordFor, { name: 'A11y Keeper' }),
    ],
  },
  STORES_MANAGER: {
    'items-card': ({ movements }) => [movements.card.rowActions.void],
    'transfers-detail': ({ transfers }) => [transfers.cancel.open],
    assets: ({ assets }) => [assets.form.new],
    'assets-detail': ({ assets }) => [assets.form.edit, assets.assign.open, assets.return.open],
  },
  STOREKEEPER: { 'edit-requests': ({ movements }) => [movements.editRequests.cancel] },
};

/** The screen at rest: its h1, a quiet network. */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('h1').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
}

/**
 * Numbers every control on show inside `scope` (the attribute data-kbd) and names them, with the click handlers that sit
 * on something else. Left out: disabled and inert controls, tabindex -1 (an option, or the radios of a group that are not
 * the group's one stop), and a native radio that is not its group's stop.
 */
async function controls(page: Page, scope: string): Promise<{ names: string[]; clickOnly: string[]; removed: string[] }> {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector);
    if (!root) throw new Error(`no ${selector} on the page`);
    document.querySelectorAll('[data-kbd]').forEach((el) => el.removeAttribute('data-kbd'));
    const CONTROL = 'a[href], button, input:not([type=hidden]), select, textarea, details > summary:first-of-type, [tabindex], [contenteditable=true]';
    const shown = (el: Element) => el.checkVisibility({ visibilityProperty: true }) && !el.closest('[inert]');
    const nameOf = (el: Element) => {
      const text = (el.getAttribute('aria-label') ?? (el as HTMLElement).innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 50);
      return `<${el.tagName.toLowerCase()}${el.id ? ` #${el.id}` : ''}> "${text}"`;
    };
    const isStop = (el: Element) => {
      if ((el as HTMLElement).tabIndex < 0 || el.matches(':disabled') || !shown(el)) return false;
      if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || el.checked) return true;
      const group = Array.from(document.querySelectorAll<HTMLInputElement>('input[type=radio]')).filter((r) => r.name === el.name && r.form === el.form && !r.disabled);
      return !group.some((r) => r.checked) && group[0] === el;
    };
    const stops = Array.from(root.querySelectorAll(CONTROL)).filter(isStop);
    stops.forEach((el, i) => el.setAttribute('data-kbd', String(i)));
    const clickOnly = Array.from(root.querySelectorAll('*')).filter((el) => {
      const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
      const props = key ? (el as unknown as Record<string, { onClick?: unknown }>)[key] : undefined;
      if (!props?.onClick || !shown(el) || el.matches(':disabled')) return false;
      // An option is chosen from its combobox; a label passes the click to its field; a dialog's own click is its backdrop.
      if (el.matches('[role=option], [role=radio], label, dialog')) return false;
      return !el.closest('[data-kbd]') && !el.querySelector('[data-kbd]');
    });
    const removed = Array.from(root.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea')).filter(
      (el) => (el as HTMLElement).tabIndex < 0 && shown(el) && !el.matches(':disabled, [role=radio], [role=option]'),
    );
    return { names: stops.map(nameOf), clickOnly: clickOnly.map(nameOf), removed: removed.map(nameOf) };
  }, scope);
}

/** Tabs through `scope` from where the focus is until it leaves, or comes round again, and answers what is wrong there. */
async function tabThrough(page: Page, scope: string, where: string): Promise<string[]> {
  const { names, clickOnly, removed } = await controls(page, scope);
  const problems = [
    ...clickOnly.map((name) => `${where}: ${name} answers a click but is no control`),
    ...removed.map((name) => `${where}: ${name} is out of the tab order`),
  ];
  const reached = new Set<string>();
  let first: string | null = null;
  let last: string | null = null;
  let repeats = 0;
  for (let i = 0; ; i += 1) {
    if (i === MAX_STOPS) {
      problems.push(`${where}: still inside after ${MAX_STOPS} stops`);
      break;
    }
    await page.keyboard.press('Tab');
    const at = await page.evaluate((selector) => {
      const el = document.activeElement;
      if (!el || el === document.body || !document.querySelector(selector)?.contains(el)) return null;
      // A stop that was not there at the start (a list that filled late) gets a mark of its own and is judged like any other.
      if (!el.hasAttribute('data-kbd')) el.setAttribute('data-kbd', `late-${document.querySelectorAll('[data-kbd^="late-"]').length}`);
      return el.getAttribute('data-kbd');
    }, scope);
    if (at === null) break;
    repeats = at === last ? repeats + 1 : 0;
    if (repeats >= MAX_STOPS_IN_ONE) {
      problems.push(`${where}: the focus stays on ${names[Number(at)] ?? at}`);
      break;
    }
    if (at !== last && reached.has(at)) {
      // A dialog, or a whole page, comes round to its first stop. Coming back anywhere else is a trap.
      if (scope === 'main' || at !== first) problems.push(`${where}: the focus goes round to ${names[Number(at)] ?? at} and never leaves`);
      break;
    }
    first ??= at;
    reached.add(at);
    last = at;
    const stop = await focusStop(page);
    if (!stop.nativePicker && (!stop.focusVisible || stop.indicator === null)) problems.push(`${where}: ${stop.described} shows no focus`);
  }
  names.forEach((name, i) => {
    if (!reached.has(String(i))) problems.push(`${where}: Tab never reaches ${name}`);
  });
  return problems;
}

/** Puts the focus where a keyboard user's skip link does (the shell walk proves the link itself). */
async function focusMain(page: Page): Promise<void> {
  await page.locator('main').first().evaluate((main: HTMLElement) => {
    main.tabIndex = -1;
    main.focus();
  });
}

/** Buttons that say they expand something: Enter opens it, Enter again closes it. */
async function expanders(page: Page, where: string): Promise<string[]> {
  const problems: string[] = [];
  const closed = page.locator('main button[aria-expanded="false"]:visible');
  const count = Math.min(await closed.count(), MAX_EXPANDERS);
  const handles = await Promise.all(Array.from({ length: count }, (_, i) => closed.nth(i).elementHandle()));
  for (const button of handles) {
    if (!button) continue;
    await button.focus();
    for (const [key, wanted] of [['Enter', 'true'], ['Enter', 'false'], ['Space', 'true'], ['Space', 'false']] as const) {
      await page.keyboard.press(key);
      const now = await button.getAttribute('aria-expanded');
      if (now !== wanted) problems.push(`${where}: ${key} left "${await button.getAttribute('aria-label') ?? await button.innerText()}" at aria-expanded=${now}`);
    }
  }
  return problems;
}

/** Opens the dialog with Enter on its button, walks it, closes it with Escape, and checks where the focus went. */
async function dialogByKeyboard(page: Page, name: string, where: string, within = 'main'): Promise<string[]> {
  const opener = page.locator(within).getByRole('button', { name, exact: true }).first();
  await expect(opener, `${where}: the button "${name}"`).toBeVisible();
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.locator('dialog[open]');
  await expect(dialog, `${where}: Enter on "${name}" opens its dialog`).toHaveCount(1);
  const problems: string[] = [];
  if (!(await dialog.evaluate((el) => el.contains(document.activeElement)))) problems.push(`${where}, "${name}": the focus is not in the dialog`);
  // From the dialog's start, wherever it put the focus.
  await dialog.evaluate((el: HTMLElement) => {
    el.tabIndex = -1;
    el.focus();
  });
  problems.push(...(await tabThrough(page, 'dialog[open]', `${where}, "${name}"`)));
  await page.keyboard.press('Escape');
  await expect(dialog, `${where}: Escape closes "${name}"`).toHaveCount(0);
  if (!(await opener.evaluate((el) => el === document.activeElement))) problems.push(`${where}, "${name}": the focus did not come back to the button`);
  return problems;
}

async function signIn(page: Page, lang: Lang, who: Credentials): Promise<void> {
  const copy = COPY[lang].auth.login;
  await page.goto('/login');
  await page.getByLabel(copy.identifier, { exact: true }).fill(who.email);
  await page.getByLabel(copy.password, { exact: true }).fill(who.password);
  await page.getByRole('button', { name: copy.submit }).click();
  await expect(homeHeading(page, lang)).toBeVisible();
}

// CI may run the two languages and the console on different machines (D-232); each stays together, so it is seeded once.
test.describe.configure({ mode: 'parallel' });

for (const lang of ['en', 'ar'] as const) {
  // Not serial: a finding on one role must not hide the next one's.
  test.describe(`every screen by keyboard, in ${lang}`, () => {
    test.describe.configure({ mode: 'default' });
    let seeded: SeededScreens;
    test.use({
      viewport: DESKTOP,
      // Rings that fade in would be waited for at every stop.
      contextOptions: { reducedMotion: 'reduce' },
      storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: 'raseed.locale', value: lang }] }] },
    });

    test.beforeAll(async ({ browserName: _browserName }, testInfo) => {
      testInfo.setTimeout(120_000);
      seeded = await seedScreens(lang, 'kbdroutes');
    });

    // The walk itself: each fault it claims to find, planted on a real page, must be reported, and nothing else.
    test('the walk reports planted faults', async ({ page }) => {
      await page.goto('/login');
      await settled(page);
      await page.evaluate(() => {
        const main = document.querySelector('main')!;
        const add = (tag: string, text: string) => {
          const el = document.createElement(tag);
          el.textContent = text;
          main.append(el);
          return el;
        };
        add('button', 'planted no ring').style.setProperty('outline', 'none', 'important');
        add('button', 'planted removed').tabIndex = -1;
        Object.assign(add('div', 'planted click'), { __reactProps$planted: { onClick: () => undefined } });
        add('button', 'planted trap').addEventListener('keydown', (event) => { if (event.key === 'Tab') event.preventDefault(); });
        add('button', 'planted beyond the trap');
      });
      await focusMain(page);
      const found = await tabThrough(page, 'main', 'login');
      for (const fault of [
        /"planted no ring" shows no focus/,
        /"planted removed" is out of the tab order/,
        /"planted click" answers a click/,
        /the focus stays on .*"planted trap"/,
        /never reaches .*"planted beyond the trap"/,
      ]) expect(found.some((line) => fault.test(line)), `${String(fault)} in ${JSON.stringify(found)}`).toBe(true);
      expect(found.filter((line) => !line.includes('planted'))).toEqual([]);
    });

    test('the public pages', async ({ page }) => {
      test.slow();
      const problems: string[] = [];
      for (const path of PUBLIC_PATHS) {
        await page.goto(path);
        await settled(page);
        // From the top of the page, also where a field took the focus on load.
        await page.evaluate(() => {
          document.body.tabIndex = -1;
          document.body.focus();
          document.body.removeAttribute('tabindex');
        });
        problems.push(...(await tabThrough(page, 'body', path.split('?')[0]!)));
      }
      expect(problems).toEqual([]);
    });

    for (const role of ALL_ROLES) {
      test(`${role}: the shell and the screens`, async ({ page }) => {
        test.setTimeout(8 * 60_000);
        const { common, movements } = COPY[lang];
        const who = { MANAGEMENT: seeded.founder, STORES_MANAGER: seeded.storesManager, STOREKEEPER: seeded.storekeeper, ACCOUNTANT: seeded.accountant }[role];
        await signIn(page, lang, who);
        const problems: string[] = [];

        // The first Tab on a fresh page is the skip link, and it leads into the screen.
        await page.goto('/sync');
        await settled(page);
        await page.keyboard.press('Tab');
        await expect(page.getByRole('link', { name: common.skipToContent })).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.locator('main')).toBeFocused();
        await page.goto('/sync');
        await settled(page);
        problems.push(...(await tabThrough(page, 'body', `${role} shell`)));
        problems.push(...(await dialogByKeyboard(page, common.support.open, `${role} shell`, 'body')));
        if (role === 'MANAGEMENT' || role === 'STORES_MANAGER') problems.push(...(await dialogByKeyboard(page, common.search.label, `${role} shell`, 'body')));

        for (const route of SCREEN_ROUTES.filter((r) => r.roles.includes(role))) {
          const where = `${role} ${route.name}`;
          await page.goto(route.path(seeded));
          await settled(page);
          if (route.via) {
            const action = page.getByRole('link', { name: movements.card.rowActions[route.via.action], exact: true }).first();
            await action.focus();
            await page.keyboard.press('Enter');
            await expect(page).toHaveURL((url) => route.via!.lands.test(url.pathname));
            await settled(page);
          }
          await focusMain(page);
          problems.push(...(await tabThrough(page, 'main', where)));
          problems.push(...(await expanders(page, where)));
          for (const name of DIALOGS[role]?.[route.name]?.(COPY[lang]) ?? []) problems.push(...(await dialogByKeyboard(page, name, where)));
        }

        // The phone: the bottom bar, and the menu that slides over the page.
        await page.setViewportSize(PHONE);
        await page.goto('/sync');
        await settled(page);
        problems.push(...(await tabThrough(page, 'body', `${role} phone shell`)));
        const menu = page.getByRole('button', { name: common.nav.open, exact: true });
        await menu.focus();
        await page.keyboard.press('Enter');
        const drawer = page.locator('dialog[open]');
        await expect(drawer).toHaveCount(1);
        await drawer.evaluate((el: HTMLElement) => {
          el.tabIndex = -1;
          el.focus();
        });
        problems.push(...(await tabThrough(page, 'dialog[open]', `${role} phone menu`)));
        await page.keyboard.press('Escape');
        await expect(drawer).toHaveCount(0);
        await expect(menu).toBeFocused();

        expect(problems).toEqual([]);
      });
    }
  });
}

test.describe('the platform console by keyboard', () => {
  test.use({ viewport: DESKTOP, contextOptions: { reducedMotion: 'reduce' } });

  test('companies, a company, the audit trail and the metrics, in Arabic then English', async ({ page }) => {
    test.setTimeout(8 * 60_000);
    const email = process.env.E2E_PLATFORM_KEYBOARD_ADMIN_EMAIL;
    if (!email) throw new Error('E2E_PLATFORM_KEYBOARD_ADMIN_EMAIL is set by e2e/global-setup.ts; run through playwright.config.ts');
    // The console lists companies: one of its own, so it does not need another spec to have run on this database (D-232).
    await seedScreens('en', 'kbdconsole');
    // As a11y.spec.ts: the helpers are Arabic, and the session is in memory, so the console is moved through by its links.
    await platformPasswordStep(page, email, PLATFORM_ADMIN_PASSWORD);
    await enrolThroughUi(page);
    const problems: string[] = [];
    for (const lang of ['ar', 'en'] as const) {
      const { platform } = COPY[lang];
      if (lang === 'en') {
        await page.getByRole('button', { name: fill(arCommon.language.switchTo, { language: arCommon.language.en }) }).click();
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      }
      const walk = async (name: string) => {
        await settled(page);
        await focusMain(page);
        problems.push(...(await tabThrough(page, 'main', `platform ${name} ${lang}`)));
      };
      // The new page's heading, not only a quiet network: the network is quiet already while the old page still shows,
      // and the walk would then list the old page's controls and tab through the new one's.
      const open = async (name: string, title: string) => {
        await page.getByRole('link', { name, exact: true }).click();
        await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
      };
      await open(platform.nav.metrics, platform.metrics.title);
      await walk('metrics');
      await open(platform.nav.audit, platform.audit.title);
      await walk('audit');
      await open(platform.nav.companies, platform.companies.title);
      const table = page.getByRole('region', { name: fill(COPY[lang].common.tableRegion, { name: platform.companies.title }) });
      // The table holds every company of the test database, so only its first link is tried, and that company walked.
      const first = table.getByRole('link').first();
      await expect(first).toBeVisible();
      await focusMain(page);
      await tabTo(page, first, `platform companies ${lang}`);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/platform\/companies\/[0-9a-f-]+$/);
      await expect(page.locator('main').getByRole('link', { name: platform.nav.back, exact: true })).toBeVisible();
      await walk('company');
    }
    expect(problems).toEqual([]);
  });
});
