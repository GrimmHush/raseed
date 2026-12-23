import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkLargeTables, checkMigration, checkDir, CUTOFF, LARGE_TABLE_CUTOFF } from './check-migration-headers.mjs';

const WITH = '-- Rollback: forward-fix only; a new migration drops the column.\nALTER TABLE t ADD COLUMN c int;\n';
const WITHOUT = 'ALTER TABLE t ADD COLUMN c int;\n';

test('a migration at the cut-off without the header fails', () => {
  assert.match(checkMigration(`${CUTOFF}_x`, WITHOUT), /Rollback/);
});

test('a migration after the cut-off with the header passes', () => {
  assert.equal(checkMigration('20270101000000_x', WITH), null);
});

test('a migration before the cut-off is exempt without the header', () => {
  assert.equal(checkMigration('20261215170000_m15_edit_versions', WITHOUT), null);
});

test('the header must be the first line and carry text', () => {
  assert.ok(checkMigration('20270101000000_x', `-- other\n${WITH}`));
  assert.ok(checkMigration('20270101000000_x', '-- Rollback:\nSELECT 1;\n'));
  assert.ok(checkMigration('20270101000000_x', ''));
});

test('CRLF files, a BOM and leading blank lines are accepted', () => {
  assert.equal(checkMigration('20270101000000_x', `\uFEFF\r\n${WITH.replace(/\n/g, '\r\n')}`), null);
});

test('checkDir reports only the offending new migration', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mig-'));
  try {
    const put = async (name, sql) => {
      await mkdir(join(dir, name));
      await writeFile(join(dir, name, 'migration.sql'), sql);
    };
    await put('20260101000000_old', WITHOUT);
    await put('20270101000000_good', WITH);
    await put('20270102000000_bad', WITHOUT);
    await writeFile(join(dir, 'migration_lock.toml'), 'provider = "postgresql"\n');
    const problems = await checkDir(dir);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /20270102000000_bad/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a folder without migration.sql is skipped, any other read error is thrown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mig-'));
  try {
    await mkdir(join(dir, '20270101000000_empty'));
    assert.deepEqual(await checkDir(dir), []);
    // migration.sql that is a directory: readFile fails with EISDIR, which must not be swallowed.
    await mkdir(join(dir, '20270102000000_broken', 'migration.sql'), { recursive: true });
    await assert.rejects(checkDir(dir), (e) => e.code === 'EISDIR');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the repository migrations all pass', async () => {
  assert.deepEqual(await checkDir('apps/api/prisma/migrations'), []);
});

const NEW = '20270101000000_x';

test('large tables: an index, an update, a rewrite or a checked constraint needs its reason', () => {
  for (const sql of [
    'CREATE INDEX "m_x" ON "movements"("companyId");',
    'CREATE UNIQUE INDEX m_x ON public.audit_logs (id);',
    'UPDATE movements SET "docNo" = NULL;',
    'UPDATE "movements" m\nSET "docNo" = NULL WHERE true;',
    'ALTER TABLE "movements" ALTER COLUMN "qty" TYPE numeric(20,4);',
    'ALTER TABLE "sync_commands" ALTER COLUMN "x" SET NOT NULL;',
    'ALTER TABLE "movements" ADD COLUMN "k" uuid DEFAULT gen_random_uuid();',
    'ALTER TABLE "movements" ADD CONSTRAINT "c" CHECK (qty > 0);',
    'ALTER TABLE movements ADD COLUMN x text UNIQUE;',
    'ALTER TABLE movements ADD COLUMN "u" uuid REFERENCES users(id);',
    'ALTER TABLE movements ADD COLUMN x bigserial;',
    'DELETE FROM "movements" WHERE qty = 0;',
  ]) {
    assert.equal(checkLargeTables(NEW, sql).length, 1, sql);
    assert.deepEqual(checkLargeTables(NEW, `-- Large table: 2,000 rows today\n${sql}`), [], sql);
    assert.deepEqual(checkLargeTables('20261224110000_old', sql), [], 'exempt');
  }
  assert.ok(LARGE_TABLE_CUTOFF > CUTOFF);
});

test('large tables: what does not hold the table passes', () => {
  for (const sql of [
    'CREATE INDEX CONCURRENTLY "m_x" ON "movements"("companyId");',
    'CREATE INDEX  CONCURRENTLY m_x ON movements(a);',
    'ALTER TABLE movements ADD CONSTRAINT c CHECK (type IN (1)) NOT VALID;',
    'CREATE INDEX "i_x" ON "items"("companyId");',
    'CREATE INDEX "p_x" ON "movements_archive"("id");',
    'ALTER TABLE "movements" ADD COLUMN "note" text;',
    'ALTER TABLE "movements" ADD CONSTRAINT "c" CHECK (qty > 0) NOT VALID;',
    'CREATE TRIGGER t BEFORE UPDATE ON movements FOR EACH ROW EXECUTE FUNCTION f();',
    '-- UPDATE movements SET x = 1;\nSELECT 1;',
  ]) assert.deepEqual(checkLargeTables(NEW, sql), [], sql);
});
