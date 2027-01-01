import AxeBuilder from '@axe-core/playwright';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { PLATFORM_ADMIN_PASSWORD } from './global-setup.ts';
import { helpArticleTitle } from './helpers/help-articles.ts';
import { enrolThroughUi, platformPasswordStep } from './helpers/platform-mfa.ts';
import { seedScreens, type Credentials, type SeededScreens } from './helpers/seed-screens.ts';
import enAssets from '../apps/web/src/locales/en/assets.json' with { type: 'json' };
import arAssets from '../apps/web/src/locales/ar/assets.json' with { type: 'json' };
import enAlerts from '../apps/web/src/locales/en/alerts.json' with { type: 'json' };
import arAlerts from '../apps/web/src/locales/ar/alerts.json' with { type: 'json' };
import enAuth from '../apps/web/src/locales/en/auth.json' with { type: 'json' };
import arAuth from '../apps/web/src/locales/ar/auth.json' with { type: 'json' };
import enBilling from '../apps/web/src/locales/en/billing.json' with { type: 'json' };
import arBilling from '../apps/web/src/locales/ar/billing.json' with { type: 'json' };
import enCatalog from '../apps/web/src/locales/en/catalog.json' with { type: 'json' };
import arCatalog from '../apps/web/src/locales/ar/catalog.json' with { type: 'json' };
import enCommon from '../apps/web/src/locales/en/common.json' with { type: 'json' };
import arCommon from '../apps/web/src/locales/ar/common.json' with { type: 'json' };
import enGuide from '../apps/web/src/locales/en/guide.json' with { type: 'json' };
import arGuide from '../apps/web/src/locales/ar/guide.json' with { type: 'json' };
import enImports from '../apps/web/src/locales/en/imports.json' with { type: 'json' };
import arImports from '../apps/web/src/locales/ar/imports.json' with { type: 'json' };
import enLanding from '../apps/web/src/locales/en/landing.json' with { type: 'json' };
import arLanding from '../apps/web/src/locales/ar/landing.json' with { type: 'json' };
import enMovements from '../apps/web/src/locales/en/movements.json' with { type: 'json' };
import arMovements from '../apps/web/src/locales/ar/movements.json' with { type: 'json' };
import enOffline from '../apps/web/src/locales/en/offline.json' with { type: 'json' };
import arOffline from '../apps/web/src/locales/ar/offline.json' with { type: 'json' };
import enPlan from '../apps/web/src/locales/en/plan.json' with { type: 'json' };
import arPlan from '../apps/web/src/locales/ar/plan.json' with { type: 'json' };
import enPlatform from '../apps/web/src/locales/en/platform.json' with { type: 'json' };
import arPlatform from '../apps/web/src/locales/ar/platform.json' with { type: 'json' };
import enReports from '../apps/web/src/locales/en/reports.json' with { type: 'json' };
import arReports from '../apps/web/src/locales/ar/reports.json' with { type: 'json' };
import enSettings from '../apps/web/src/locales/en/settings.json' with { type: 'json' };
import arSettings from '../apps/web/src/locales/ar/settings.json' with { type: 'json' };
import enCounts from '../apps/web/src/locales/en/counts.json' with { type: 'json' };
import arCounts from '../apps/web/src/locales/ar/counts.json' with { type: 'json' };
import enTransfers from '../apps/web/src/locales/en/transfers.json' with { type: 'json' };
import arTransfers from '../apps/web/src/locales/ar/transfers.json' with { type: 'json' };

// M11 Task 6 (gap 14, checklist 02 "axe on every route, both languages") and M12 Task 12: axe-core over every route
// in App.tsx `appRoutes`, the platform console's screens, and the states that only show after an action (each
// dialog open, the item picker with results, a report with its table, the dashboard with its chart, the item card
// with a voided row, "needs a connection" offline), in English and Arabic, against the built bundle. A screen fails
// on any `serious` or `critical` violation of WCAG 2.0/2.1/2.2 A and AA (tags below), and on any violation of the
// best-practice rules in BEST_PRACTICE_RULES, whose axe impact is only `moderate`: the two heading rules (M12 ruling
// R2: one h1 per screen, no skipped levels) and `skip-link` (the shell's skip link must name an element by its href). The full axe result is attached to every scan, passing or not.
//
// Every screen is visited three ways (visit() below):
//  - at the desktop size, after proving it is the screen it names (the URL, its own h1, and one element that only
//    exists once it has loaded its data: a redirect or a loading shell would otherwise pass);
//  - at 320x640 (WCAG 1.4.10 reflow): axe again, and the page must not scroll sideways;
//  - with the WCAG 1.4.12 text-spacing stylesheet applied (TEXT_SPACING), through CSSOM because the CSP refuses
//    inline styles: axe again, and no heading or button may clip its text (scrollWidth <= clientWidth).
// Movement entry is visited once per movement type, at both sizes, for the stores manager and the storekeeper, and
// its sticky submit bar must lie inside the 320 px viewport (its -mx-4 assumes the Card's px-4).
//
// Budget: one session per role and language, reused across the screens in order (describe.serial), not a signup per
// screen. The data every screen needs is seeded through the API first (helpers/seed-screens.ts).
//
// What axe cannot judge: text on the brand gradient (sidebar, drawer, landing hero, auth panel) comes back as
// `incomplete` (bgGradient), not as a pass or a violation. gradientContrast() below closes that gap: it measures
// every visible text on a gradient against EACH colour stop (the worst one decides), through any translucent
// tints between (an active nav item's bg-black/20), and fails below 4.5:1 (3:1 for large text). Every axe
// `incomplete` must be that bgGradient case, so a new kind of unjudged content fails too, with one exception at 320 px
// only (outOfView() below): text axe cannot see because it is scrolled out of a table's scroll box or sits under the
// sticky entry bar or the fixed bottom bar (M23), each confirmed from the page's geometry. The desktop scan judges the
// text both layouts share; markup shown only below sm (the M23 card labels, ruling 7) has no desktop twin, which is why
// the excuse is held to geometry it can prove. The pairs and their ratios are recorded in docs/raseed-checklists/02-accessibility.md.
//
// Ruling R10 (M12 Task 4): axe's color-contrast rule skips most Arabic text, so the ar scans judge far fewer nodes
// than the en ones and cannot catch an ar-only contrast bug. Each scan records how many nodes color-contrast judged
// (an annotation on the test); the token-level contrast test does not depend on axe.
//
// A rule may be disabled only for one screen, by id, with the reason here and an entry in checklist 02.
// No global disables. There are none at present.

const ORIGIN = 'http://localhost:5173';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
/** Best-practice rules (no WCAG tag) run on top of TAGS, and blocking at any impact. */
const BEST_PRACTICE_RULES = ['heading-order', 'page-has-heading-one', 'skip-link'];
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 320, height: 640 };
/** The WCAG 1.4.12 text-spacing values (Understanding SC 1.4.12), applied over everything. */
const TEXT_SPACING = [
  '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }',
  'p { margin-bottom: 2em !important; }',
].join('\n');

const COPY = {
  en: { alerts: enAlerts, assets: enAssets, auth: enAuth, billing: enBilling, catalog: enCatalog, common: enCommon, counts: enCounts, guide: enGuide, imports: enImports, landing: enLanding, movements: enMovements, offline: enOffline, plan: enPlan, platform: enPlatform, reports: enReports, settings: enSettings, transfers: enTransfers },
  ar: { alerts: arAlerts, assets: arAssets, auth: arAuth, billing: arBilling, catalog: arCatalog, common: arCommon, counts: arCounts, guide: arGuide, imports: arImports, landing: arLanding, movements: arMovements, offline: arOffline, plan: arPlan, platform: arPlatform, reports: arReports, settings: arSettings, transfers: arTransfers },
} as const;

