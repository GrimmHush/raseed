import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDoc, handlersByCode, OUT, parseCodes, renderTable } from './error-code-table.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('docs/ERROR-CODES.md is up to date (run `node scripts/error-code-table.mjs` to regenerate it)', async () => {
  const committed = readFileSync(join(ROOT, OUT), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(committed, await buildDoc());
});

test('reads the codes of ERROR_CODES in source order, and nothing outside the block', () => {
  const source = [
    "export const OTHER = { NOT_A_CODE: 'NOT_A_CODE' };",
    'export const ERROR_CODES = {',
    "  NOT_FOUND: 'NOT_FOUND',",
    '  /** A comment. */',
    "  RATE_LIMITED: 'RATE_LIMITED',",
    '} as const;',
  ].join('\n');
  assert.deepEqual(parseCodes(source), ['NOT_FOUND', 'RATE_LIMITED']);
});

test('refuses a code whose value is not its name, and a missing block', () => {
  assert.throws(() => parseCodes("export const ERROR_CODES = {\n  A: 'B',\n} as const;"), /A has the value 'B'/);
  assert.throws(() => parseCodes('export const CODES = {};'), /no "export const ERROR_CODES/);
});

test('lists the files that name a code, and only for that code', () => {
  const handlers = handlersByCode(['SEAT_LIMIT', 'SEAT_LIMIT_X', 'NOT_FOUND'], [
    { file: 'routes/Users.tsx', source: 'if (e.code === ERROR_CODES.SEAT_LIMIT) upgrade();' },
    { file: 'routes/A.tsx', source: "ERROR_CODES.SEAT_LIMIT_X; const s = 'NOT_FOUND';" },
    { file: 'components/Tags.tsx', source: "error={forCode('SEAT_LIMIT')}" },
  ]);
  assert.deepEqual(handlers.get('SEAT_LIMIT'), ['components/Tags.tsx', 'routes/Users.tsx']);
  assert.deepEqual(handlers.get('SEAT_LIMIT_X'), ['routes/A.tsx']);
  // A bare string is not handling: the convention is ERROR_CODES.<code>.
  assert.deepEqual(handlers.get('NOT_FOUND'), []);
});

test('a row has the code, both texts and its handlers; a missing text says what forCode shows instead', () => {
  const doc = renderTable(
    ['SEAT_LIMIT', 'NEW_CODE'],
    { en: { SEAT_LIMIT: 'All seats | in use.', chunkLoad: 'Reload.' }, ar: { SEAT_LIMIT: 'المقاعد مشغولة.', chunkLoad: 'أعد التحميل.' } },
    new Map([['SEAT_LIMIT', ['routes/Users.tsx']], ['NEW_CODE', []]]),
  );
  assert.match(doc, /^\| `SEAT_LIMIT` \| All seats \\\| in use\. \| المقاعد مشغولة\. \| `routes\/Users\.tsx` \|$/m);
  assert.match(doc, /^\| `NEW_CODE` \| \(none: shows INTERNAL's text\) \| \(none: shows INTERNAL's text\) \| \(text only\) \|$/m);
  assert.match(doc, /^\| `chunkLoad` \| Reload\. \| أعد التحميل\. \|$/m);
  assert.match(doc, /^2 codes\.$/m);
});
