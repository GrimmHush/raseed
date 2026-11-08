import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { assertTestDatabase, databaseNameFromUrl } from './assert-test-database.ts';

const testUrl = 'postgresql://raseed_app:x@localhost:5433/raseed_test?schema=public';

async function withHealth(body: unknown, run: (base: string) => Promise<void>): Promise<void> {
  const server = createServer((_req, res) => res.end(JSON.stringify(body)));
  await new Promise<void>((r) => server.listen(0, r));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
  }
}

test('extracts the database name from a connection URL', () => {
  assert.equal(databaseNameFromUrl(testUrl), 'raseed_test');
});

test('refuses a server connected to the dev database', async () => {
  await withHealth({ status: 'ok', db: 'up', database: 'raseed_dev' }, async (base) => {
    await assert.rejects(assertTestDatabase(base, testUrl), /raseed_dev.*not the test database "raseed_test"/);
  });
});

test('refuses a server that does not say which database it uses', async () => {
  await withHealth({ status: 'ok', db: 'up' }, async (base) => {
    await assert.rejects(assertTestDatabase(base, testUrl), /did not report its database/);
  });
});

test('refuses a server that cannot be reached', async () => {
  await assert.rejects(assertTestDatabase('http://127.0.0.1:1', testUrl), /Cannot ask the API/);
});

test('accepts a server on the test database', async () => {
  await withHealth({ status: 'ok', db: 'up', database: 'raseed_test' }, async (base) => {
    await assertTestDatabase(base, testUrl);
  });
});