/** Fails with `label` when `found` is not empty. */
function verdict(label: string, found: unknown[]): void {
  expect(found, label).toEqual([]);
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{{${key}}}`, value), template);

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
 * Lets every finite animation finish (a dialog's or drawer's opening transition), so axe sees the screen at rest. Two
 * frames come first, each round: the chosen movement type's thumb starts to slide only once a ResizeObserver has seen the
 * new size, and axe once judged the words while it was still passing under them.
 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const twoFrames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const running = () => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity);
    await twoFrames();
    for (let round = 0; round < 5 && running().length > 0; round += 1) {
      await Promise.all(running().map((a) => a.finished.catch(() => undefined)));
      await twoFrames();
    }
  });
}

/**
 * At 320 px only: the text axe cannot judge because it is out of view, not because of its colours. Three cases, each
 * checked on the page rather than trusted from axe's reason:
 *  - a cell scrolled out of a table's horizontal scroll box (TableWrap, a focusable region that scrolls sideways):
 *    axe reports it partially obscured, or too short to sample once clipped (elmPartiallyObscured, shortTextContent);
 *  - a movement-entry field the sticky submit bar covers as the form scrolls under it (bgOverlap, or emptyValue
 *    while the field is empty);
 *  - text the bottom bar covers (M23: fixed at the foot of every screen below lg, so whatever reaches the foot of the
 *    viewport lies under it), for any of the reasons above, unless the text is the bar's own or the submit
 *    bar's (Submit sliding behind the bottom bar must still fail).
 * The desktop scan judges the text both layouts share; markup shown only below sm (the M23 card labels) has no desktop
 * twin, so these stay narrow and geometric. Anything else axe could not judge still fails.
 */
async function outOfView(page: Page, nodes: { id: string; target: string; why: string }[]): Promise<Set<string>> {
  const asked = nodes.filter((n) => n.id === 'color-contrast' && /^(elmPartiallyObscured|shortTextContent|bgOverlap|emptyValue)$/.test(n.why));
  const excused = await page.evaluate(
    (list) =>
      list
        .filter(({ target, why }) => {
          const el = document.querySelector(target);
          if (!el) return false;
          const nav = document.querySelector('.bottom-nav')?.getBoundingClientRect();
          const under = el.getBoundingClientRect();
          const overlapsNav = !!nav && nav.height > 0 && under.bottom > nav.top && under.top < nav.bottom;
          if (overlapsNav && !el.closest('.bottom-nav, .entry-submit-bar')) return true;
          if (why === 'bgOverlap' || why === 'emptyValue') {
            const bar = document.querySelector('.entry-submit-bar')?.getBoundingClientRect();
            const box = el.getBoundingClientRect();
            return !!bar && box.bottom > bar.top && box.top < bar.bottom;
          }
          const region = el.closest<HTMLElement>('[role="region"][tabindex="0"]');
          if (!region || region.scrollWidth <= region.clientWidth) return false;
          const view = region.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          return box.left < view.left - 0.5 || box.right > view.right + 0.5;
        })
        .map(({ target }) => target),
    asked,
  );
  return new Set(excused);
}

/**
 * Runs axe, attaches the result, and fails on serious or critical violations, gradient text short of AA, or an unexpected
 * `incomplete`. Since M32 no screen has a gradient (the frame is one colour, which axe judges itself); text on any that
 * comes back is still measured.
 */
async function axe(page: Page, screen: string, { phone = false, within }: { phone?: boolean; /** Only this part: what lies under an open menu cannot be judged. */ within?: string } = {}): Promise<void> {
  // From the top: the top bar stays in view (M34), and a label half under it cannot be judged.
  await page.evaluate(() => { window.scrollTo(0, 0); });
  // options() before withTags(): options() replaces the whole option object, withTags() adds runOnly to it.
  const builder = new AxeBuilder({ page });
  const results = await (within ? builder.include(within) : builder)
    .options({ rules: Object.fromEntries(BEST_PRACTICE_RULES.map((id) => [id, { enabled: true }])) })
    .withTags(TAGS)
    .analyze();
  await test.info().attach(`axe-${screen}.json`, { body: JSON.stringify(results, null, 2), contentType: 'application/json' });
  // R10: how many nodes the contrast rule judged on this screen (a pass or a violation, not skipped or unjudged).
  const judged = [...results.passes, ...results.violations]
    .filter((r) => r.id === 'color-contrast')
    .reduce((sum, r) => sum + r.nodes.length, 0);
  test.info().annotations.push({ type: 'color-contrast judged', description: `${screen}: ${judged}` });
  // The best-practice rules must really have run (a silently dropped rule would pass every screen); `skip-link` is
  // inapplicable, which counts as run, on a screen with no skip link (outside the shell).
  const ran = new Set([...results.passes, ...results.violations, ...results.incomplete, ...results.inapplicable].map((r) => r.id));
  expect(BEST_PRACTICE_RULES.filter((id) => !ran.has(id)), `${screen}: best-practice rules that did not run`).toEqual([]);
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical' || BEST_PRACTICE_RULES.includes(v.id))
    .map((v) => ({ id: v.id, impact: v.impact, help: v.help, targets: v.nodes.map((n) => n.target.join(' ')) }));
  verdict(`${screen}: serious or critical axe violations`, blocking);
  const why = (n: { any: { data: unknown; id: string }[]; all: { data: unknown; id: string }[]; none: { data: unknown; id: string }[] }) =>
    [...n.any, ...n.all, ...n.none].map((c) => (c.data as { messageKey?: string } | null)?.messageKey ?? c.id);
  const candidates = results.incomplete.flatMap((rule) =>
    rule.nodes
      .filter((n) => !(rule.id === 'color-contrast' && why(n).includes('bgGradient')))
      .map((n) => ({ id: rule.id, target: n.target.join(' '), why: why(n).join(',') })),
  );
  const offView = phone ? await outOfView(page, candidates) : new Set<string>();
  const unjudged = candidates.filter((c) => !offView.has(c.target));
  verdict(`${screen}: axe could not judge these (only text on the brand gradient is expected here)`, unjudged);
  const onGradient = await gradientContrast(page);
  verdict(`${screen}: text on a gradient below WCAG AA`, onGradient.failures);
}

interface At { url: RegExp; h1: string | RegExp; loaded: Locator }

/**
 * Proves the screen is the one named and loaded (URL, h1, a data-bearing element), runs axe on it, attaches the
 * full result, and fails as axe() does.
 */
async function scan(page: Page, screen: string, at: At): Promise<void> {
  await expect(page).toHaveURL(at.url);
  const name = typeof at.h1 === 'string' ? new RegExp(`^${escape(at.h1)}$`) : at.h1;
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(at.loaded.first()).toBeVisible();
  await axe(page, screen);
}

/** What sticks out sideways at the current width: the page's own overflow, and the elements past either edge. */
async function sidewaysOverflow(page: Page): Promise<unknown[]> {
  return page.evaluate(() => {
    const root = document.documentElement;
    if (root.scrollWidth <= root.clientWidth) return [];
    const past = Array.from(document.body.querySelectorAll('*'))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.right > root.clientWidth + 0.5 || r.left < -0.5);
      })
      .slice(0, 8)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 80)} [${Math.round(el.getBoundingClientRect().left)}, ${Math.round(el.getBoundingClientRect().right)}]`);
    return [{ scrollWidth: root.scrollWidth, clientWidth: root.clientWidth, past }];
  });
}

/** WCAG 1.4.10 at 320x640: axe, then no sideways scroll. `extra` runs at that width (movement entry's bar). */
async function phone(page: Page, screen: string, extra?: () => Promise<void>): Promise<void> {
  const before = page.viewportSize() ?? DESKTOP;
  await page.setViewportSize(PHONE);
  await settle(page);
  await axe(page, `${screen}-320`, { phone: true });
  await extra?.();
  verdict(`${screen} at 320 px: the page scrolls sideways`, await sidewaysOverflow(page));
  await page.setViewportSize(before);
  await settle(page);
}

/**
 * The headings and buttons whose text does not fit their box (scrollWidth > clientWidth). Hidden and visually hidden
 * (sr-only) elements are skipped: their 1 px box always overflows.
 */
async function clippedText(page: Page): Promise<{ text: string; tag: string; scrollWidth: number; clientWidth: number }[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, button, [role="button"]'))
      .filter((el) => {
        const style = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        if (el.getClientRects().length === 0 || style.visibility === 'hidden' || box.width <= 1 || box.height <= 1) return false;
        if (style.clip !== 'auto' && style.clip !== '') return false;
        return el.clientWidth > 0 && el.scrollWidth > el.clientWidth;
      })
      .map((el) => ({
        text: (el.textContent ?? '').trim().slice(0, 50),
        tag: el.tagName.toLowerCase(),
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      })),
  );
}

