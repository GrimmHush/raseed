import AxeBuilder from '@axe-core/playwright';
import { request, type APIRequestContext, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { settleTemporaryPassword } from './temporary-password.ts';
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import enBilling from '../apps/web/src/locales/en/billing.json' with { type: 'json' };
import arBilling from '../apps/web/src/locales/ar/billing.json' with { type: 'json' };
import enCatalog from '../apps/web/src/locales/en/catalog.json' with { type: 'json' };
import arCatalog from '../apps/web/src/locales/ar/catalog.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import enLanding from '../apps/web/src/locales/en/landing.json' with { type: 'json' };
import arLanding from '../apps/web/src/locales/ar/landing.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import enPlatform from '../apps/web/src/locales/en/platform.json' with { type: 'json' };
import arPlatform from '../apps/web/src/locales/ar/platform.json' with { type: 'json' };
import enReports from '../apps/web/src/locales/en/reports.json' with { type: 'json' };
import arReports from '../apps/web/src/locales/ar/reports.json' with { type: 'json' };
import enSettings from '../apps/web/src/locales/en/settings.json' with { type: 'json' };
import arSettings from '../apps/web/src/locales/ar/settings.json' with { type: 'json' };

// M11 Task 6 (gap 14, checklist 02 "axe on every route, both languages"): axe-core over the key screens, in
// English and Arabic, against the built bundle. A screen fails on any `serious` or `critical` violation of
// WCAG 2.0/2.1/2.2 A and AA (tags below), and on any violation of the two best-practice heading rules in
// HEADING_RULES (M12 ruling R2: one h1 per screen, no skipped levels), whose axe impact is only `moderate`. The full
// axe result is attached to every test, passing or not.
//
// Each scan first proves it is looking at the screen it names: the URL, the screen's own h1, and one element
// that only exists once the screen has loaded its data. A redirect or a loading shell would otherwise pass.
//
// Budget (CI about 15 minutes, this spec under 2): one session per language, reused across the screens in
// order (describe.serial), not a signup per screen. Per language: the public screens (the signup form among
// them), then through the API a company (its founder is MANAGEMENT, unverified, so the trial banner shows), a
// project, a stores manager and one catalog item, so the lists are not empty; then the browser signs in as the
// founder. Movement entry is scanned as the stores manager (MANAGEMENT does not enter movements).
//
// What axe cannot judge: text on the brand gradient (sidebar, drawer, landing hero, auth panel) comes back as
// `incomplete` (bgGradient), not as a pass or a violation. gradientContrast() below closes that gap: it measures
// every visible text on a gradient against EACH colour stop (the worst one decides), through any translucent
// tints between (an active nav item's bg-black/20), and fails below 4.5:1 (3:1 for large text). Every axe
// `incomplete` must be that bgGradient case, so a new kind of unjudged content fails too. The pairs and their
// ratios are recorded in docs/raseed-checklists/02-accessibility.md.
//
// A rule may be disabled only for one screen, by id, with the reason here and an entry in checklist 02.
// No global disables. There are none at present.

const API = 'http://localhost:3000';
const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'correct horse battery';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
/** Best-practice rules (no WCAG tag) run on top of TAGS, and blocking at any impact. */
const HEADING_RULES = ['heading-order', 'page-has-heading-one'];

const COPY = {
  en: { auth: enAuth, billing: enBilling, catalog: enCatalog, common: enCommon, landing: enLanding, movements: enMovements, platform: enPlatform, reports: enReports, settings: enSettings },
  ar: { auth: arAuth, billing: arBilling, catalog: arCatalog, common: arCommon, landing: arLanding, movements: arMovements, platform: arPlatform, reports: arReports, settings: arSettings },
} as const;

interface GradientFailure { text: string; ratio: number; required: number; fg: string; tints: string[]; gradient: string }

/**
 * Text on a CSS gradient, which axe returns as `incomplete`: for every visible text node under an element whose
 * background is a gradient, the contrast of its computed colour against each gradient stop, with the translucent
 * backgrounds of the elements between composited on top. Text on an opaque background inside the gradient (a
 * white button) is axe's to judge and is skipped. Returns how many texts it measured and what falls short of AA.
 */
async function gradientContrast(page: Page): Promise<{ measured: number; failures: GradientFailure[] }> {
  return page.evaluate(() => {
    type Rgba = [number, number, number, number];
    const parse = (css: string): Rgba[] =>
      [...css.matchAll(/rgba?\(([^)]+)\)/g)].map((m) => {
        const [r, g, b, a] = m[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
        return [r!, g!, b!, a ?? 1];
      });
    const over = (top: Rgba, under: Rgba): Rgba => {
      const a = top[3];
      return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
    };
    const luminance = (c: Rgba) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const ratio = (x: Rgba, y: Rgba) => {
      const [hi, lo] = [luminance(x), luminance(y)].sort((m, n) => n - m) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    const visible = (el: Element) => {
      const style = getComputedStyle(el);
      return el.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const failures: GradientFailure[] = [];
    const seen = new Set<Element>();
    let skipped = 0;
    const containers = Array.from(document.querySelectorAll('*')).filter(
      (el) => getComputedStyle(el).backgroundImage.includes('gradient') && visible(el),
    );
    for (const container of containers) {
      const stops = parse(getComputedStyle(container).backgroundImage);
      if (stops.length === 0) continue;
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!el || seen.has(el) || !node.textContent?.trim() || !visible(el)) continue;
        seen.add(el);
        // The backgrounds between the text and the gradient, innermost first.
        const tints: Rgba[] = [];
        let opaque = false;
        for (let at: Element | null = el; at && at !== container; at = at.parentElement) {
          const bg = parse(getComputedStyle(at).backgroundColor)[0];
          if (!bg || bg[3] === 0) continue;
          if (bg[3] >= 1) opaque = true;
          tints.push(bg);
        }
        if (opaque) {
          skipped += 1;
          continue;
        }
        const style = getComputedStyle(el);
        const fg = parse(style.color)[0]!;
        const size = parseFloat(style.fontSize);
        const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
        const required = large ? 3 : 4.5;
        const worst = Math.min(
          ...stops.map((stop) => {
            const bg = tints.reduceRight<Rgba>((under, tint) => over(tint, under), stop);
            return ratio(over(fg, bg), bg);
          }),
        );
        if (worst < required) {
          failures.push({
            text: node.textContent.trim().slice(0, 40),
            ratio: Math.round(worst * 100) / 100,
            required,
            fg: style.color,
            tints: tints.map((t) => `rgba(${t.join(', ')})`),
            gradient: getComputedStyle(container).backgroundImage,
          });
        }
      }
    }
    return { measured: seen.size - skipped, failures };
  });
}

/**
 * Runs axe, attaches the result, and fails on serious or critical violations, gradient text short of AA, or an unexpected
 * `incomplete`. `gradient: false` only for a screen without the brand gradient (the platform console).
 */
async function axe(page: Page, screen: string, { gradient = true }: { gradient?: boolean } = {}): Promise<void> {
  // options() before withTags(): options() replaces the whole option object, withTags() adds runOnly to it.
  const results = await new AxeBuilder({ page })
    .options({ rules: Object.fromEntries(HEADING_RULES.map((id) => [id, { enabled: true }])) })
    .withTags(TAGS)
    .analyze();
  await test.info().attach(`axe-${screen}.json`, { body: JSON.stringify(results, null, 2), contentType: 'application/json' });
  // The heading rules must really have run (a silently dropped rule would pass every screen).
  const ran = new Set([...results.passes, ...results.violations, ...results.incomplete, ...results.inapplicable].map((r) => r.id));
  expect(HEADING_RULES.filter((id) => !ran.has(id)), `${screen}: heading rules that did not run`).toEqual([]);
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical' || HEADING_RULES.includes(v.id))
    .map((v) => ({ id: v.id, impact: v.impact, help: v.help, targets: v.nodes.map((n) => n.target.join(' ')) }));
  expect(blocking, `${screen}: serious or critical axe violations`).toEqual([]);
  const unjudged = results.incomplete.flatMap((rule) =>
    rule.nodes
      .filter((n) => !(rule.id === 'color-contrast' && [...n.any, ...n.all, ...n.none].some((c) => (c.data as { messageKey?: string } | null)?.messageKey === 'bgGradient')))
      .map((n) => ({ id: rule.id, target: n.target.join(' ') })),
  );
  expect(unjudged, `${screen}: axe could not judge these (only text on the brand gradient is expected here)`).toEqual([]);
  const onGradient = await gradientContrast(page);
  expect(onGradient.failures, `${screen}: text on a gradient below WCAG AA`).toEqual([]);
  // A screen that shows the brand gradient (sidebar, drawer, landing hero, auth panel) must have had text measured
  // on it: a layout change that hid it from the check would otherwise pass in silence.
  if (gradient) expect(onGradient.measured, `${screen}: no text found on the brand gradient`).toBeGreaterThan(0);
}

/**
 * Proves the screen is the one named and loaded (URL, h1, a data-bearing element), runs axe on it, attaches the
 * full result, and fails as axe() does.
 */
async function scan(
  page: Page,
  screen: string,
  at: { url: RegExp; h1: string; loaded: Locator; gradient?: boolean },
): Promise<void> {
  await expect(page).toHaveURL(at.url);
  await expect(page.getByRole('heading', { level: 1, name: at.h1, exact: true })).toBeVisible();
  await expect(at.loaded.first()).toBeVisible();
  await axe(page, screen, { gradient: at.gradient ?? true });
}

async function json<T>(response: Awaited<ReturnType<APIRequestContext['post']>>, status: number): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return (await response.json()) as T;
}

