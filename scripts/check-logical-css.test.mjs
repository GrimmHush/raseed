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
  const src = '<div style={{ color: "var(--left-x)" }} className="space-x-4 rounded-lg border-red-500 rounded-s border-s">x</div>\n.a { --left-x: 1; --right-y: 2 }';
  assert.deepEqual(findPhysicalUtilities('a.tsx', src), []);
});
