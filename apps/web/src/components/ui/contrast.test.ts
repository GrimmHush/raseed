// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { THEMES, type ThemeName } from '../../../palette';
import { CONTROL_BORDER } from './control';

// M12 Task 13 (checklist 02, ruling R10): the WCAG 2.x contrast ratio of every foreground/background token pair the
// ui components and the shell draw. axe's color-contrast rule skips most Arabic text (R10), so this test, which
// depends on no language and no rendered page, is the backstop for both. Every colour is read from palette.ts, in the
// light theme and in the dark one (M35): a colour changed there is re-judged here, and no hex value is copied into this file.
//
// Text pairs need 4.5:1 (SC 1.4.3; every pair below is used at body size somewhere). UI pairs need 3:1 (SC 1.4.11):
// the focus indicators against what they are drawn on, and the borders that identify a form control (ruling R30). The table is written to
// __snapshots__/contrast-table.md, which the M12 close-out quotes; a change of token or pair changes the snapshot.
//
// PAIRS is kept by hand: a component that starts drawing a new pair of tokens is judged only once it is added here.

/**
 * A token as the class names say it: `brand-700`, `ink-muted`, `card`. `white` is white in both themes. A background is
 * read as a fill (what `bg-*` paints), anything else as a colour drawn on one.
 */
function token(theme: ThemeName, name: string, as: 'base' | 'fill'): string {
  if (name === 'white') return '#ffffff';
  const value = THEMES[theme][as][name];
  if (!value) throw new Error(`no colour "${name}" in palette.ts`);
  return value;
}

function rgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex);
  if (!m) throw new Error(`not a 6-digit hex colour: ${hex}`);
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
}