interface Credentials { email: string; password: string }

/**
 * The founder's company, a project, a stores manager (temporary password already changed, M8) and one catalog
 * item, through the API. Done before the browser signs in: a login elsewhere ends the browser's session (one
 * device per user), so the API may not act as a user the browser is signed in as.
 */
async function seed(founderEmail: string, stamp: string, locale: 'en' | 'ar'): Promise<{ manager: Credentials; itemCode: string }> {
  const api = await request.newContext({ baseURL: API });
  try {
    const bearer = async (who: Credentials, device: string) => {
      const body = await json<{ accessToken: string }>(
        await api.post('/auth/login', { data: { identifier: who.email, password: who.password, deviceId: device } }),
        200,
      );
      return { authorization: `Bearer ${body.accessToken}` };
    };
    await json(
      await api.post('/auth/signup', {
        data: { companyName: `A11y Contractors ${stamp}`, name: 'A11y Founder', email: founderEmail, password: PASSWORD, locale },
      }),
      201,
    );
    const founderLogin = () => bearer({ email: founderEmail, password: PASSWORD }, `e2e-a11y-${stamp}`);
    let founder = await founderLogin();
    const project = await json<{ id: string }>(await api.post('/projects', { headers: founder, data: { name: `A11y site ${stamp}` } }), 201);
    // The first project becomes the founder's home project, so the old token's claim is stale (as m2-flow).
    founder = await founderLogin();
    const email = `e2e-${stamp}-a11y-stores@example.com`;
    const created = await json<{ temporaryPassword: string }>(
      await api.post('/users', {
        headers: founder,
        // Their own locale, which the app applies at login.
        data: { name: 'A11y Stores', email, role: 'STORES_MANAGER', homeProjectId: project.id, locale },
      }),
      201,
    );
    const manager = { email, password: await settleTemporaryPassword(api, email, created.temporaryPassword, `e2e-a11y-settle-${stamp}`) };

    // Catalog writes are the stores manager's alone (section 4).
    const stores = await bearer(manager, `e2e-a11y-seed-${stamp}`);
    const category = await json<{ id: string }>(
      await api.post('/catalog/categories', { headers: stores, data: { nameEn: 'Cement', nameAr: 'أسمنت' } }),
      201,
    );
    const itemCode = `A11Y-${stamp.replace(/\D/g, '').slice(-6)}`;
    await json(
      await api.post('/catalog/items', {
        headers: stores,
        data: { code: itemCode, nameEn: 'Cement 50kg', nameAr: 'أسمنت 50 كجم', categoryId: category.id, unit: 'bag' },
      }),
      201,
    );
    return { manager, itemCode };
  } finally {
    await api.dispose();
  }
}

