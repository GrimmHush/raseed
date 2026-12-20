import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSubject, render } from './release-notes.mjs';

test('parseSubject reads type, scope, breaking and text', () => {
  assert.deepEqual(parseSubject('feat(search): x'), { type: 'feat', scope: 'search', breaking: false, text: 'x' });
  assert.deepEqual(parseSubject('fix: y'), { type: 'fix', scope: null, breaking: false, text: 'y' });
  assert.deepEqual(parseSubject('feat(api)!: z'), { type: 'feat', scope: 'api', breaking: true, text: 'z' });
  assert.deepEqual(parseSubject('docs(release): r'), { type: 'docs', scope: 'release', breaking: false, text: 'r' });
  assert.equal(parseSubject('Merge M22: forms'), null);
});

test('render groups in order, drops docs and test, keeps breaking and unparsed apart', () => {
  const c = (subject) => ({ hash: 'h', subject });
  const out = render(
    [
      c('chore(ci): j'),
      c('perf(db): i'),
      c('fix: h'),
      c('feat(search): g'),
      c('feat(api)!: f'),
      c('docs(release): e'),
      c('test(x): d'),
      c('Merge M22: forms'),
      c('refactor: b'),
    ],
    'a to b',
  );
  assert.equal(
    out,
    [
      '## a to b',
      '',
      '### Breaking',
      '- api: f',
      '',
      '### Features',
      '- search: g',
      '',
      '### Fixes',
      '- h',
      '',
      '### Performance',
      '- db: i',
      '',
      '### Other changes',
      '- ci: j',
      '- b',
      '',
      '### Unlabelled',
      '- Merge M22: forms',
      '',
    ].join('\n'),
  );
});

test('render with nothing user-facing says so', () => {
  assert.equal(render([], 't'), '## t\n\nNo user-facing commits.\n');
  assert.equal(render([{ hash: 'h', subject: 'docs: x' }], 't'), '## t\n\nNo user-facing commits.\n');
});