/** WCAG 2.x relative luminance. */
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio, 1 to 21. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `fg` at `alpha` over `bg`, as a hex colour (white/90 on the sidebar). */
function over(fg: string, alpha: number, bg: string): string {
  const [f, b] = [rgb(fg), rgb(bg)];
  return `#${f.map((v, i) => Math.round(v * alpha + b[i]! * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
}

interface Pair { fg: string; bg: string; kind: 'text' | 'ui'; where: string; fgAlpha?: number }

const TEXT = 4.5;
const UI = 3;

/** Every pair, with where it is drawn. The gradient's two stops are brand-700 and navy (backgroundImage). */
const PAIRS: Pair[] = [
  // ink on the two page backgrounds: cards, dialogs, tables (white) and the page itself (surface).
  { fg: 'ink', bg: 'card', kind: 'text', where: 'Card, Dialog, PageHeader title, table cells' },
  { fg: 'ink', bg: 'surface', kind: 'text', where: 'page body, project chip' },
  { fg: 'ink-muted', bg: 'card', kind: 'text', where: 'Field and SelectField labels, StatTile label, table headers, EmptyState body, BottomNav link' },
  { fg: 'ink-muted', bg: 'surface', kind: 'text', where: 'opening-balance MovementTypeBadge, loading status' },
  { fg: 'ink-subtle', bg: 'card', kind: 'text', where: 'Field and SelectField hints' },
  { fg: 'ink-subtle', bg: 'surface', kind: 'text', where: 'hints on the page background' },
  { fg: 'ink-muted', bg: 'slate-100', kind: 'text', where: 'neutral Badge, unknown MovementTypeBadge' },
  { fg: 'slate-600', bg: 'card', kind: 'text', where: 'SignOutButton, SyncIndicator, ItemPicker and CardTable secondary text' },
  // Status 700 on 50: Badge, Alert, the warning banners, the MovementTypeBadge families.
  { fg: 'success-700', bg: 'success-50', kind: 'text', where: 'Badge, Alert, receipt MovementTypeBadge' },
  { fg: 'warning-700', bg: 'warning-50', kind: 'text', where: 'Badge, Alert, SubscriptionBanner (warning), VerificationBanner, alerts page to-check rows, return MovementTypeBadge' },
  { fg: 'danger-700', bg: 'danger-50', kind: 'text', where: 'Badge, Alert, SubscriptionBanner (grace, read-only), alerts page urgent rows, void MovementTypeBadge' },
  { fg: 'info-700', bg: 'info-50', kind: 'text', where: 'Badge, Alert, transfer MovementTypeBadge' },
  { fg: 'brand-800', bg: 'brand-50', kind: 'text', where: 'issue MovementTypeBadge' },
  { fg: 'brand-700', bg: 'brand-50', kind: 'text', where: 'ghost Button on hover' },
  { fg: 'ink-subtle', bg: 'brand-50', kind: 'text', where: 'item card running-balance cell of a voided row (M21)' },
  { fg: 'navy', bg: 'slate-100', kind: 'text', where: 'adjustment MovementTypeBadge' },
  // Coloured text on white.
  { fg: 'ink', bg: 'warning-50', kind: 'text', where: 'text in a tinted notice' },
  { fg: 'ink', bg: 'slate-100', kind: 'text', where: 'a pressed row, the search button' },
  { fg: 'ink', bg: 'brand-50', kind: 'text', where: 'the current plan, a highlighted result' },
  { fg: 'ink-muted', bg: 'brand-50', kind: 'text', where: 'facts of the current plan' },
  { fg: 'brand-700', bg: 'warning-50', kind: 'text', where: 'link in a tinted notice' },
  { fg: 'success-700', bg: 'card', kind: 'text', where: 'saving on an annual plan' },
  { fg: 'info-700', bg: 'card', kind: 'text', where: 'information text on a card' },
  { fg: 'brand-700', bg: 'card', kind: 'text', where: 'ghost Button, skip link, the header password link, BottomNav current link' },
  { fg: 'danger-700', bg: 'card', kind: 'text', where: 'Field error, StatTile danger value, alerts page urgent type heading' },
  { fg: 'warning-700', bg: 'card', kind: 'text', where: 'alerts page to-check type heading' },
  { fg: 'brand-800', bg: 'card', kind: 'text', where: 'text link on hover (Dashboard, Imports, ImportHistory, EditRequests, Plan)' },
  // White on the filled controls and banners.
  { fg: 'white', bg: 'brand-700', kind: 'text', where: 'primary Button' },
  { fg: 'white', bg: 'brand-800', kind: 'text', where: 'primary Button on hover' },
  { fg: 'white', bg: 'danger-600', kind: 'text', where: 'danger Button' },
  { fg: 'white', bg: 'danger-700', kind: 'text', where: 'danger Button on hover' },
  { fg: 'white', bg: 'slate-500', kind: 'text', where: 'primary and danger Button, disabled (signup submit while the Terms read)' },
  // Dark surfaces (brand-950): the signed-out panel, the toast, the website.
  { fg: 'white', bg: 'brand-950', kind: 'text', where: 'signed-out panel, toast' },
  { fg: 'brand-100', fgAlpha: 0.8, bg: 'brand-950', kind: 'text', where: 'website, on its dark sections (brand-100/80)' },
  { fg: 'brand-300', bg: 'brand-950', kind: 'text', where: 'toast mark, signed-out panel icons' },
  { fg: 'brand-100', bg: 'brand-700', kind: 'text', where: 'item card on-hand panel, website plan' },
  { fg: 'ink', bg: 'slate-200', kind: 'text', where: 'secondary Button' },
  { fg: 'ink', bg: 'slate-300', kind: 'text', where: 'secondary Button on hover' },
  { fg: 'brand-800', bg: 'brand-100', kind: 'text', where: 'AccountMenu initials, sidebar pending count' },
  // The sidebar and the drawer (M33): white, the current entry on a 10% tint of brand-700, which is close to brand-50.
  { fg: 'brand-800', bg: 'slate-200', kind: 'text', where: 'SegmentedControl checked, before its white thumb arrives' },
  // Focus indicators (index.css :focus-visible, and the rings of Input and SelectField) and the invalid border.
  { fg: 'brand-700', bg: 'card', kind: 'ui', where: 'focus outline on cards and dialogs' },
  { fg: 'brand-700', bg: 'surface', kind: 'ui', where: 'focus outline on the page background' },
  { fg: 'white', bg: 'brand-700', kind: 'ui', where: 'focus outline on a teal panel' },
  { fg: 'white', bg: 'brand-950', kind: 'ui', where: 'focus outline on the dark parts of the website' },
  { fg: 'brand-700', bg: 'warning-50', kind: 'ui', where: 'focus outline in the warning banners (SubscriptionBanner, VerificationBanner)' },
  { fg: 'brand-700', bg: 'brand-50', kind: 'ui', where: 'focus outline on a brand tint' },
  { fg: 'brand-700', bg: 'slate-200', kind: 'ui', where: 'SegmentedControl: the edge of the thumb on its track' },
  { fg: 'brand-600', bg: 'card', kind: 'ui', where: 'focus ring of Input, SelectField, StatTile, and Button (over its white ring-offset)' },
  { fg: 'danger-600', bg: 'card', kind: 'ui', where: 'invalid Input border' },
  { fg: 'success-600', bg: 'card', kind: 'ui', where: 'met-rule tick (NewPasswordField)' },
  // The resting border of every form control, read from the class the controls use (control.ts), not restated.
  { fg: CONTROL_BORDER.replace(/^border-/, ''), bg: 'card', kind: 'ui', where: 'form control border (Input, SelectField, raw textareas and selects)' },
  { fg: CONTROL_BORDER.replace(/^border-/, ''), bg: 'surface', kind: 'ui', where: 'form control border on the page background' },
];

/** A pair with its colours resolved: `fgHex` is the colour as seen (an alpha already composited over the background). */
interface Row extends Pair { theme: ThemeName; fgHex: string; bgHex: string; ratio: number; required: number }

const rows: Row[] = (['light', 'dark'] as const).flatMap((theme) => PAIRS.map((pair) => {
  const bgHex = token(theme, pair.bg, 'fill');
  const fg = token(theme, pair.fg, 'base');
  const fgHex = pair.fgAlpha === undefined ? fg : over(fg, pair.fgAlpha, bgHex);
  return { ...pair, theme, fgHex, bgHex, ratio: contrast(fgHex, bgHex), required: pair.kind === 'text' ? TEXT : UI };
}));

function table(): string {
  const name = (p: Pair) => (p.fgAlpha === undefined ? p.fg : `${p.fg}/${Math.round(p.fgAlpha * 100)}`);
  const lines = [
    '| Theme | Foreground | Background | Kind | Ratio | Needs | Where |',
    '| --- | --- | --- | --- | --: | --: | --- |',
    ...rows.map((r) => `| ${r.theme} | ${name(r)} (${r.fgHex}) | ${r.bg} (${r.bgHex}) | ${r.kind} | ${r.ratio.toFixed(2)}:1 | ${r.required}:1 | ${r.where} |`),
  ];
  return `${lines.join('\n')}\n`;
}

describe('token contrast (WCAG 2.x)', () => {
  it('computes the ratio as WCAG defines it', () => {
    // The two fixed points of the formula, and one published pair (black on white is 21, white on #767676 is 4.54).
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#ffffff')).toBe(1);
    expect(contrast('#ffffff', '#767676')).toBeCloseTo(4.54, 2);
  });

  it.each(rows.map((r) => [`${r.theme}: ${r.fgAlpha === undefined ? r.fg : `${r.fg}/${r.fgAlpha * 100}`} on ${r.bg} (${r.kind}, ${r.where})`, r] as const))(
    '%s',
    (_label, row) => {
      expect(row.ratio).toBeGreaterThanOrEqual(row.required);
    },
  );

  // brand-600 is 3.74:1 on white: enough for a focus ring (ui), short of 4.5:1 for text. A link that turns brand-600
  // on hover would drop below AA while the pointer is on it, so the hover colour is brand-800 (judged above).
  it('no text turns brand-600 on hover', () => {
    const src = fileURLToPath(new URL('../..', import.meta.url));
    const needle = ['hover', 'text-brand-600'].join(':');
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
    const offenders = walk(src).filter((file) => readFileSync(file, 'utf8').includes(needle)).map((file) => file.slice(src.length).replace(/\\/g, '/'));
    expect(offenders).toEqual([]);
  });

  // M17c final fix 0: `transition` animates a filled Button's background between its disabled, resting and hover
  // colours, and the white label is read (and axe may scan it) on every colour on the way. CI caught signup's submit
  // mid-way from a pale disabled grey to brand-700, below 4.5:1. The colours are read from Button.tsx's own classes, so a
  // new disabled or hover colour is judged here without editing this test.
  it('a filled Button keeps 4.5:1 with white on every colour of its transitions', () => {
    const source = readFileSync(fileURLToPath(new URL('./Button.tsx', import.meta.url)), 'utf8');
    const filled = [...source.matchAll(/'bg-([a-z]+-\d+) text-white hover:bg-([a-z]+-\d+) disabled:bg-([a-z]+-\d+)'/g)].map((m) => ({
      rest: m[1]!,
      hover: m[2]!,
      disabled: m[3]!,
    }));
    expect(filled.length).toBe(2); // primary and danger
    const below: string[] = [];
    for (const theme of ['light', 'dark'] as const) for (const { rest, hover, disabled } of filled) {
      for (const [from, to] of [[disabled, rest], [rest, hover], [disabled, hover]] as const) {
        for (let step = 0; step <= 20; step += 1) {
          // sRGB interpolation, as a browser transitions a legacy colour.
          const mid = over(token(theme, to, 'fill'), step / 20, token(theme, from, 'fill'));
          const ratio = contrast('#ffffff', mid);
          if (ratio < TEXT) below.push(`${theme}: white on ${from} -> ${to} at ${step * 5}%: ${ratio.toFixed(2)}:1`);
        }
      }
    }
    expect(below).toEqual([]);
  });

  it('matches the recorded table', async () => {
    await expect(table()).toMatchFileSnapshot('./__snapshots__/contrast-table.md');
  });
});
