import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService, withUtcSession } from '../src/prisma/prisma.service';
import { createTestApp, type TestApp } from './helpers/app';
import { deleteLedgerFixture, insertLedgerFixture, type LedgerFixture } from './helpers/ledger-fixture';

/**
 * C2 (D-119): the ledger's timestamps are `TIMESTAMP(3)` without time zone, written in the SESSION's zone
 * (`DEFAULT CURRENT_TIMESTAMP`, `now()`) and read back by Prisma as UTC. The API makes its sessions UTC itself,
 * in two layers, rather than trusting the server default:
 *   1. every tenant transaction sets `TimeZone` transaction-locally, in the same round trip as the tenant GUC
 *      (`runInTenant`); pg_settings reports that as source `session`;
 *   2. every PrismaService client opens its connections with the startup option `-c TimeZone=UTC`
 *      (`withUtcSession`), which covers the work done outside a transaction; pg_settings reports it as `client`.
 * Each layer is asserted by its own source, so neither can hide the other's removal.
 *
 * The non-UTC server default is made real for this file only: the app role's per-database setting on the TEST
 * database is set to Pacific/Kiritimati (UTC+14) before a fresh app connects, and RESET in afterAll. If a run dies
 * before the RESET: psql "$ADMIN_DATABASE_URL" -c 'ALTER ROLE raseed_app IN DATABASE raseed_test RESET TimeZone'.
 */
const ZONE = 'Pacific/Kiritimati';
const TOLERANCE_MS = 2_000;

describe('database sessions are UTC whatever the server default (C2, D-119)', () => {
  let admin: PrismaClient;
  let ctx: TestApp | undefined;
  let prisma: PrismaService;
  let f: LedgerFixture;
  let database: string;

  const tenant = () => ({ companyId: f.companyId, userId: f.userId, role: 'STORES_MANAGER' as const, homeProjectId: null });
  const createdAtOf = async (id: string) =>
    (await admin.$queryRaw<{ createdAt: Date }[]>`SELECT "createdAt" FROM movements WHERE id = ${id}::uuid`)[0]!.createdAt;
  /** A movement inserted by SQL with "createdAt" left to its DEFAULT CURRENT_TIMESTAMP: the session's zone decides it. */
  const rawInsert = (id: string) => `INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "unitPrice", "occurredAt", "createdById")
      VALUES ('${id}', '${f.companyId}', '${f.projectId}', '${f.itemId}', 'RECEIPT', 'IN', 1, 1, now(), '${f.userId}')`;

  beforeAll(async () => {
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
    database = (await admin.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`)[0]!.db;
    // The role setting is per database; it must never land on a database anyone cares about.
    if (!/_test$/.test(database)) throw new Error(`refusing to alter raseed_app on ${database}: not a test database`);
    await admin.$executeRawUnsafe(`ALTER ROLE raseed_app IN DATABASE "${database}" SET TimeZone = '${ZONE}'`);
    // A fresh app: its pools open after the ALTER, so every session it gets starts with the role's setting.
    ctx = await createTestApp();
    prisma = ctx.app.get(PrismaService);
    f = await insertLedgerFixture(admin);
  });

  afterAll(async () => {
    try {
      if (f) await deleteLedgerFixture(admin, f);
      await ctx?.close();
    } finally {
      await admin.$executeRawUnsafe(`ALTER ROLE raseed_app IN DATABASE "${database}" RESET TimeZone`);
      await admin.$disconnect();
    }
  });

  it('the environment is not UTC: a plain app-role connection opens in the role default', async () => {
    const plain = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL });
    try {
      const rows = await plain.$queryRaw<{ TimeZone: string }[]>`SHOW TimeZone`;
      expect(rows[0]?.TimeZone).toBe(ZONE);
    } finally {
      await plain.$disconnect();
    }
  });

  it('SHOW TimeZone inside runInTenant is UTC, set by the transaction itself', async () => {
    const rows = await prisma.runInTenant(tenant(), (db) =>
      db.$queryRaw<{ setting: string; source: string }[]>`SELECT setting, source FROM pg_settings WHERE name = 'TimeZone'`,
    );
    expect(rows[0]).toEqual({ setting: 'UTC', source: 'session' });
  });

  it('the request client opens its sessions in UTC outside a transaction too (withUtcSession)', async () => {
    const rows = await prisma.raw.$queryRaw<{ setting: string; source: string }[]>`
      SELECT setting, source FROM pg_settings WHERE name = 'TimeZone'`;
    expect(rows[0]).toEqual({ setting: 'UTC', source: 'client' });
  });

  it('a raw INSERT … DEFAULT and now()::timestamp inside runInTenant are UTC', async () => {
    const id = randomUUID();
    const now = await prisma.runInTenant(tenant(), async (db) => {
      await db.$executeRawUnsafe(rawInsert(id));
      return (await db.$queryRaw<{ now: Date }[]>`SELECT now()::timestamp AS now`)[0]!.now;
    });
    expect(Math.abs(now.getTime() - Date.now())).toBeLessThanOrEqual(TOLERANCE_MS);
    expect(Math.abs((await createdAtOf(id)).getTime() - Date.now())).toBeLessThanOrEqual(TOLERANCE_MS);
  });

  it('a movement written through Prisma inside runInTenant is UTC', async () => {
    const row = await prisma.runInTenant(tenant(), (db) =>
      db.movement.create({
        data: {
          companyId: f.companyId,
          projectId: f.projectId,
          itemId: f.itemId,
          type: 'RECEIPT',
          direction: 'IN',
          qty: '1',
          unitPrice: '1',
          occurredAt: new Date(),
          createdById: f.userId,
        },
        select: { id: true },
      }),
    );
    expect(Math.abs((await createdAtOf(row.id)).getTime() - Date.now())).toBeLessThanOrEqual(TOLERANCE_MS);
  });

  // The negative control: the same raw insert on a connection with neither layer is fourteen hours out, so the
  // assertions above can fail. (A Prisma-created row is not the control: Prisma supplies createdAt itself.)
  it('without either layer the same raw insert is not UTC (negative control)', async () => {
    const plain = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL });
    const id = randomUUID();
    try {
      await plain.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${f.companyId}, true)`;
        await tx.$executeRawUnsafe(rawInsert(id));
      });
    } finally {
      await plain.$disconnect();
    }
    const skew = (await createdAtOf(id)).getTime() - Date.now();
    expect(skew).toBeGreaterThan(13 * 3_600_000);
  });
});

describe('withUtcSession', () => {
  it('adds the startup option, percent-encoded, after any existing query', () => {
    expect(withUtcSession('postgresql://u:p@h:5432/db')).toBe('postgresql://u:p@h:5432/db?options=-c%20TimeZone%3DUTC');
    expect(withUtcSession('postgresql://u:p@h:5432/db?schema=public&connection_limit=15')).toBe(
      'postgresql://u:p@h:5432/db?schema=public&connection_limit=15&options=-c%20TimeZone%3DUTC',
    );
  });

  it('keeps an options parameter already in the URL, appending the zone to it', () => {
    expect(withUtcSession('postgresql://h/db?options=-c%20statement_timeout%3D5000&schema=public')).toBe(
      'postgresql://h/db?options=-c%20statement_timeout%3D5000%20-c%20TimeZone%3DUTC&schema=public',
    );
  });
});
