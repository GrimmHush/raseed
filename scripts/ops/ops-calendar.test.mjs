import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fold, parseCalendar, RRULES, toIcs } from './ops-calendar.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOC = readFileSync(join(root, 'docs', 'operations-calendar.md'), 'utf8');

const HEAD = '| id | cadence | first | what | runbook | log |\n|---|---|---|---|---|---|\n';
const fixture = (...rows) => `# x\n\n${HEAD}${rows.join('\n')}\n`;
const row = (id, cadence, first = '2027-01-04') => `| ${id} | ${cadence} | ${first} | Do ${id} | runbooks/${id}.md | the log |`;

const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 Sunday .. 6 Saturday

test('the real doc parses, with at least one row per checklist-24 section', () => {
  const rows = parseCalendar(DOC);
  for (const cadence of ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']) {
    assert.ok(rows.some((r) => r.cadence === cadence), `no ${cadence} row in docs/operations-calendar.md`);
  }
});

test('every row of the real doc names a runbook that exists', () => {
  for (const r of parseCalendar(DOC)) assert.ok(existsSync(join(root, r.runbook)), `${r.id}: ${r.runbook} does not exist`);
});

test('every real first date is an occurrence of its own rule (weekly on a Monday, monthly on the first weekday)', () => {
  for (const r of parseCalendar(DOC)) {
    if (r.cadence === 'weekly') assert.equal(weekday(r.first), 1, `${r.id}: ${r.first} is not a Monday`);
    if (r.cadence === 'monthly') {
      const day = Number(r.first.slice(8));
      const wd = weekday(r.first);
      assert.ok(wd >= 1 && wd <= 5, `${r.id}: ${r.first} is not a weekday`);
      for (let d = 1; d < day; d += 1) {
        const earlier = `${r.first.slice(0, 8)}${String(d).padStart(2, '0')}`;
        const w = weekday(earlier);
        assert.ok(w === 0 || w === 6, `${r.id}: ${earlier} is an earlier weekday in that month`);
      }
    }
  }
});

test('toIcs over the real doc: one VEVENT per row, unique stable UIDs, CRLF only', () => {
  const rows = parseCalendar(DOC);
  const ics = toIcs(rows);
  assert.equal(ics.match(/^BEGIN:VEVENT$/gm)?.length, rows.length);
  assert.equal(ics.match(/^END:VEVENT$/gm)?.length, rows.length);
  const uids = [...ics.matchAll(/^UID:(.*)\r$/gm)].map((m) => m[1]);
  assert.equal(uids.length, rows.length);
  assert.equal(new Set(uids).size, rows.length);
  assert.deepEqual(uids, rows.map((r) => `raseed-ops-${r.id}@raseedstock.com`));
  assert.ok(ics.endsWith('\r\n'));
  assert.equal(ics.replace(/\r\n/g, '').includes('\n'), false, 'a bare LF');
  assert.equal(ics.replace(/\r\n/g, '').includes('\r'), false, 'a bare CR');
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `longer than 75 octets: ${line}`);
  assert.equal(toIcs(rows), ics, 'the output depends on the doc only');
});

test('each cadence gives its RRULE; once gives none', () => {
  const expected = {
    daily: 'FREQ=DAILY',
    weekly: 'FREQ=WEEKLY;BYDAY=MO',
    monthly: 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1',
    quarterly: 'FREQ=MONTHLY;INTERVAL=3',
    yearly: 'FREQ=YEARLY',
  };
  for (const [cadence, rrule] of Object.entries(expected)) {
    const ics = toIcs(parseCalendar(fixture(row(`a-${cadence}`, cadence))));
    assert.deepEqual([...ics.matchAll(/^RRULE:(.*)\r$/gm)].map((m) => m[1]), [rrule], cadence);
    assert.equal(RRULES[cadence], rrule);
  }
  const once = toIcs(parseCalendar(fixture(row('a-once', 'once', '2027-11-01'))));
  assert.doesNotMatch(once, /RRULE/);
  assert.match(once, /^DTSTART;VALUE=DATE:20271101\r$/m);
  assert.match(once, /^DTEND;VALUE=DATE:20271102\r$/m);
});

test('the description carries the runbook and the log, escaped', () => {
  const ics = toIcs(parseCalendar(fixture('| x | yearly | 2027-01-04 | Re-read, then sign | runbooks/x.md | the log; a note, here |')));
  const unfolded = ics.replace(/\r\n /g, '');
  assert.match(unfolded, /^DESCRIPTION:Runbook: runbooks\/x\.md\\nLog: the log\\; a note\\, here\\n/m);
  assert.match(unfolded, /^SUMMARY:Raseed: Re-read\\, then sign\r$/m);
});

test('a malformed row throws instead of being skipped', () => {
  assert.throws(() => parseCalendar(fixture(row('a', 'fortnightly'))), /cadence/);
  assert.throws(() => parseCalendar(fixture(row('a', 'weekly', '2027-02-30'))), /first/);
  assert.throws(() => parseCalendar(fixture('| a | weekly | 2027-01-04 | Do a | runbooks/a.md |')), /cells/);
  assert.throws(() => parseCalendar(fixture('| a | weekly | 2027-01-04 | Do a | see the runbook | log |')), /runbook/);
  assert.throws(() => parseCalendar(fixture(row('a', 'weekly'), row('a', 'daily'))), /twice/);
  assert.throws(() => parseCalendar(fixture('| a | weekly | 2027-01-04 |  | runbooks/a.md | log |')), /what/);
  // another table is not a calendar table
  assert.deepEqual(parseCalendar('| a | b |\n|---|---|\n| 1 | 2 |\n'), []);
});

test('fold keeps lines at 75 octets and never splits a UTF-8 character', () => {
  const long = `SUMMARY:${'é'.repeat(60)}`;
  const folded = fold(long);
  for (const l of folded.split('\r\n')) assert.ok(Buffer.byteLength(l, 'utf8') <= 75);
  assert.equal(folded.replace(/\r\n /g, ''), long);
});
