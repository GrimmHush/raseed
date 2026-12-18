#!/usr/bin/env node
// M19 T6 (R6, ruling M19-g, D-185): the operations calendar as an iCalendar file.
//
// docs/operations-calendar.md is the source: every row of a table whose header is exactly
//   | id | cadence | first | what | runbook | log |
// is one recurring (or one-off) reminder. This script turns those rows into out/operations-calendar.ics (git-ignored:
// iCalendar needs CRLF, which a committed file would churn on Windows). The owner imports the file once into a calendar
// of its own; after the doc changes, they re-run this and import again (docs/operations-calendar.md says how).
//
//   pnpm ops:calendar            # writes out/operations-calendar.ics
//   node scripts/ops/ops-calendar.mjs --help
//
// No dependency. scripts/ops/ops-calendar.test.mjs parses the real doc and pins one event per row, stable UIDs and CRLF.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CADENCES = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly', 'once'];

/** The RRULE of each cadence; `once` has none. Monthly is the first working day (Monday to Friday) of the month. */
export const RRULES = {
  daily: 'FREQ=DAILY',
  weekly: 'FREQ=WEEKLY;BYDAY=MO',
  monthly: 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1',
  quarterly: 'FREQ=MONTHLY;INTERVAL=3',
  yearly: 'FREQ=YEARLY',
  once: null,
};

const HEADER = ['id', 'cadence', 'first', 'what', 'runbook', 'log'];

const cells = (line) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

const unquote = (s) => s.replace(/^`(.*)`$/, '$1');

function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * The calendar rows of the doc. A table counts when its header row is exactly the six columns above; every row of it
 * must be complete and valid, or this throws (a skipped row would be a lost reminder). Other tables are ignored.
 * @param {string} markdown
 * @returns {{ id: string, cadence: string, first: string, title: string, runbook: string, log: string }[]}
 */
export function parseCalendar(markdown) {
  const lines = markdown.split(/\r?\n/);
  const rows = [];
  const ids = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].trim().startsWith('|')) continue;
    const head = cells(lines[i]);
    if (head.join('|') !== HEADER.join('|')) continue;
    i += 1; // the separator row
    if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i] ?? '')) throw new Error(`calendar table at line ${i}: no separator row`);
    for (i += 1; i < lines.length && lines[i].trim().startsWith('|'); i += 1) {
      const where = `calendar row at line ${i + 1}`;
      const c = cells(lines[i]);
      if (c.length !== HEADER.length) throw new Error(`${where}: ${c.length} cells, expected ${HEADER.length}`);
      const [id, cadence, first, title, runbook, log] = [unquote(c[0]), c[1], c[2], c[3], unquote(c[4]), c[5]];
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`${where}: id '${id}' is not lowercase-dashed`);
      if (ids.has(id)) throw new Error(`${where}: id '${id}' is used twice`);
      if (!CADENCES.includes(cadence)) throw new Error(`${where}: cadence '${cadence}' is not one of ${CADENCES.join(', ')}`);
      if (!validDate(first)) throw new Error(`${where}: first '${first}' is not a YYYY-MM-DD date`);
      if (!title) throw new Error(`${where}: empty 'what'`);
      if (!/^[A-Za-z0-9_./-]+\.md$/.test(runbook)) throw new Error(`${where}: runbook '${runbook}' is not one .md path`);
      if (!log) throw new Error(`${where}: empty 'log'`);
      ids.add(id);
      rows.push({ id, cadence, first, title, runbook, log });
    }
  }
  return rows;
}

/** RFC 5545 TEXT escaping: backslash, semicolon, comma and newline. */
export function escapeText(s) {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Folds a content line at 75 octets (RFC 5545 3.1), never inside a UTF-8 character. */
export function fold(line) {
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8');
    const limit = out.length === 0 ? 75 : 74; // a continuation line starts with one space
    if (bytes + n > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.map((l, i) => (i === 0 ? l : ` ${l}`)).join('\r\n');
}

const compact = (date) => date.replace(/-/g, '');

function nextDay(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return compact(d.toISOString().slice(0, 10));
}

/** Strips the markdown a calendar app would show raw (backticks, bold). */
const plain = (s) => s.replace(/`/g, '').replace(/\*\*/g, '');

/**
 * The iCalendar text: one all-day VEVENT per row, CRLF line endings. Each UID is fixed by the row's id, so a
 * re-import updates the event instead of adding one (in apps that honour UIDs). DTSTAMP is the row's first day, so
 * the output depends on the doc only.
 */
export function toIcs(rows) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Raseed//Operations calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Raseed operations',
  ];
  for (const r of rows) {
    const rrule = RRULES[r.cadence];
    lines.push(
      'BEGIN:VEVENT',
      `UID:raseed-ops-${r.id}@raseedstock.com`,
      `DTSTAMP:${compact(r.first)}T000000Z`,
      `DTSTART;VALUE=DATE:${compact(r.first)}`,
      `DTEND;VALUE=DATE:${nextDay(r.first)}`,
      ...(rrule ? [`RRULE:${rrule}`] : []),
      `SUMMARY:${escapeText(`Raseed: ${plain(r.title)}`)}`,
      `DESCRIPTION:${escapeText(`Runbook: ${r.runbook}\nLog: ${plain(r.log)}\nCadence: ${r.cadence} (docs/operations-calendar.md, id ${r.id})`)}`,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(`Raseed: ${plain(r.title)}`)}`,
      'TRIGGER:PT9H',
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

const HELP = `Usage: node scripts/ops/ops-calendar.mjs [--out <file>]

Reads docs/operations-calendar.md and writes an iCalendar file (default out/operations-calendar.ics) with one event
per calendar row. Import it into a calendar of its own; after the doc changes, re-run and import again.`;

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(HELP);
    return;
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const outAt = args.indexOf('--out');
  const out = outAt >= 0 ? args[outAt + 1] : join(root, 'out', 'operations-calendar.ics');
  if (!out) throw new Error('--out needs a file');
  const rows = parseCalendar(await readFile(join(root, 'docs', 'operations-calendar.md'), 'utf8'));
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, toIcs(rows), 'utf8');
  console.error(`ops:calendar: ${rows.length} events written to ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`ops:calendar: ${err.message}`);
    process.exitCode = 1;
  });
}
