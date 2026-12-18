import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatten, localeDiff } from './locale-diff.mjs';

test('an added nested key and a changed value are listed; an unchanged key is not', () => {
  const before = { title: 'قديم', same: 'كما هو', nested: { a: 'أ' } };
  const after = { title: 'جديد', same: 'كما هو', nested: { a: 'أ', b: { c: 'ج' } } };
  const en = { title: 'Title', same: 'Same', nested: { a: 'A', b: { c: 'C' } } };
  assert.deepEqual(localeDiff(before, after, en), [
    { key: 'title', en: 'Title', ar: 'جديد' },
    { key: 'nested.b.c', en: 'C', ar: 'ج' },
  ]);
});

test('a namespace that did not exist at the ref is all new; a key with no English twin has no en', () => {
  assert.deepEqual(localeDiff({}, { a: 'أ' }, {}), [{ key: 'a', ar: 'أ' }]);
});

test('a removed key is not listed, and a key that became an object lists its leaves', () => {
  assert.deepEqual(localeDiff({ gone: 'x', k: 'y' }, { k: { one: 'و' } }), [{ key: 'k.one', ar: 'و' }]);
});

test('flatten joins keys with dots and stringifies non-strings', () => {
  assert.deepEqual(flatten({ a: { b: 'x', n: 2, l: ['p'] } }), { 'a.b': 'x', 'a.n': '2', 'a.l': '["p"]' });
});

test('an Arabic-only plural form reads against the English _other', () => {
  const en = { d_one: '{{count}} day', d_other: '{{count}} days' };
  assert.deepEqual(localeDiff({}, { d_one: 'يوم واحد', d_few: '{{count}} أيام' }, en), [
    { key: 'd_one', en: '{{count}} day', ar: 'يوم واحد' },
    { key: 'd_few', en: '{{count}} days', ar: '{{count}} أيام' },
  ]);
});
