#!/usr/bin/env node
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// M16 Task 13 (Ruling M16-m): migrations are forward-only, so every NEW migration says, in its first line, how a
// bad one is undone or fixed forward. Older migrations are exempt: the cut-off is the folder timestamp of the M16
// carry-over migration (the first one that carries the header).
export const CUTOFF = '20261215180000';
const MIGRATIONS_DIR = 'apps/api/prisma/migrations';
const HEADER = /^-- Rollback:[ \t]*\S/;

// Returns a problem string, or null when the migration is fine or exempt.
export function checkMigration(name, sql) {
  const stamp = /^(\d{14})_/.exec(name)?.[1];
  if (!stamp || stamp < CUTOFF) return null;
  const first = sql.replace(/^\uFEFF/, '').split(/\r?\n/).find((l) => l.trim() !== '');
  if (first !== undefined && HEADER.test(first)) return null;
  return `${name}: the first line must be "-- Rollback: <how to undo or fix forward>" (docs/runbooks/rollback.md)`;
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
  }
  return problems;
}

async function main() {
  const problems = await checkDir(MIGRATIONS_DIR);
  if (problems.length === 0) {
    console.log('migration-headers: ok');
    return;
  }
  console.error(`Migrations from ${CUTOFF} on need a "-- Rollback:" first line (Ruling M16-m).`);
  for (const p of problems) console.error(`  ${p}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