/**
 * WCAG 1.4.12: with TEXT_SPACING applied (a constructed stylesheet: the CSP refuses an inline <style>), no heading or
 * button may clip its text, and axe runs on the spaced screen. The sheet is proved to apply (the h1's letter spacing)
 * and removed afterwards.
 */
async function spaced(page: Page, screen: string): Promise<void> {
  const spacing = await page.evaluate((css) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    (window as unknown as { __textSpacing?: CSSStyleSheet }).__textSpacing = sheet;
    const h1 = getComputedStyle(document.querySelector('h1')!);
    return parseFloat(h1.letterSpacing) / parseFloat(h1.fontSize);
  }, TEXT_SPACING);
  expect(spacing, `${screen}: the text-spacing sheet applies`).toBeCloseTo(0.12, 2);
  await settle(page);
  verdict(`${screen} with WCAG 1.4.12 text spacing: headings or buttons clip their text`, await clippedText(page));
  await axe(page, `${screen}-spaced`);
  await page.evaluate(() => {
    const w = window as unknown as { __textSpacing?: CSSStyleSheet };
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== w.__textSpacing);
  });
  await settle(page);
}

/** A screen the three ways: desktop scan, 320 px, text spacing. */
async function visit(page: Page, screen: string, at: At, extra?: () => Promise<void>): Promise<void> {
  await scan(page, screen, at);
  await phone(page, screen, extra);
  await spaced(page, screen);
}

/** Opens a dialog, lets it settle, scans it, and closes it with `close` (Escape by default). */
async function dialog(page: Page, screen: string, open: () => Promise<void>, close?: () => Promise<void>): Promise<void> {
  await open();
  const modal = page.getByRole('dialog');
  await expect(modal).toBeVisible();
  await settle(page);
  await axe(page, screen);
  if (close) await close();
  else await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

type Copy = (typeof COPY)['en'];

/**
 * M23-b: the global search dialog, opened from the top bar and scanned, empty (`term` omitted) or with the results for
 * `term` showing. With results the dialog closes in two steps (Escape closes the list and keeps the dialog, the second
 * closes the dialog), so `dialog()`'s default one-Escape close would leave it open. `phone` scans at 320 px, where the
 * brand gradient is not on show and the top bar, closed and with the dialog open, must not scroll sideways.
 */
async function searchDialog(page: Page, copy: Copy, screen: string, { term, itemCode, phone = false }: { term?: string; itemCode?: string; phone?: boolean }): Promise<void> {
  const s = copy.common.search;
  const listbox = page.getByRole('listbox', { name: s.results, exact: true });
  const open = async () => {
    await page.getByTestId('topbar-search').click();
    if (term === undefined) return;
    await page.getByRole('combobox', { name: s.label, exact: true }).fill(term);
    await expect(listbox.getByRole('option', { name: new RegExp(escape(itemCode ?? term)) }).first()).toBeVisible();
  };
  const close = async () => {
    if (term !== undefined) {
      await page.keyboard.press('Escape');
      await expect(listbox).toHaveCount(0); // a closed list is `hidden`: out of the role tree
      await expect(page.getByRole('dialog')).toBeVisible();
    }
    await page.keyboard.press('Escape');
  };
  if (!phone) {
    await dialog(page, screen, open, close);
    return;
  }
  await open();
  await expect(page.getByRole('dialog')).toBeVisible();
  await settle(page);
  verdict(`${screen} at 320 px: the page scrolls sideways with the search open`, await sidewaysOverflow(page));
  await axe(page, screen, { phone: true });
  await close();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/**
 * M18 Task 10 (D-167): Help & support in each of its modes (the channels, Report a problem, Suggest an improvement),
 * each scanned. A mode switch unmounts the button that had focus, so focus must land on the new mode's title (review
 * I1, WCAG 2.4.3). Escape closes it.
 */
async function supportModes(page: Page, copy: Copy, screen: string, open: () => Promise<void>): Promise<void> {
  const s = copy.common.support;
  const title = page.getByTestId('support-dialog-title');
  await open();
  const channels = page.getByRole('dialog', { name: s.title });
  await expect(channels).toBeVisible();
  await settle(page);
  await axe(page, `${screen}-support`);

  await channels.getByRole('button', { name: s.report, exact: true }).click();
  const report = page.getByRole('dialog', { name: s.reportTitle });
  await expect(report.getByTestId('support-diagnostic')).toContainText('Raseed Stock problem report');
  await expect(title).toBeFocused();
  await settle(page);
  await axe(page, `${screen}-support-report`);

  await report.getByRole('button', { name: s.back, exact: true }).click();
  await expect(title).toBeFocused();
  await page.getByRole('dialog', { name: s.title }).getByRole('button', { name: s.suggest, exact: true }).click();
  await expect(page.getByRole('dialog', { name: s.suggestTitle })).toBeVisible();
  await expect(title).toBeFocused();
  await settle(page);
  await axe(page, `${screen}-support-suggest`);

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function signIn(page: Page, copy: Copy, who: Credentials, home: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(copy.auth.login.identifier, { exact: true }).fill(who.email);
  await page.getByLabel(copy.auth.login.password, { exact: true }).fill(who.password);
  await page.getByRole('button', { name: copy.auth.login.submit }).click();
  await expect(page.getByRole('heading', { level: 1, name: home })).toBeVisible();
}

/**
 * A fresh context installs the service worker on its first document. Call this before the first scan of its first
 * signed-in page, so that no scan runs while it is still precaching.
 */
async function workerReady(page: Page): Promise<void> {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
}

/** "Table: <name>" regions (TableWrap), by the start of their name. */
const tableRegion = (page: Page, copy: Copy, name = '') =>
  page.getByRole('region', { name: new RegExp(`^${escape(fill(copy.common.tableRegion, { name }))}`) });

/**
 * Each movement type in turn, as the radiogroup offers them to this role: axe at the desktop size, then at 320 px axe,
 * no sideways scroll, and the sticky submit bar inside the viewport (Task 8: its -mx-4 assumes the Card's px-4).
 * Returns the types' names.
 */
async function eachMovementType(page: Page, copy: Copy, screen: string): Promise<string[]> {
  // Two groups for a stores manager (the types, then Corrections); `or` keeps the page's own order.
  const radios = page.getByRole('radiogroup', { name: copy.movements.entry.type, exact: true })
    .or(page.getByRole('radiogroup', { name: copy.movements.entry.corrections, exact: true }))
    .getByRole('radio');
  const names: string[] = [];
  for (let i = 0; i < (await radios.count()); i += 1) {
    const radio = radios.nth(i);
    await radio.click();
    await expect(radio).toHaveAttribute('aria-checked', 'true');
    await settle(page);
    const type = `${screen}-type${i + 1}`;
    names.push((await radio.textContent())?.trim() ?? '');
    await axe(page, type);
    await phone(page, type, async () => {
      const bar = await page.locator('.entry-submit-bar').boundingBox();
      expect(bar, `${type}: the submit bar is on screen`).not.toBeNull();
      verdict(`${type} at 320 px: the sticky submit bar sticks out of the viewport`, bar!.x < -0.5 || bar!.x + bar!.width > PHONE.width + 0.5 ? [bar] : []);
    });
  }
  return names;
}

/** Opens pages in this language, each in a context of its own; the group that calls it closes them all at its end. */
function pagesIn(lang: 'en' | 'ar') {
  let contexts: BrowserContext[] = [];
  test.afterAll(async () => {
    await Promise.all(contexts.map((c) => c.close()));
    contexts = [];
  });
  return async (browser: Browser): Promise<Page> => {
    const context = await browser.newContext({
      baseURL: ORIGIN,
      viewport: DESKTOP,
      storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: 'raseed.locale', value: lang }] }] },
    });
    contexts = [...contexts, context];
    return context.newPage();
  };
}

// Each group below is whole and in order, but CI may run the groups on different machines (D-232), so each one makes its
// own company and signs in for itself.
test.describe.configure({ mode: 'parallel' });

