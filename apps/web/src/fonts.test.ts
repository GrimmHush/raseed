// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule } from 'postcss';
import { describe, expect, it } from 'vitest';
import config from '../tailwind.config';

/**
 * The font faces in index.css (M22 Task 13, D-190): hand-written @font-face rules limited by unicode-range, so the
 * Arabic face is only fetched when Arabic text is rendered, plus Arial-based fallback faces with metric overrides so
 * the swap to Plex does not shift the layout. Both woff2 files stay precached (D-190); unicode-range governs rendering.
 */
const cssPath = fileURLToPath(new URL('./index.css', import.meta.url));
const css = readFileSync(cssPath, 'utf8');
const root = postcss.parse(css, { from: cssPath });

const faces = new Map<string, AtRule[]>();
root.walkAtRules('font-face', (rule) => {
  const family = decl(rule, 'font-family').replace(/['"]/g, '');
  faces.set(family, [...(faces.get(family) ?? []), rule]);
});

function decl(rule: AtRule, prop: string): string {
  let value = '';
  rule.walkDecls(prop, (d) => {
    value = d.value;
  });
  return value;
}

function range(pkg: string, subset: string): string {
  const path = fileURLToPath(new URL(`../node_modules/@fontsource/${pkg}/unicode.json`, import.meta.url));
  return (JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>)[subset] ?? '';
}

const LATIN = range('ibm-plex-sans', 'latin');
const ARABIC = range('ibm-plex-sans-arabic', 'arabic');

describe('font faces', () => {
  it.each([
    ['IBM Plex Sans', LATIN],
    ['IBM Plex Sans Arabic', ARABIC],
  ])('declares the two %s faces with font-display swap and a unicode-range', (family, expected) => {
    expect(expected).not.toBe('');
    const rules = faces.get(family) ?? [];
    expect(rules.map((r) => decl(r, 'font-weight')).sort()).toEqual(['400', '600']);
    for (const rule of rules) {
      expect(decl(rule, 'font-display')).toBe('swap');
      expect(decl(rule, 'font-style')).toBe('normal');
      expect(decl(rule, 'unicode-range')).toBe(expected);
      expect(decl(rule, 'src')).toMatch(/^url\('[^']*\.woff2'\) format\('woff2'\)$/);
    }
  });

  it('imports no fontsource stylesheet', () => {
    const imports: string[] = [];
    root.walkAtRules('import', (rule) => {
      imports.push(rule.params);
    });
    expect(imports.filter((p) => p.includes('fontsource'))).toEqual([]);
  });

  it('limits each fallback face to its script', () => {
    for (const [family, expected] of [
      ['IBM Plex Sans Fallback', LATIN],
      ['IBM Plex Sans Arabic Fallback', ARABIC],
    ] as const) {
      const rules = faces.get(family) ?? [];
      expect(rules).toHaveLength(2);
      for (const rule of rules) expect(decl(rule, 'unicode-range')).toBe(expected);
    }
  });

  it('the fallback faces carry the metric overrides', () => {
    const expected: Record<string, string[][]> = {
      'IBM Plex Sans Fallback': [
        ['400', '101.04%', '101.44%', '27.22%'],
        ['600', '97.48%', '105.15%', '28.21%'],
      ],
      'IBM Plex Sans Arabic Fallback': [
        ['400', '115.84%', '93.66%', '35.82%'],
        ['600', '122.22%', '88.77%', '33.95%'],
      ],
    };
    for (const [family, rows] of Object.entries(expected)) {
      const rules = faces.get(family) ?? [];
      const got = rules
        .map((r) => [
          decl(r, 'font-weight'),
          decl(r, 'size-adjust'),
          decl(r, 'ascent-override'),
          decl(r, 'descent-override'),
          decl(r, 'line-gap-override'),
        ])
        .sort((a, b) => Number(a[0]) - Number(b[0]));
      expect(got).toEqual(rows.map((r) => [...r, '0%']));
    }
  });

  it('the fallback faces use local Arial, regular and bold', () => {
    for (const family of ['IBM Plex Sans Fallback', 'IBM Plex Sans Arabic Fallback']) {
      const srcs = Object.fromEntries((faces.get(family) ?? []).map((r) => [decl(r, 'font-weight'), decl(r, 'src')]));
      expect(srcs['400']).toBe("local('Arial'), local('ArialMT')");
      expect(srcs['600']).toBe("local('Arial Bold'), local('Arial-BoldMT')");
    }
  });

  it('the sans stack puts the fallbacks before system-ui', () => {
    const sans = (config.theme?.extend as { fontFamily: { sans: string[] } }).fontFamily.sans;
    expect(sans).toEqual([
      '"IBM Plex Sans"',
      '"IBM Plex Sans Arabic"',
      '"IBM Plex Sans Fallback"',
      '"IBM Plex Sans Arabic Fallback"',
      'system-ui',
      'sans-serif',
    ]);
  });
});
