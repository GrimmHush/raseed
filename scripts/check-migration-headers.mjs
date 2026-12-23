#!/usr/bin/env node
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// M16 Task 13 (Ruling M16-m): migrations are forward-only, so every NEW migration says, in its first line, how a
// bad one is undone or fixed forward. Older migrations are exempt: the cut-off is the folder timestamp of the M16
// carry-over migration (the first one that carries the header).
export const CUTOFF = '20261215180000';
const MIGRATIONS_DIR = 'apps/api/prisma/migrations';
// M28 (checklist 20): from here on, a migration that may lock or rewrite a large table for long says why that is all
// right, on a line of its own: `-- Large table: <reason>` (docs/OPERATIONS.md section 4).
export const LARGE_TABLE_CUTOFF = '20261224120000';
const LARGE_TABLES = ['movements', 'audit_logs', 'sync_commands', 'ledger_checkpoints', 'item_balances', 'payment_events'];
const LARGE_TABLE_NOTE = /^--[ \t]*Large table:[ \t]*\S/im;
const TABLE = `(?:"?public"?\\.)?"?(${LARGE_TABLES.join('|')})"?(?![\\w"])`;
const SLOW = [
  [new RegExp(`\\bCREATE\\s+(?:UNIQUE\\s+)?INDEX(?!\\s+CONCURRENTLY\\b)\\s[^;]*?\\bON\\s+(?:ONLY\\s+)?${TABLE}`, 'gi'), 'a plain CREATE INDEX blocks writes'],
  [new RegExp(`\\bUPDATE\\s+(?:ONLY\\s+)?${TABLE}[^;]*?\\bSET\\b`, 'gi'), 'an UPDATE of the whole table in one transaction'],
  [new RegExp(`\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${TABLE}[^;]*?\\b(?:ALTER\\s+(?:COLUMN\\s+)?\\S+\\s+(?:SET\\s+DATA\\s+)?TYPE\\s|SET\\s+NOT\\s+NULL|GENERATED\\s+ALWAYS\\s+AS\\s*\\([^;]*STORED|DEFAULT\\s+(?:gen_random_uuid|random|clock_timestamp)\\b)`, 'gi'), 'an ALTER TABLE that rewrites or scans the table'],
  [new RegExp(`\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${TABLE}(?![^;]*\\bNOT\\s+VALID\\b)[^;]*?\\bADD\\s+(?:CONSTRAINT\\s+\\S+\\s+)?(?:CHECK|FOREIGN\\s+KEY|UNIQUE|PRIMARY\\s+KEY)\\b`, 'gi'), 'a constraint checked against every row (add it NOT VALID, then VALIDATE)'],
  [new RegExp(`\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${TABLE}[^;]*?\\bADD\\s+COLUMN\\b[^;,]*?\\b(?:UNIQUE|REFERENCES|CHECK|(?:BIG|SMALL)?SERIAL|IDENTITY)\\b`, 'gi'), 'a new column that builds an index, checks or rewrites the table'],
  [new RegExp(`\\bDELETE\\s+FROM\\s+(?:ONLY\\s+)?${TABLE}`, 'gi'), 'a DELETE in one transaction'],
];

const HEADER = /^-- Rollback:[ \t]*\S/;

// Returns a problem string, or null when the migration is fine or exempt.
export function checkMigration(name, sql) {
  const stamp = /^(\d{14})_/.exec(name)?.[1];
  if (!stamp || stamp < CUTOFF) return null;
  const first = sql.replace(/^\uFEFF/, '').split(/\r?\n/).find((l) => l.trim() !== '');
  if (first !== undefined && HEADER.test(first)) return null;
  return `${name}: the first line must be "-- Rollback: <how to undo or fix forward>" (docs/runbooks/rollback.md)`;
}

/** The slow statements on large tables in a migration that does not say why; empty when it is fine or exempt. */
export function checkLargeTables(name, sql) {
  const stamp = /^(\d{14})_/.exec(name)?.[1];
  if (!stamp || stamp < LARGE_TABLE_CUTOFF || LARGE_TABLE_NOTE.test(sql)) return [];
  const code = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  return SLOW.flatMap(([re, why]) => [...code.matchAll(re)].map((m) => `${name}: ${m[1].toLowerCase()}: ${why}`));
}

export async function checkDir(dir) {
  const problems = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries.filter((x) => x.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    let sql;
    try {
      sql = await readFile(join(dir, e.name, 'migration.sql'), 'utf8');
    } catch (err) {
      // A folder without migration.sql is not a migration; any other failure (permissions, a directory) is real.
      if (err?.code === 'ENOENT') continue;
      throw err;
    }
    const p = checkMigration(e.name, sql);
    if (p) problems.push(p);
    problems.push(...checkLargeTables(e.name, sql));
  }
  return problems;
}

async function main() {
  const problems = await checkDir(MIGRATIONS_DIR);
  if (problems.length === 0) {
    console.log('migration-headers: ok');
    return;
  }
  console.error(`Migrations from ${CUTOFF} on need a "-- Rollback:" first line (Ruling M16-m), and from ${LARGE_TABLE_CUTOFF} on`);
  console.error('a "-- Large table: <reason>" line when a statement may hold a large table for long (docs/OPERATIONS.md section 4).');
  for (const p of problems) console.error(`  ${p}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