for (const lang of ['en', 'ar'] as const) {
  const copy = COPY[lang];
  const { alerts, assets, auth, billing, catalog, common, counts, guide, imports, landing, movements, offline, plan, reports, settings, transfers } = copy;

  test.describe.serial(`accessibility (axe) in ${lang}`, () => {
    const newPage = pagesIn(lang);
    let page: Page;
    let seeded: SeededScreens;

    test.beforeAll(async ({ browser }) => {
      page = await newPage(browser);
    });

    test('landing', async () => {
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      await expect(page.locator('h1')).toHaveCount(1);
      // The h1 is the hero line; the plans come from GET /public/plans.
      await visit(page, `landing-${lang}`, {
        url: /\/$/,
        h1: landing.hero.title,
        loaded: page.locator('#pricing').getByText(/\$\d+|\d+ دولارًا/),
      });
    });

    test('login', async () => {
      await page.goto('/login');
      await visit(page, `login-${lang}`, { url: /\/login$/, h1: auth.login.title, loaded: page.getByLabel(auth.login.identifier, { exact: true }) });
    });

    test('forgot-password', async () => {
      await page.goto('/forgot-password');
      await visit(page, `forgot-password-${lang}`, {
        url: /\/forgot-password$/,
        h1: auth.forgotPassword.title,
        loaded: page.getByLabel(auth.forgotPassword.email, { exact: true }),
      });
    });

    test('reset-password (the form, from a link)', async () => {
      // A well-formed token opens the form; it is only checked on submit. The screen then drops it from the URL.
      await page.goto(`/reset-password?token=${'a'.repeat(64)}`);
      await visit(page, `reset-password-${lang}`, {
        url: /\/reset-password$/,
        h1: auth.resetPassword.title,
        loaded: page.getByLabel(auth.resetPassword.new, { exact: true }),
      });
    });

    test('verify-email (no token)', async () => {
      await page.goto('/verify-email');
      await visit(page, `verify-email-${lang}`, { url: /\/verify-email$/, h1: auth.verifyEmail.title, loaded: page.getByText(auth.verifyEmail.linkInvalid) });
    });

    test('platform console sign-in', async () => {
      await page.goto('/platform/login');
      await visit(page, `platform-login-${lang}`, {
        url: /\/platform\/login$/,
        h1: copy.platform.login.title,
        loaded: page.getByLabel(copy.platform.login.email, { exact: true }),
      });
    });

    test('signup', async () => {
      await page.goto('/signup');
      // M26: the optional "how did you hear about us" select is on the page the three scans judge: the empty option and
      // the five sources.
      await expect(page.getByLabel(auth.signup.source, { exact: true }).locator('option')).toHaveCount(6);
      await visit(page, `signup-${lang}`, { url: /\/signup$/, h1: auth.signup.title, loaded: page.getByLabel(auth.signup.companyName, { exact: true }) });
    });

    // M26 Task 9: the help centre is public. The index, then the same page with a query that matches nothing. No brand
    // gradient on show (the page has its own plain header), so none is required.
    test('help centre index, signed out (M26)', async () => {
      await page.goto('/help');
      await visit(page, `help-index-${lang}`, { url: /\/help$/, h1: common.help.title, loaded: page.getByRole('list', { name: common.help.articles, exact: true }) });
    });

    test('help centre search with no match (M26)', async () => {
      const term = 'zzqxv';
      await page.goto('/help');
      await page.getByLabel(common.help.search, { exact: true }).fill(term);
      await visit(page, `help-search-empty-${lang}`, {
        url: /\/help$/,
        h1: common.help.title,
        loaded: page.getByText(fill(common.help.none, { term })),
      });
    });

    test('Help & support, signed out (M18 Task 10)', async () => {
      await page.goto('/login');
      await expect(page.getByRole('heading', { level: 1, name: auth.login.title })).toBeVisible();
      await supportModes(page, copy, `login-${lang}`, () => page.getByRole('button', { name: common.support.open, exact: true }).click());
    });

    // ---- MANAGEMENT -------------------------------------------------------------------------------------------------

    test('dashboard with the unverified-trial banner and the movers chart', async () => {
      // The signup form was scanned above; the company and its data are made through the API before anyone signs in.
      seeded = await seedScreens(lang, 'a11y');
      await signIn(page, copy, seeded.founder, common.dashboard.title);
      const banner = page.getByTestId('verification-banner');
      await expect(banner).toHaveAttribute('data-variant', 'available');
      await expect(banner.getByRole('button', { name: auth.verifyBanner.resend })).toBeVisible();
      // M18 Task 9: the seeded company has not saved its settings and its storekeeper has fewer than ten movements, so
      // the setup checklist (management's links and text) is on the page this scan judges.
      await expect(page.getByTestId('setup-checklist').getByRole('link', { name: common.dashboard.setup.company.action })).toBeVisible();
      await visit(page, `dashboard-${lang}`, {
        url: /\/$/,
        h1: common.dashboard.title,
        // The chart of the most issued items, with the seeded issue in it.
        loaded: page.getByRole('table', { name: common.dashboard.topMovers }).getByText(lang === 'ar' ? seeded.item.nameAr : seeded.item.nameEn),
      });
      // The mobile drawer carries the same gradient and nav as the sidebar; at a phone width it is the nav.
      await page.setViewportSize({ width: 375, height: 740 });
      await page.getByRole('button', { name: common.nav.open }).click();
      const drawer = page.getByRole('dialog');
      await expect(drawer).toBeVisible();
      await settle(page);
      await axe(page, `dashboard-drawer-${lang}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.setViewportSize(DESKTOP);
    });

    test('Help & support, signed in, from the sidebar and from the drawer (M18 Task 10)', async () => {
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1, name: common.dashboard.title })).toBeVisible();
      // At the desktop size the drawer's copy is not mounted: this is the sidebar's.
      await supportModes(page, copy, `dashboard-${lang}`, () => page.getByRole('button', { name: common.support.open, exact: true }).click());
      // Review M3: opened from the drawer (which closes), focus goes back to the menu button when the dialog closes.
      await page.setViewportSize({ width: 375, height: 740 });
      try {
        const menu = page.getByRole('button', { name: common.nav.open });
        await menu.click();
        await page.getByRole('dialog', { name: common.nav.label }).getByRole('button', { name: common.support.open, exact: true }).click();
        await expect(page.getByRole('dialog', { name: common.support.title })).toBeVisible();
        await expect(page.getByRole('dialog')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(menu).toBeFocused();
      } finally {
        await page.setViewportSize(DESKTOP);
      }
    });

    test('dashboard with the two-step sign-in reminder (M14, O1)', async () => {
      // The founder is unverified, and the reminder steps aside for the verification banner: /me is answered as for a
      // verified founder (trialVerification null) so the reminder shows where it would.
      await page.route('**/api/me', async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...((await response.json()) as object), trialVerification: null, mfaEnrolled: false } });
      });
      try {
        await page.goto('/');
        await visit(page, `dashboard-mfa-nudge-${lang}`, { url: /\/$/, h1: common.dashboard.title, loaded: page.getByTestId('mfa-nudge') });
        await expect(page.getByTestId('verification-banner')).toHaveCount(0);
      } finally {
        await page.unroute('**/api/me');
      }
    });

    // M26 Task 9: an article, opened signed in (its back link then says "Back to home"; signed out it says "Back to sign in").
    test('help centre article, signed in (M26)', async () => {
      await page.goto('/help/valuation');
      await expect(page.getByRole('link', { name: common.nav.backHome, exact: true })).toBeVisible();
      await visit(page, `help-article-${lang}`, {
        url: /\/help\/valuation$/,
        h1: helpArticleTitle(lang, 'valuation'),
        loaded: page.getByRole('link', { name: common.help.allArticles, exact: true }),
      });
    });

    test('a role guide with its pictures, signed in (M30)', async () => {
      await page.goto('/help/guide-storekeeper');
      await expect(page.getByRole('link', { name: common.nav.backHome, exact: true })).toBeVisible();
      await visit(page, `help-guide-${lang}`, {
        url: /\/help\/guide-storekeeper$/,
        h1: helpArticleTitle(lang, 'guide-storekeeper'),
        loaded: page.getByRole('link', { name: common.help.allArticles, exact: true }),
      });
      const pictures = page.locator('main img[src^="/guide/roles/"]');
      expect(await pictures.count()).toBeGreaterThan(0);
      await pictures.first().scrollIntoViewIfNeeded();
      await expect.poll(() => pictures.first().evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    });

    // M26 Task 9: the planned-maintenance notice. The API variable is not set in CI, so /me is answered with the real
    // answer plus a window an hour ahead (a stated channel change); dismissing it hides it for good (localStorage, keyed
    // by startsAt), which a reload with the same answer proves.
    test('dashboard with the planned-maintenance notice (M26)', async () => {
      const startsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const endsAt = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
      await page.route('**/api/me', async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...((await response.json()) as object), maintenance: { startsAt, endsAt } } });
      });
      try {
        await page.goto('/');
        const banner = page.getByTestId('maintenance-banner');
        await visit(page, `maintenance-banner-${lang}`, { url: /\/$/, h1: common.dashboard.title, loaded: banner });
        await banner.getByRole('button', { name: common.maintenance.dismiss, exact: true }).click();
        await expect(banner).toHaveCount(0);
        // The key `MaintenanceBanner` writes (`storageKey`): proves the reload below hides it from storage, not from a missed route.
        expect(await page.evaluate((key) => localStorage.getItem(key), `raseed.maintenanceDismissed.${startsAt}`)).not.toBeNull();
        await page.goto('/');
        await expect(page.getByRole('heading', { level: 1, name: common.dashboard.title })).toBeVisible();
        await expect(page.getByTestId('maintenance-banner')).toHaveCount(0);
      } finally {
        await page.unroute('**/api/me');
      }
    });

    test('items list', async () => {
      await page.goto('/items');
      await visit(page, `items-${lang}`, { url: /\/items$/, h1: catalog.title, loaded: page.getByText(seeded.item.code, { exact: true }) });
    });

    test('a report with its table', async () => {
      await page.goto('/reports');
      await visit(page, `reports-${lang}`, { url: /\/reports/, h1: reports.title, loaded: tableRegion(page, copy) });
    });

    test('users, the reset ConfirmDialog and the Temporary password dialog', async () => {
      await page.goto('/settings/users');
      await visit(page, `users-${lang}`, { url: /\/settings\/users$/, h1: settings.users.title, loaded: page.getByText('A11y Stores') });
      // The accountant is on the second project; the list shows one project at a time.
      await page.getByLabel(settings.users.projectLabel, { exact: true }).selectOption({ label: seeded.projectB.name });
      const row = page.getByRole('listitem').filter({ hasText: seeded.resettable.name });
      await row.getByRole('button', { name: fill(settings.users.resetPasswordFor, { name: seeded.resettable.name }) }).click();
      const confirm = page.getByRole('dialog');
      await expect(confirm).toBeVisible();
      await settle(page);
      await axe(page, `users-confirm-dialog-${lang}`);
      await confirm.getByRole('button', { name: settings.users.reset.confirm }).click();
      const issued = page.getByRole('dialog', { name: fill(settings.users.password.title, { name: seeded.resettable.name }) });
      await expect(issued).toBeVisible();
      await settle(page);
      await axe(page, `users-temporary-password-dialog-${lang}`);
      await issued.getByRole('checkbox', { name: settings.users.password.confirm }).check();
      await issued.getByRole('button', { name: settings.users.password.done }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });

    test('users, the Reset two-step sign-in ConfirmDialog (M14, O1)', async () => {
      // No seeded user has two-step sign-in on, and turning it on for one would change how the later tests sign in: the
      // list is answered as the API would for an enrolled user (mfaEnrolled is MANAGEMENT's to see), and the dialog is
      // only opened and closed, so nothing is sent.
      await page.route('**/api/users?*', async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as { users: { mfaEnrolled?: boolean }[] };
        await route.fulfill({ response, json: { ...body, users: body.users.map((u) => ({ ...u, mfaEnrolled: true })) } });
      });
      try {
        await page.goto('/settings/users');
        await expect(page.getByText('A11y Stores')).toBeVisible();
        await page.getByLabel(settings.users.projectLabel, { exact: true }).selectOption({ label: seeded.projectB.name });
        const row = page.getByRole('listitem').filter({ hasText: seeded.resettable.name });
        await dialog(page, `users-mfa-reset-dialog-${lang}`, () => row.getByRole('button', { name: fill(settings.users.mfaReset.actionFor, { name: seeded.resettable.name }) }).click());
      } finally {
        await page.unroute('**/api/users?*');
      }
    });

    test('projects', async () => {
      await page.goto('/settings/projects');
      await visit(page, `projects-${lang}`, { url: /\/settings\/projects$/, h1: settings.projects.title, loaded: page.getByText(seeded.projectA.name) });
    });

    test('audit log', async () => {
      await page.goto('/settings/audit');
      await visit(page, `audit-${lang}`, { url: /\/settings\/audit$/, h1: settings.audit.title, loaded: tableRegion(page, copy) });
    });

    test('company settings', async () => {
      await page.goto('/settings/company');
      await visit(page, `company-${lang}`, { url: /\/settings\/company$/, h1: settings.company.title, loaded: page.getByLabel(settings.company.timezone) });
    });

    test('custom fields and the field dialog', async () => {
      await page.goto('/settings/custom-fields');
      await visit(page, `custom-fields-${lang}`, {
        url: /\/settings\/custom-fields$/,
        h1: settings.customFields.title,
        loaded: page.getByText(seeded.customFieldLabel[lang]),
      });
      const add = settings.customFields.addTo.replace('{{entity}}', settings.customFields.entities.ITEM);
      await dialog(page, `custom-field-dialog-${lang}`, () => page.getByRole('button', { name: add }).click());
    });

    test('billing', async () => {
      await page.goto('/settings/billing');
      await visit(page, `billing-${lang}`, { url: /\/settings\/billing$/, h1: billing.page.title, loaded: page.getByRole('heading', { name: billing.summary.title }) });
    });

    test('fake checkout', async () => {
      await page.goto('/billing/fake-checkout?ref=a11y-scan');
      await visit(page, `fake-checkout-${lang}`, { url: /\/billing\/fake-checkout/, h1: billing.fake.title, loaded: page.getByRole('button', { name: billing.fake.pay }) });
    });

    test('import guide', async () => {
      await page.goto('/imports/guide');
      await visit(page, `import-guide-${lang}`, { url: /\/imports\/guide$/, h1: guide.title, loaded: page.getByRole('heading', { name: guide.columns.title }) });
    });

    test('assets and an asset', async () => {
      await page.goto('/assets');
      await visit(page, `assets-${lang}`, { url: /\/assets$/, h1: assets.title, loaded: page.getByRole('link', { name: seeded.asset.name }) });
      await page.getByRole('link', { name: seeded.asset.name }).click();
      await visit(page, `asset-detail-${lang}`, { url: /\/assets\/[0-9a-f-]+$/, h1: seeded.asset.name, loaded: tableRegion(page, copy) });
    });

    // M23 Task 11 (pre-flight R7): what jsdom cannot compute, which the class-constant unit tests (table.test.ts) only
    // name. A report's header sticks at 1024 px; the Assets header sticks from sm up (STACK_THEAD_STICKY's sm:sticky)
    // and is not displayed below sm (M23 final review I1); below sm an asset row is a card (flex), from sm up a table
    // row. The sticky class sits on the <thead> (THEAD_STICKY), and position is not inherited, so the thead is read.
    // Axe on Assets and the audit log at 320 px is the `phone` pass of their visits above.
    test('sticky table headers and asset cards, as the browser computes them (M23)', async () => {
      const computed = (locator: Locator, property: 'position' | 'display') =>
        locator.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
      try {
        await page.setViewportSize({ width: 1024, height: 720 });
        await page.goto('/reports');
        const reportHead = tableRegion(page, copy).first().locator('thead').first();
        await expect(reportHead).toBeVisible();
        expect(await computed(reportHead, 'position'), 'a report header at 1024 px').toBe('sticky');

        await page.goto('/assets');
        const assetsHead = tableRegion(page, copy, assets.title).locator('thead');
        const row = page.getByTestId('asset-row').first();
        await expect(row).toBeVisible();
        await page.setViewportSize({ width: 640, height: 720 });
        expect(await computed(assetsHead, 'position'), 'the Assets header at 640 px').toBe('sticky');
        expect(await computed(row, 'display'), 'an asset row at 640 px').toBe('table-row');
        await page.setViewportSize({ width: 360, height: 740 });
        expect(await computed(row, 'display'), 'an asset row at 360 px is a card').toBe('grid');
        expect(await computed(assetsHead, 'display'), 'the Assets header at 360 px is not displayed').toBe('none');
        expect(await computed(assetsHead, 'position'), 'the Assets header at 360 px is not stuck').not.toBe('sticky');
      } finally {
        await page.setViewportSize(DESKTOP);
      }
    });

    test('all movements (M38)', async () => {
      await page.goto('/movements');
      await visit(page, `movements-${lang}`, { url: /\/movements$/, h1: common.nav.allMovements, loaded: tableRegion(page, copy, movements.card.ledger) });
    });

    test('alerts', async () => {
      await page.goto('/alerts');
      await visit(page, `alerts-${lang}`, { url: /\/alerts$/, h1: alerts.title, loaded: page.getByTestId('alert-group').or(page.getByText(alerts.empty)) });
    });

    test('plan vs actual', async () => {
      await page.goto('/plan');
      // Plan vs actual opens on a project picker; the seeded line is on the first project.
      await page.getByLabel(plan.project, { exact: true }).selectOption({ label: seeded.projectA.name });
      await visit(page, `plan-${lang}`, { url: /\/plan/, h1: plan.title, loaded: tableRegion(page, copy) });
    });

    test('transfers and a transfer in transit', async () => {
      await page.goto('/transfers');
      await visit(page, `transfers-${lang}`, { url: /\/transfers/, h1: transfers.title, loaded: page.getByRole('listitem').filter({ hasText: seeded.projectB.name }) });
      await page.goto(`/transfers/${seeded.transferId}`);
      await visit(page, `transfer-detail-${lang}`, { url: /\/transfers\/[0-9a-f-]+$/, h1: transfers.detail.title, loaded: tableRegion(page, copy, transfers.detail.lines) });
    });

    test('sync', async () => {
      await page.goto('/sync');
      await visit(page, `sync-${lang}`, { url: /\/sync$/, h1: offline.sync.title, loaded: page.getByText(offline.sync.pendingEmpty) });
    });

    test('change password', async () => {
      await page.goto('/account/password');
      await visit(page, `change-password-${lang}`, {
        url: /\/account\/password$/,
        h1: auth.changePassword.title,
        loaded: page.getByLabel(auth.changePassword.current, { exact: true }),
      });
    });

    test('two-step sign-in on the account page: the card, its setup and the recovery codes (M14, O1)', async () => {
      await page.goto('/account/password');
      const card = page.getByRole('region', { name: auth.mfa.settings.title });
      await card.getByRole('button', { name: auth.mfa.settings.start }).click();
      // A started setup is only a pending secret: the account's sign-in does not change until a code confirms it.
      await visit(page, `mfa-setup-${lang}`, { url: /\/account\/password$/, h1: auth.changePassword.title, loaded: page.getByTestId('mfa-setup-key') });
      // The codes are shown once, after a confirm the API is not asked for here (the owner's later sign-ins stay password-only).
      await page.route('**/api/me/mfa/enroll/confirm', (route) => route.fulfill({
        status: 200,
        json: { recoveryCodes: Array.from({ length: 10 }, (_, i) => `a11yq-code${i}`) },
      }));
      try {
        await card.getByLabel(auth.mfa.settings.currentPassword, { exact: true }).fill('not sent anywhere');
        await card.getByLabel(auth.mfa.settings.code, { exact: true }).fill('123456');
        await card.getByRole('button', { name: auth.mfa.settings.confirm }).click();
        await visit(page, `mfa-recovery-codes-${lang}`, {
          url: /\/account\/password$/,
          h1: auth.changePassword.title,
          loaded: page.getByRole('list', { name: auth.mfa.recovery.title }),
        });
        await page.getByRole('button', { name: auth.mfa.recovery.saved }).click();
        await expect(card.getByRole('button', { name: auth.mfa.settings.start })).toBeVisible();
      } finally {
        await page.unroute('**/api/me/mfa/enroll/confirm');
      }
    });

    test('the sign-in code step, the recovery-code step and the codes-left notice (M14, O1)', async ({ browser }) => {
      // Signed out, in a context of its own: the password step is answered 401 MFA_REQUIRED and the verify with a
      // recovery code's answer, so no seeded account's sign-in changes. "Continue" is never pressed.
      const signedOut = await newPage(browser);
      await signedOut.route('**/api/auth/login', (route) => route.fulfill({ status: 401, json: { code: 'MFA_REQUIRED', details: { mfaToken: 'a11y-challenge' } } }));
      await signedOut.route('**/api/auth/mfa/verify', (route) => route.fulfill({
        status: 200,
        json: {
          accessToken: 'a11y-not-a-token',
          user: { id: '00000000-0000-4000-8000-000000000000', name: 'A11y', role: 'STOREKEEPER', locale: lang, homeProjectId: null },
          company: { id: '00000000-0000-4000-8000-000000000001', name: 'A11y', defaultLocale: lang, timezone: 'Africa/Nairobi' },
          recoveryCodesRemaining: 2,
        },
      }));
      await signedOut.goto('/login');
      await signedOut.getByLabel(auth.login.identifier, { exact: true }).fill('a11y@example.com');
      await signedOut.getByLabel(auth.login.password, { exact: true }).fill('not sent anywhere');
      await signedOut.getByRole('button', { name: auth.login.submit }).click();
      await visit(signedOut, `login-mfa-code-${lang}`, { url: /\/login$/, h1: auth.mfa.verify.title, loaded: signedOut.getByLabel(auth.mfa.verify.code, { exact: true }) });
      await signedOut.getByRole('button', { name: auth.mfa.verify.useRecovery }).click();
      await visit(signedOut, `login-mfa-recovery-${lang}`, { url: /\/login$/, h1: auth.mfa.verify.title, loaded: signedOut.getByLabel(auth.mfa.verify.recoveryCode, { exact: true }) });
      await signedOut.getByLabel(auth.mfa.verify.recoveryCode, { exact: true }).fill('abcde-12345');
      await signedOut.getByRole('button', { name: auth.mfa.verify.submit }).click();
      await visit(signedOut, `login-mfa-codes-left-${lang}`, { url: /\/login$/, h1: auth.mfa.recoveryUsed.title, loaded: signedOut.getByText(auth.mfa.recoveryUsed.low) });
      await signedOut.context().close();
    });

  });

  test.describe.serial(`accessibility (axe) of the stores' screens, in ${lang}`, () => {
    const newPage = pagesIn(lang);
    let page: Page;
    let seeded: SeededScreens;

    // ---- STORES_MANAGER ---------------------------------------------------------------------------------------------

    test('movement entry, every type, the picker with results, and the hover state', async ({ browser }) => {
      // Six types, each scanned at two sizes.
      test.slow();
      seeded = await seedScreens(lang, 'a11ystores');
      page = await newPage(browser);
      await signIn(page, copy, seeded.storesManager, common.dashboard.title);
      await workerReady(page);
      // The stores manager's dashboard. D-189 item 5: a stores manager sees only the items and first-receipt steps, and
      // the seeded company has both, so there is no checklist; the scan waits on the movers chart instead (management's
      // scan above covers the checklist's markup). The movement entry is then opened by URL, as before.
      await visit(page, `dashboard-stores-manager-${lang}`, {
        url: /\/$/,
        h1: common.dashboard.title,
        loaded: page.getByRole('table', { name: common.dashboard.topMovers }).getByText(lang === 'ar' ? seeded.item.nameAr : seeded.item.nameEn),
      });
      await expect(page.getByTestId('setup-checklist')).toHaveCount(0);
      await page.goto('/movements/new');
      const types = page.getByRole('radiogroup', { name: movements.entry.type, exact: true });
      await visit(page, `movement-entry-${lang}`, { url: /\/movements\/new$/, h1: movements.entry.title, loaded: types });
      expect(await eachMovementType(page, copy, `movement-entry-${lang}`)).toHaveLength(6);
      // The types' group starts with Issue (M21 order; Receipt is still the default selection on a fresh form). The
      // loop above ended on the last Correction, so go back to the first type: the steps below need only the picker and
      // the primary button, which every type has.
      await types.getByRole('radio').nth(0).click();

      await page.getByRole('combobox', { name: movements.picker.label }).fill(seeded.item.code);
      const results = page.getByRole('listbox', { name: movements.picker.results });
      await expect(results.getByRole('option', { name: new RegExp(escape(seeded.item.code)) }).first()).toBeVisible();
      await axe(page, `movement-picker-results-${lang}`);
      await page.keyboard.press('Escape');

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

    test('Install app in Help & support, once the browser offers it (M13-g, D-224)', async () => {
      await page.goto('/movements/new');
      await expect(page.getByRole('heading', { level: 1, name: movements.entry.title })).toBeVisible();
      await page.getByRole('button', { name: new RegExp(`^${escape(common.nav.account)}`) }).click();
      await page.getByRole('button', { name: common.support.open, exact: true }).last().click();
      const dialog = page.getByRole('dialog');
      const install = dialog.getByRole('button', { name: common.install.install, exact: true });
      await expect(dialog).toBeVisible();
      await expect(install).toHaveCount(0);
      // Chromium offers no install prompt in the suite: hand the page the event it would fire.
      await page.evaluate(() => {
        window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => {}, userChoice: new Promise(() => {}) }));
      });
      await expect(install).toBeVisible();
      await settle(page);
      await axe(page, `support-install-${lang}`);
      await page.keyboard.press('Escape');
    });

    test('dark: the busiest screens and the account menu (D-226)', async () => {
      await page.goto('/');
      await page.getByRole('button', { name: new RegExp(`^${escape(common.nav.account)}`) }).click();
      await page.getByRole('radio', { name: common.theme.dark, exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await settle(page);
      await axe(page, `dark-account-menu-${lang}`, { within: '[data-testid="account-panel"]' });
      for (const path of ['/', '/items', '/movements', '/movements/new', `/items/${seeded.item.id}/card`, '/alerts', '/reports', '/settings/users']) {
        await page.goto(path);
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.getByTestId('table-skeleton')).toHaveCount(0);
        await settle(page);
        await axe(page, `dark-${path.replace(seeded.item.id, 'item').replaceAll('/', '-')}-${lang}`);
      }
      await page.evaluate(() => localStorage.setItem('raseed.theme', 'light'));
    });

    test('the walkthrough, from Help & support (D-225)', async () => {
      await page.goto('/items');
      await page.getByRole('button', { name: new RegExp(`^${escape(common.nav.account)}`) }).click();
      await page.getByRole('button', { name: common.support.open, exact: true }).last().click();
      await page.getByRole('dialog').getByRole('button', { name: common.tour.again, exact: true }).click();
      const tour = page.getByTestId('tour');
      await expect(tour.getByRole('heading', { name: common.tour.welcome.title })).toBeFocused();
      await settle(page);
      await axe(page, `tour-welcome-${lang}`);
      await tour.getByRole('button', { name: common.tour.start, exact: true }).click();
      await settle(page);
      await axe(page, `tour-step-${lang}`);
      // The next step opens another screen, and the words wait for it.
      await tour.getByRole('button', { name: common.tour.next, exact: true }).click();
      await expect(tour.getByText(common.tour.progress.replace('{{n}}', '3').replace(/ ?\{\{total\}\}/, ''))).toBeVisible();
      await expect(page).not.toHaveURL(/\/$/);
      await settle(page);
      await axe(page, `tour-screen-${lang}`);
      await page.keyboard.press('Escape');
      await expect(tour).toHaveCount(0);
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    });

    test('item card with a voided row, the Void dialog, and a correction', async () => {
      await page.goto(`/items/${seeded.item.id}/card`);
      const ledger = tableRegion(page, copy);
      await visit(page, `item-card-${lang}`, { url: /\/items\/[0-9a-f-]+\/card/, h1: lang === 'ar' ? seeded.item.nameAr : seeded.item.nameEn, loaded: page.getByText(seeded.voidReason) });
      // M26: the average-cost tip, opened (the closed tip is in the scans above), scanned the three ways, then closed
      // by Escape, which returns focus to its button.
      const tip = page.getByRole('button', { name: movements.card.avgCostHelpLabel, exact: true });
      await tip.click();
      await expect(tip).toHaveAttribute('aria-expanded', 'true');
      await visit(page, `item-card-helptip-open-${lang}`, {
        url: /\/items\/[0-9a-f-]+\/card/,
        h1: lang === 'ar' ? seeded.item.nameAr : seeded.item.nameEn,
        loaded: page.getByRole('note').filter({ hasText: movements.card.avgCostHelp }),
      });
      await page.keyboard.press('Escape');
      await expect(page.getByRole('note')).toHaveCount(0);
      await expect(tip).toBeFocused();
      // Any row the stores manager may void: the scan is of the dialog, not of which row it names.
      const voidable = ledger.getByRole('row').filter({ has: page.getByRole('button', { name: movements.card.rowActions.void }) });
      await dialog(page, `void-dialog-${lang}`, () => voidable.first().getByRole('button', { name: movements.card.rowActions.void }).click());
      const correctable = ledger.getByRole('row').filter({ has: page.getByRole('link', { name: movements.card.rowActions.correct }) });
      await correctable.first().getByRole('link', { name: movements.card.rowActions.correct }).click();
      await visit(page, `movement-correct-${lang}`, {
        url: /\/movements\/[0-9a-f-]+\/correct$/,
        h1: movements.entry.mode.correctTitle,
        loaded: page.getByLabel(movements.entry.mode.changeReason),
      });
    });

    test('item form, new and edit, with the custom field', async () => {
      await page.goto('/items/new');
      await visit(page, `item-new-${lang}`, { url: /\/items\/new$/, h1: catalog.form.addTitle, loaded: page.getByLabel(seeded.customFieldLabel[lang]) });
      await page.goto(`/items/${seeded.item.id}/edit`);
      await visit(page, `item-edit-${lang}`, { url: /\/items\/[0-9a-f-]+\/edit$/, h1: catalog.form.editTitle, loaded: page.getByLabel(seeded.customFieldLabel[lang]) });
    });

    test('project lists', async () => {
      await page.goto(`/settings/projects/${seeded.projectA.id}/lists`);
      await visit(page, `project-lists-${lang}`, {
        url: /\/lists$/,
        h1: fill(settings.lists.title, { name: seeded.projectA.name }),
        loaded: page.getByRole('heading', { name: settings.lists.BLOCK }),
      });
    });

    test('edit requests, the manager queue', async () => {
      await page.goto('/edit-requests');
      await visit(page, `edit-requests-manager-${lang}`, { url: /\/edit-requests$/, h1: movements.editRequests.title, loaded: page.getByText('Issued to the wrong block') });
    });

    test('new transfer', async () => {
      await page.goto('/transfers/new');
      await visit(page, `transfer-new-${lang}`, { url: /\/transfers\/new$/, h1: transfers.new.title, loaded: page.getByLabel(transfers.new.source) });
    });

    test('a transfer in transit and the Cancel transfer dialog', async () => {
      await page.goto(`/transfers/${seeded.transferId}`);
      await scan(page, `transfer-detail-dispatcher-${lang}`, { url: /\/transfers\/[0-9a-f-]+$/, h1: transfers.detail.title, loaded: tableRegion(page, copy, transfers.detail.lines) });
      await dialog(
        page,
        `cancel-transfer-dialog-${lang}`,
        () => page.getByRole('button', { name: transfers.cancel.open }).click(),
        () => page.getByRole('dialog').getByRole('button', { name: transfers.cancel.keep }).click(),
      );
    });

    test('a stock count: the list, the sheet, the review and the Cancel count dialog', async () => {
      await page.goto('/stock-counts');
      await visit(page, `stock-counts-${lang}`, { url: /\/stock-counts$/, h1: counts.title, loaded: page.getByRole('listitem').filter({ hasText: seeded.projectA.name }) });
      await page.goto(`/stock-counts/${seeded.stockCountId}`);
      await visit(page, `stock-count-sheet-${lang}`, { url: /\/stock-counts\/[0-9a-f-]+$/, h1: counts.title, loaded: page.getByLabel(counts.sheet.search) });
      await dialog(
        page,
        `cancel-stock-count-dialog-${lang}`,
        () => page.getByRole('button', { name: counts.cancel.open }).click(),
        () => page.getByRole('dialog').getByRole('button', { name: counts.cancel.keep }).click(),
      );
      await page.getByRole('button', { name: counts.review.open, exact: true }).click();
      await visit(page, `stock-count-review-${lang}`, { url: /\/stock-counts\/[0-9a-f-]+$/, h1: counts.review.title, loaded: page.getByRole('table') });
    });

    test('import centre', async () => {
      await page.goto('/imports');
      await visit(page, `imports-${lang}`, { url: /\/imports$/, h1: imports.title, loaded: tableRegion(page, copy) });
    });

    test('the asset dialogs', async () => {
      await page.goto('/assets');
      await expect(page.getByRole('link', { name: seeded.asset.name })).toBeVisible();
      await dialog(page, `asset-new-dialog-${lang}`, () => page.getByRole('button', { name: assets.form.new }).click());
      await page.goto(`/assets/${seeded.asset.id}`);
      await expect(page.getByRole('heading', { level: 1, name: seeded.asset.name })).toBeVisible();
      await dialog(page, `asset-edit-dialog-${lang}`, () => page.getByRole('button', { name: assets.form.edit, exact: true }).click());
      await dialog(page, `asset-assign-dialog-${lang}`, () => page.getByRole('button', { name: assets.assign.open, exact: true }).click());
      await dialog(page, `asset-return-dialog-${lang}`, () => tableRegion(page, copy).getByRole('button', { name: assets.return.open, exact: true }).click());
    });

    // M23-b: the global search dialog, as the stores manager (the page above is still the stores manager's session).
    // Empty, and with the results for a seeded item's code prefix (both seeded items start with it), at the desktop
    // size and at 320 px. At 320 px the top bar, with the search button in it, must not scroll sideways either.
    test('the global search dialog, empty and with results (M23-b)', async () => {
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1, name: common.dashboard.title })).toBeVisible();
      const prefix = seeded.item.code.slice(0, -1);
      await searchDialog(page, copy, `search-empty-${lang}`, {});
      await searchDialog(page, copy, `search-results-${lang}`, { term: prefix, itemCode: seeded.item.code });
      try {
        await page.setViewportSize(PHONE);
        await settle(page);
        await expect(page.getByTestId('topbar-search')).toBeVisible();
        verdict('the top bar at 320 px: the page scrolls sideways', await sidewaysOverflow(page));
        await searchDialog(page, copy, `search-empty-320-${lang}`, { phone: true });
        await searchDialog(page, copy, `search-results-320-${lang}`, { term: prefix, itemCode: seeded.item.code, phone: true });
      } finally {
        await page.setViewportSize(DESKTOP);
        await settle(page);
      }
    });

    // ---- STOREKEEPER ------------------------------------------------------------------------------------------------

    test('the storekeeper home: movement entry, every type', async ({ browser }) => {
      page = await newPage(browser);
      // D-100: a storekeeper lands on Record.
      await signIn(page, copy, seeded.storekeeper, movements.entry.title);
      await workerReady(page);
      const types = page.getByRole('radiogroup', { name: movements.entry.type, exact: true });
      await visit(page, `keeper-movement-entry-${lang}`, { url: /\/movements\/new$/, h1: movements.entry.title, loaded: types });
      const offered = await eachMovementType(page, copy, `keeper-movement-entry-${lang}`);
      test.info().annotations.push({ type: 'storekeeper movement types', description: offered.join(', ') });
      expect(offered.length).toBeGreaterThan(0);
    });

    test('request an edit, and the storekeeper\'s own requests', async () => {
      await page.goto(`/items/${seeded.item.id}/card`);
      const ledger = tableRegion(page, copy);
      await expect(page.getByRole('heading', { level: 1, name: lang === 'ar' ? seeded.item.nameAr : seeded.item.nameEn })).toBeVisible();
      const requestable = ledger.getByRole('row').filter({ has: page.getByRole('link', { name: movements.card.rowActions.requestEdit }) });
      await requestable.first().getByRole('link', { name: movements.card.rowActions.requestEdit }).click();
      await visit(page, `movement-request-edit-${lang}`, {
        url: /\/movements\/[0-9a-f-]+\/request-edit$/,
        h1: movements.entry.mode.requestTitle,
        loaded: page.getByLabel(movements.entry.mode.changeReason),
      });
      await page.goto('/edit-requests');
      await visit(page, `edit-requests-own-${lang}`, { url: /\/edit-requests$/, h1: movements.editRequests.title, loaded: page.getByText('Issued to the wrong block') });
    });

    test('needs a connection, offline', async () => {
      const context = page.context();
      await page.goto('/movements/new');
      // The same sequence as m5-offline: the worker controls the page only after a reload, and a reload while
      // offline then opens the app in offline mode.
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: movements.entry.title })).toBeVisible();
      await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
      await context.setOffline(true);
      try {
        await page.reload();
        await expect(page.getByRole('heading', { level: 1, name: movements.entry.title })).toBeVisible();
        await page.getByRole('navigation', { name: common.nav.label }).getByRole('link', { name: common.nav.items }).click();
        await visit(page, `needs-connection-${lang}`, {
          url: /\/items$/,
          h1: offline.needsConnection.title,
          loaded: page.getByRole('link', { name: offline.needsConnection.sync }),
        });
      } finally {
        await context.setOffline(false);
      }
    });
  });
}

