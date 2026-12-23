import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../fixtures.ts';

// What the keyboard specs share (keyboard-only.spec.ts, keyboard-routes.spec.ts): reading the focused element and judging
// its focus indicator.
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

/** Tab stops tried before a target is declared unreachable. */
const MAX_STOPS = 80;

export interface FocusStop { described: string; focusVisible: boolean; indicator: string | null; nativePicker: boolean }

/** What has focus, and the visible indicator it draws (null when none qualifies). */
export async function focusStop(page: Page): Promise<FocusStop> {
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
    const nativePicker = el instanceof HTMLInputElement && ['date', 'datetime-local'].includes(el.type) && !el.matches(':focus') && el.matches(':focus-within');
    return { described, focusVisible: el.matches(':focus-visible'), indicator, nativePicker };
  });
}

/** Fails unless the focused element shows a keyboard focus indicator (see the header). */
export async function expectFocusVisible(page: Page, step: string): Promise<FocusStop> {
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
export const tally = { outline: 0, ring: 0, nativePicker: 0 };

const isFocused = (target: Locator) => target.evaluate((el) => el === document.activeElement);

/**
 * Presses Tab (or Shift+Tab) until `target` has focus, checking the focus indicator at every stop on the way.
 * Fails if it is not reached within MAX_STOPS.
 */
export async function tabTo(page: Page, target: Locator, step: string, direction: 'forward' | 'backward' = 'forward'): Promise<void> {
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
export async function press(page: Page, key: string, step: string): Promise<void> {
  await page.keyboard.press(key);
  await expectFocusVisible(page, `${step} (${key})`);
}