for (const lang of ['en', 'ar'] as const) {
  const { auth, billing, catalog, common, landing, movements, platform, reports, settings } = COPY[lang];

  test.describe.serial(`accessibility (axe) in ${lang}`, () => {
    let context: BrowserContext;
    let page: Page;
    const stamp = `${Date.now()}-${lang}`;
    const founderEmail = `e2e-${stamp}-a11y@example.com`;
    let seeded: { manager: Credentials; itemCode: string };

    test.beforeAll(async ({ browser }) => {
      context = await browser.newContext({
        baseURL: ORIGIN,
        storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: 'raseed.locale', value: lang }] }] },
      });
      page = await context.newPage();
    });

    async function signIn(on: Page, who: Credentials): Promise<void> {
      await on.goto('/login');
      await on.getByLabel(auth.login.identifier, { exact: true }).fill(who.email);
      await on.getByLabel(auth.login.password, { exact: true }).fill(who.password);
      await on.getByRole('button', { name: auth.login.submit }).click();
      await expect(on.getByRole('heading', { name: common.dashboard.title })).toBeVisible();
    }

    test.afterAll(async () => {
      await context.close();
    });

    test('landing', async () => {
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      await expect(page.locator('h1')).toHaveCount(1);
      // The h1 is the hero line; the plans come from GET /public/plans.
      await scan(page, `landing-${lang}`, {
        url: /\/$/,
        h1: landing.hero.title,
        loaded: page.locator('#pricing').getByText(/\$\d+|\d+ دولارًا/),
      });
    });

    test('login', async () => {
      await page.goto('/login');
      await scan(page, `login-${lang}`, {
        url: /\/login$/,
        h1: auth.login.title,
        loaded: page.getByLabel(auth.login.identifier, { exact: true }),
      });
    });

    test('verify-email (no token)', async () => {
      await page.goto('/verify-email');
      await scan(page, `verify-email-${lang}`, {
        url: /\/verify-email$/,
        h1: auth.verifyEmail.title,
        loaded: page.getByText(auth.verifyEmail.linkInvalid),
      });
    });

    test('platform console sign-in', async () => {
      await page.goto('/platform/login');
      await scan(page, `platform-login-${lang}`, {
        url: /\/platform\/login$/,
        h1: platform.login.title,
        loaded: page.getByLabel(platform.login.email, { exact: true }),
        // The platform console is plain white, with no brand gradient.
        gradient: false,
      });
    });

    test('signup', async () => {
      await page.goto('/signup');
      await scan(page, `signup-${lang}`, {
        url: /\/signup$/,
        h1: auth.signup.title,
        loaded: page.getByLabel(auth.signup.companyName, { exact: true }),
      });
    });

    test('dashboard with the unverified-trial banner', async () => {
      // The signup form was scanned above; the founder's company is made through the API so the screens below
      // have a project, a second user and an item. A fresh signup with an email is unverified: the banner shows.
      seeded = await seed(founderEmail, stamp, lang);
      await signIn(page, { email: founderEmail, password: PASSWORD });
      const banner = page.getByTestId('verification-banner');
      await expect(banner).toHaveAttribute('data-variant', 'available');
      await scan(page, `dashboard-${lang}`, {
        url: /\/$/,
        h1: common.dashboard.title,
        loaded: banner.getByRole('button', { name: auth.verifyBanner.resend }),
      });
      // The mobile drawer carries the same gradient and nav as the sidebar; at a phone width it is the nav.
      const desktop = page.viewportSize()!;
      await page.setViewportSize({ width: 375, height: 740 });
      await page.getByRole('button', { name: common.nav.open }).click();
      const drawer = page.getByRole('dialog');
      await expect(drawer).toBeVisible();
      // Let any opening transition finish (finite animations only), so axe sees the drawer at rest.
      await drawer.evaluate(async (el) => {
        const running = el.ownerDocument
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
        await Promise.all(running.map((a) => a.finished.catch(() => undefined)));
      });
      await axe(page, `dashboard-drawer-${lang}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.setViewportSize(desktop);
    });

    test('items list', async () => {
      await page.getByRole('link', { name: common.nav.items }).first().click();
      await scan(page, `items-${lang}`, {
        url: /\/items$/,
        h1: catalog.title,
        loaded: page.getByText(seeded.itemCode),
      });
    });

    test('reports', async () => {
      await page.goto('/reports');
      await scan(page, `reports-${lang}`, {
        url: /\/reports$/,
        h1: reports.title,
        loaded: page.getByLabel(reports.picker, { exact: true }),
      });
    });

    test('users', async () => {
      await page.goto('/settings/users');
      await scan(page, `users-${lang}`, {
        url: /\/settings\/users$/,
        h1: settings.users.title,
        loaded: page.getByText('A11y Stores'),
      });
    });

    test('billing', async () => {
      await page.goto('/settings/billing');
      await scan(page, `billing-${lang}`, {
        url: /\/settings\/billing$/,
        h1: billing.page.title,
        loaded: page.getByRole('heading', { name: billing.summary.title }),
      });
    });

    test('movement entry', async () => {
      const logout = page.getByRole('button', { name: common.nav.logout });
      await logout.click();
      // Wait for the sign-out to finish: /login opened before it does redirects a live session to the app.
      await expect(logout).toHaveCount(0);
      await signIn(page, seeded.manager);
      await page.goto('/movements/new');
      await scan(page, `movement-entry-${lang}`, {
        url: /\/movements\/new$/,
        h1: movements.entry.title,
        loaded: page.getByRole('radiogroup', { name: movements.entry.type, exact: true }),
      });
      // The hover state too (M12): the primary button's hover colour must keep its white text at AA. Under reduced
      // motion the global guard (index.css) drops the colour transition, so axe sees the final hover colour and
      // never a midpoint of the fade.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const primary = page.getByRole('button', { name: movements.entry.submit, exact: true });
      const background = () => primary.evaluate((el) => getComputedStyle(el).backgroundColor);
      const resting = await background();
      await primary.hover();
      // The scan below is only worth something if the hover colour is really on screen.
      await expect.poll(background, { message: 'the primary button shows its hover colour' }).not.toBe(resting);
      await axe(page, `movement-entry-hover-${lang}`);
      await page.emulateMedia({ reducedMotion: null });
    });
  });
}
