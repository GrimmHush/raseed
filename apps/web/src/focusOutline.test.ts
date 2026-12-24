// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule, type Root } from 'postcss';
import tailwindcss from 'tailwindcss';
import { beforeAll, describe, expect, it } from 'vitest';
import config from '../tailwind.config';

/**
 * The global keyboard focus outline (index.css), compiled the way the build compiles it. The outline is drawn
 * outside the control (offset 2px), so on a dark surface the teal brand-700 outline would sit on the surface itself
 * and all but vanish: there it must be white (WCAG 1.4.11, 2.4.7). jsdom cannot compute styles from a stylesheet, so
 * this reads the compiled rules instead.
 */
const cssPath = fileURLToPath(new URL('./index.css', import.meta.url));
const webRoot = fileURLToPath(new URL('..', import.meta.url));

let compiled: Root;

beforeAll(async () => {
  const content = (config.content as string[]).map((glob) => `${webRoot}${glob.replace(/^\.\//, '')}`);
  compiled = (await postcss([tailwindcss({ ...config, content })]).process(readFileSync(cssPath, 'utf8'), { from: cssPath })).root;
}, 30_000);

/**
 * Each compiled rule that lists `selector` (alone or in a selector list): its declarations as `prop:value` strings and
 * the media query it sits in ('' at the top level).
 */
function rulesFor(selector: string): { media: string; decls: string[] }[] {
  const found: { media: string; decls: string[] }[] = [];
  compiled.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    const media = rule.parent?.type === 'atrule' ? (rule.parent as AtRule).params : '';
    found.push({ media, decls: rule.nodes.filter((n) => n.type === 'decl').map((d) => `${d.prop}:${d.value}`) });
  });
  return found;
}

describe('focus outline', () => {
  it('is a 2px teal outline, offset 2px, everywhere by default', () => {
    expect(rulesFor(':focus-visible')).toContainEqual({ media: '', decls: ['outline:2px solid #0f766e', 'outline-offset:2px'] });
  });

  it.each([
    ['the dark frame (sidebar, drawer, website)', '.bg-brand-950 :focus-visible'],
    ['a teal panel (item card figure, website)', '.bg-brand-700 :focus-visible'],
    ['the red grace and read-only subscription banner (bg-danger-700)', '.bg-danger-700 :focus-visible'],
  ])('is white on %s', (_surface, selector) => {
    expect(rulesFor(selector)).toContainEqual({ media: '', decls: ['outline-color:#fff'] });
  });

  it('is white on the auth panel only from lg up, where the panel is dark', () => {
    // Only inside that media query: below lg the panel is white, where a white outline would vanish.
    expect(rulesFor('.lg\\:bg-brand-950 :focus-visible')).toEqual([{ media: '(min-width: 1024px)', decls: ['outline-color:#fff'] }]);
  });
});
