import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPhysicalUtilities } from './check-logical-css.mjs';

test('flags physical margin and padding utilities', () => {
  const hits = findPhysicalUtilities('a.tsx', '<div className="ml-4 pr-2">x</div>');
  assert.deepEqual(hits.map((h) => h.utility).sort(), ['ml-4', 'pr-2']);
});

test('flags physical text alignment', () => {
  const hits = findPhysicalUtilities('a.tsx', '<p className="text-left">x</p>');
  assert.equal(hits[0].utility, 'text-left');
});

test('accepts logical equivalents', () => {
  const src = '<div className="ms-4 pe-2 text-start start-0 end-2">x</div>';
    assert.deepEqual(findPhysicalUtilities('a.tsx', src), []);
});

test('ignores words that merely contain a physical prefix', () => {
  const src = '<div className="small-gap normal-case" data-x="html-right-pane">x</div>';
  assert.deepEqual(findPhysicalUtilities('a.tsx', src), []);
});

test('respects an explicit opt-out comment', () => {
  const src = '<div className="ml-4">x</div> {/* logical-css-ignore: icon is direction-agnostic */}';
  assert.deepEqual(findPhysicalUtilities('a.tsx', src), []);
});

test('reports the line number', () => {
  const hits = findPhysicalUtilities('a.tsx', 'line one\nline two\n<i className="mr-1" />');
  assert.equal(hits[0].line, 3);
});

test('flags negative-value utilities and reports the leading minus', () => {
  const hits = findPhysicalUtilities('a.tsx', '<div className="-ml-4 -mr-2 -left-2">x</div>');
  assert.deepEqual(hits.map((h) => h.utility), ['-ml-4', '-mr-2', '-left-2']);
});

test('flags bare border and rounded side utilities', () => {
  const hits = findPhysicalUtilities('a.tsx', '<div className="border-l rounded-r rounded-tl">x</div>');
  assert.deepEqual(hits.map((h) => h.utility), ['border-l', 'rounded-r', 'rounded-tl']);
});

test('does not flag custom properties, logical or unrelated utilities', () => {
  const src = '<div style={{ color: "var(--left-x)" }} className="gap-4 rounded-lg border-red-500 rounded-s border-s">x</div>\n.a { --left-x: 1; --right-y: 2 }';
  assert.deepEqual(findPhysicalUtilities('a.tsx', src), []);
});

const names = (src) => findPhysicalUtilities('a.tsx', src).map((h) => h.utility);

test('flags direction-baked Tailwind utilities, including negative translate', () => {
  const src = '<div className="space-x-4 divide-x divide-x-2 translate-x-2 -translate-x-1/2 origin-left origin-top-right object-right scroll-ml-4 scroll-pr-2 bg-gradient-to-r bg-gradient-to-tl">x</div>';
  for (const u of ['space-x-4', 'divide-x', 'divide-x-2', 'translate-x-2', '-translate-x-1/2', 'origin-left', 'origin-top-right', 'object-right', 'scroll-ml-4', 'scroll-pr-2', 'bg-gradient-to-r', 'bg-gradient-to-tl']) {
    assert.ok(names(src).includes(u), `missing ${u}`);
  }
});

test('space-x and divide-x hits recommend gap with flex', () => {
  const hits = findPhysicalUtilities('a.tsx', '<div className="space-x-2 divide-x">x</div>');
  assert.equal(hits.length, 2);
  for (const h of hits) assert.match(h.hint, /gap-\*/);
});

test('flags raw CSS physical properties', () => {
  for (const css of ['margin-left: 4px', 'padding-right:1rem', 'text-align: left', 'float: right', 'left: 0', 'right: 4px', 'border-left: 1px solid red', 'border-top-left-radius: 4px']) {
    assert.ok(names(`.a { ${css} }`).length > 0, css);
  }
});

test('flags camelCase inline style props', () => {
  for (const js of ["marginLeft: 4", "paddingRight: 8", "textAlign: 'left'", "borderLeft: '1px solid'", "borderTopLeftRadius: 4", "left: 0"]) {
    assert.ok(names(`<div style={{ ${js} }} />`).length > 0, js);
  }
});

test('flags a hardcoded dir="ltr" but not dir="rtl" or dirFor', () => {
  assert.deepEqual(names('<div dir="ltr">x</div>'), ['dir="ltr"']);
  assert.deepEqual(names('<html dir="rtl"><p dir={dirFor(l)}>'), []);
});

test('logical properties and logical-css-ignore pass for the new rules', () => {
  assert.deepEqual(names('.a { margin-inline-start: 4px; inset-inline-start: 0; text-align: start }'), []);
  assert.deepEqual(names('<div className="-translate-x-1/2">x</div> {/* logical-css-ignore: centred overlay */}'), []);
});

test('flags motion along X in raw CSS, keyframes and slide utilities, not along Y', () => {
  for (const src of ['transform: translateX(100%)', "from: { transform: 'translate(-50%, 0)' }", 'transform: translate3d(8px, 0, 0)', 'animate-slide-in-right', 'slide-in-from-left-4', 'translate-x-full']) {
    assert.ok(names(src).length > 0, src);
  }
  for (const src of ['transform: translateY(8px)', 'transform: translate(0, 8px)', 'translate3d( 0, 4px, 0)', 'const x = translate(key)', 'motion-safe:animate-pulse', 'translate-y-2', "t('nav.translate')"]) {
    assert.deepEqual(names(src), [], src);
  }
});
