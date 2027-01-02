import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import type { PrismaService } from '../prisma/prisma.service';
import { currentTenant, tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import type { TenantDb } from '../tenancy/tenant.extension';
import { SyncCommandLedger } from './sync-command-ledger.service';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const USER = '00000000-0000-4000-8000-000000000002';
const OTHER_USER = '00000000-0000-4000-8000-000000000003';
const ID = '00000000-0000-4000-8000-0000000000aa';

function fakeDb(recorded: { resultId: string; type: string; userId: string } | null) {
  return {
    $executeRaw: jest.fn().mockResolvedValue(1),
    syncCommand: { findFirst: jest.fn().mockResolvedValue(recorded), create: jest.fn().mockResolvedValue({ id: ID }) },
  };
}

function inTenant<T>(db: ReturnType<typeof fakeDb>, fn: () => Promise<T>, over: Partial<TenantContext> = {}): Promise<T> {
  const ctx: TenantContext = {
    companyId: COMPANY,
    userId: USER,
    role: 'STOREKEEPER',
    homeProjectId: null,
    deviceId: 'device-x',
    db: db as unknown as TenantDb,
    ...over,
  };
  return tenantStorage.run(ctx, fn);
}

describe('SyncCommandLedger.once', () => {
  const ledger = new SyncCommandLedger({} as PrismaService);
  const receipt = { id: ID, type: 'RECEIPT' as const };

  it('requires the session device id before taking the lock or running apply', async () => {
    const db = fakeDb(null);
    const apply = jest.fn().mockResolvedValue({ resultId: 'm1' });
    await expect(inTenant(db, () => ledger.once(receipt, apply), { deviceId: undefined })).rejects.toThrow(/device id/);
    expect(apply).not.toHaveBeenCalled();
    expect(db.$executeRaw).not.toHaveBeenCalled();
    expect(db.syncCommand.create).not.toHaveBeenCalled();
  });

  it('applies with clientCommandId in the context, then records the row', async () => {
    const db = fakeDb(null);
    let seen: string | undefined;
    const outcome = await inTenant(db, () =>
      ledger.once(receipt, async () => {
        seen = currentTenant().clientCommandId;
        return { resultId: 'm1' };
      }),
    );
    expect(outcome).toEqual({ duplicate: false, resultId: 'm1' });
    expect(seen).toBe(ID);
    expect(db.syncCommand.create).toHaveBeenCalledTimes(1);
  });

  it('an id in capitals is the same command: one lock key, looked up, stamped and stored in lower case', async () => {
    const keys: unknown[] = [];
    for (const id of [ID, ID.toUpperCase()]) {
      const db = fakeDb(null);
      let stamped: string | undefined;
      await inTenant(db, () => ledger.once({ ...receipt, id }, async () => { stamped = currentTenant().clientCommandId; return { resultId: 'm1' }; }));
      expect(stamped).toBe(ID);
      expect(db.syncCommand.findFirst.mock.calls[0]![0]).toMatchObject({ where: { id: ID } });
      expect(db.syncCommand.create.mock.calls[0]![0]).toMatchObject({ data: { id: ID } });
      keys.push(db.$executeRaw.mock.calls[0]!.slice(1));
    }
    expect(keys[1]).toEqual(keys[0]);
  });

  it('a recorded id of the same type and user is a duplicate with the original result; apply does not run', async () => {
    const db = fakeDb({ resultId: 'm0', type: 'RECEIPT', userId: USER });
    const apply = jest.fn();
    expect(await inTenant(db, () => ledger.once(receipt, apply))).toEqual({ duplicate: true, resultId: 'm0' });
    expect(apply).not.toHaveBeenCalled();
  });

  it.each([
    ['another type', { resultId: 'm0', type: 'ISSUE', userId: USER }],
    ['another user', { resultId: 'm0', type: 'RECEIPT', userId: OTHER_USER }],
  ])('a recorded id of %s is 409 SYNC_ID_CONFLICT and discloses no result (Ruling T1b-a)', async (_label, recorded) => {
    const db = fakeDb(recorded);
    const apply = jest.fn();
    const error = await inTenant(db, () => ledger.once(receipt, apply)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainException);
    expect((error as DomainException).code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
    expect((error as DomainException).getStatus()).toBe(409);
    expect(JSON.stringify((error as DomainException).getResponse())).not.toContain('m0');
    expect(apply).not.toHaveBeenCalled();
  });
});

describe('SyncCommandLedger.once with a named result (Ruling T1b-b)', () => {
  const ledger = new SyncCommandLedger({} as PrismaService);
  const recorded = { resultId: 't-a', type: 'TRANSFER_RECEIVE', userId: USER };

  it('the recorded result named again is a duplicate', async () => {
    const outcome = await inTenant(fakeDb(recorded), () => ledger.once({ id: ID, type: 'TRANSFER_RECEIVE', resultId: 't-a' }, jest.fn()));
    expect(outcome).toEqual({ duplicate: true, resultId: 't-a' });
  });

  it('another result named is 409 SYNC_ID_CONFLICT, before any re-read, disclosing nothing', async () => {
    const reread = jest.fn();
    const error = await inTenant(fakeDb(recorded), () =>
      ledger.online(ID, 'TRANSFER_RECEIVE', jest.fn(), reread, 't-b'),
    ).catch((e: unknown) => e);
    expect((error as DomainException).code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
    expect(JSON.stringify((error as DomainException).getResponse())).not.toMatch(/t-a|t-b/);
    expect(reread).not.toHaveBeenCalled();
  });
});

describe('SyncCommandLedger.online', () => {
  const ledger = new SyncCommandLedger({} as PrismaService);

  it('with no id, runs create alone: no lock, no row', async () => {
    const db = fakeDb(null);
    const outcome = await inTenant(db, () => ledger.online(undefined, 'RECEIPT', async () => ({ id: 'm1' }), jest.fn()));
    expect(outcome).toEqual({ replayed: false, result: { id: 'm1' } });
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it('a recorded id is replayed through reread', async () => {
    const db = fakeDb({ resultId: 'm0', type: 'RECEIPT', userId: USER });
    const create = jest.fn();
    const reread = jest.fn().mockResolvedValue({ id: 'm0', qty: '10' });
    const outcome = await inTenant(db, () => ledger.online(ID, 'RECEIPT', create, reread));
    expect(outcome).toEqual({ replayed: true, result: { id: 'm0', qty: '10' } });
    expect(create).not.toHaveBeenCalled();
    expect(reread).toHaveBeenCalledWith('m0');
  });
});