// ---- The platform console ---------------------------------------------------------------------------------------

test.describe.serial('accessibility (axe) of the platform console', () => {
  test('companies, a company, the audit trail and the metrics, in Arabic then English', async ({ page }) => {
    // Eight screens three ways, and the companies table grows with every company the test database has seen.
    test.slow();
    const email = process.env.E2E_PLATFORM_A11Y_ADMIN_EMAIL;
    if (!email) throw new Error('E2E_PLATFORM_A11Y_ADMIN_EMAIL is set by e2e/global-setup.ts; run through playwright.config.ts');
    // The console lists companies: one of its own, so it does not need another spec to have run on this database (D-232).
    await seedScreens('en', 'a11yconsole');
    await page.setViewportSize(DESKTOP);
    // The helpers are Arabic (the suite's storage state); the session is in memory, so the console is moved through by
    // its links and the language by its own toggle, never by page.goto.
    await platformPasswordStep(page, email, PLATFORM_ADMIN_PASSWORD);
    await enrolThroughUi(page);
    for (const lang of ['ar', 'en'] as const) {
      const { platform } = COPY[lang];
      if (lang === 'en') {
        await page.getByRole('button', { name: fill(COPY.ar.common.language.switchTo, { language: COPY.ar.common.language.en }) }).click();
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      }
      await page.getByRole('link', { name: platform.nav.companies, exact: true }).click();
      const companies = tableRegion(page, COPY[lang], platform.companies.title);
      await visit(page, `platform-companies-${lang}`, { url: /\/platform$/, h1: platform.companies.title, loaded: companies });
      const first = companies.getByRole('link').first();
      const name = (await first.textContent())!.trim();
      await first.click();
      await visit(page, `platform-company-${lang}`, { url: /\/platform\/companies\/[0-9a-f-]+$/, h1: name, loaded: page.getByText(platform.detail.created, { exact: true }) });
      await page.getByRole('link', { name: platform.nav.audit, exact: true }).click();
      await visit(page, `platform-audit-${lang}`, { url: /\/platform\/audit$/, h1: platform.audit.title, loaded: tableRegion(page, COPY[lang]) });
      // M18 Task 8 (D-172): the metrics. The week table is always drawn (a week the rollup has not reached shows a dash),
      // so it is the loaded marker even on a database where the rollup job never ran.
      await page.getByRole('link', { name: platform.nav.metrics, exact: true }).click();
      await visit(page, `platform-metrics-${lang}`, {
        url: /\/platform\/metrics$/,
        h1: platform.metrics.title,
        loaded: tableRegion(page, COPY[lang], platform.metrics.weeksTitle),
      });
    }
  });
});
