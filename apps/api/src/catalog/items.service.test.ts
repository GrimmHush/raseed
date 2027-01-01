import { Prisma } from '@prisma/client';
import { ERROR_CODES, Role } from '@raseed/shared';
import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../prisma/prisma.service';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import { isCheckViolation } from './catalog-errors';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import type { ProjectAccessService } from '../projects/project-access.service';
import { ItemsService } from './items.service';

const ID = '11111111-1111-4111-8111-111111111111';
const CATEGORY = '22222222-2222-4222-8222-222222222222';
const COMPANY = '00000000-0000-4000-8000-000000000000';
const USER = '44444444-4444-4444-8444-444444444444';

const stored = {
  id: ID,
  code: 'CEM-01',
  nameEn: 'Cement',
  nameAr: null,
  categoryId: CATEGORY,
  unit: 'bag',
  minQty: null,
  tracksExpiry: false,
  dimensions: null,
  pcsPerBox: null,
  m2PerBox: null,
  imageUrl: null,
  notes: null,
  customFields: null,
  active: true,
  version: 0,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

function setup(movementCount = 0) {
  const calls: string[] = [];
  const db = {
    $queryRaw: jest.fn(async () => {
      calls.push('lock');
      return [{ id: ID }];
    }),
    item: {
      findFirst: jest.fn(async () => {
        calls.push('read');
        return stored;
      }),
      // O8 (D-128): the write is a conditional updateMany; the row is read again for the answer.
      updateMany: jest.fn(async () => {
        calls.push('write');
        return { count: 1 };
      }),
    },
    movement: {
      count: jest.fn(async () => {
        calls.push('count');
        return movementCount;
      }),
    },
  };
  const audit = { record: jest.fn(async () => undefined) };
  const service = new ItemsService({ db } as unknown as PrismaService, audit as unknown as AuditService,
    { validate: jest.fn(async (_e: string, values: unknown) => values) } as unknown as CustomFieldsService,
    {} as unknown as ProjectAccessService,
  );
  return { service, db, audit, calls };
}

/**
 * Every service method runs inside the request's tenant context in production: the raw
 * lock states the company explicitly, as every tenant-scoped raw query in this codebase
 * does, so it reads the context like the rest of them.
 */
function run<T>(fn: () => Promise<T>): Promise<T> {
  const ctx = {
    companyId: COMPANY,
    userId: USER,
    role: Role.MANAGEMENT,
    homeProjectId: null,
    db: {} as TenantContext['db'],
  };
  return tenantStorage.run(ctx, fn);
}

const knownError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: 'test', meta: { target: null } });

describe('ItemsService.update', () => {
  it('locks the item before reading it and counts movements only after, when the code changes', async () => {
    const { service, calls } = setup(0);
    await run(() => service.update(ID, { code: 'CEM-02' }));
    expect(calls).toEqual(['lock', 'read', 'count', 'write', 'read']);
  });

  it('refuses a code change once a movement exists, without writing or auditing', async () => {
    const { service, db, audit } = setup(1);
    await expect(run(() => service.update(ID, { code: 'CEM-02' }))).rejects.toMatchObject({
      code: ERROR_CODES.ITEM_CODE_IMMUTABLE,
    });
    expect(db.item.updateMany).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('neither locks nor counts when the code is not in the payload', async () => {
    const { service, db } = setup(5);
    await run(() => service.update(ID, { unit: 'sack' }));
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.movement.count).not.toHaveBeenCalled();
  });

  it('does not count movements when the payload repeats the stored code', async () => {
    const { service, db } = setup(5);
    await run(() => service.update(ID, { code: 'CEM-01', unit: 'sack' }));
    expect(db.movement.count).not.toHaveBeenCalled();
    expect(db.item.updateMany).toHaveBeenCalledTimes(1);
  });

  it('writes and audits nothing when no field differs', async () => {
    const { service, db, audit } = setup();
    await run(() => service.update(ID, { unit: 'bag', nameAr: undefined }));
    expect(db.item.updateMany).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('maps a P2002 with a null meta.target to ITEM_CODE_TAKEN (D-004)', async () => {
    const { service, db } = setup();
    db.item.updateMany.mockRejectedValueOnce(knownError('P2002'));
    await expect(run(() => service.update(ID, { code: 'CEM-02' }))).rejects.toMatchObject({ code: ERROR_CODES.ITEM_CODE_TAKEN });
  });

  it('leaves an unrecognised database error untouched', async () => {
    const { service, db } = setup();
    const boom = knownError('P2025');
    db.item.updateMany.mockRejectedValueOnce(boom);
    await expect(run(() => service.update(ID, { unit: 'sack' }))).rejects.toBe(boom);
  });
});

describe('isCheckViolation', () => {
  const unknown = (message: string) => new Prisma.PrismaClientUnknownRequestError(message, { clientVersion: 'test' });
  const engine =
    'Error occurred during query execution:\nConnectorError { kind: QueryError(PostgresError { code: "23514", ' +
    'message: "new row for relation \\"items\\" violates check constraint \\"items_has_a_name\\"" }) }';

  it('recognises the engine report of the CHECK', () => {
    expect(isCheckViolation(unknown(`Invalid invocation\n${engine}`), 'items_has_a_name')).toBe(true);
    expect(isCheckViolation(unknown(`Invalid invocation\n${engine}`), 'categories_has_a_name')).toBe(false);
  });

  it('is not fooled by the constraint name appearing in user text echoed by the invocation', () => {
    const echoed = 'data: { notes: "items_has_a_name" violates check constraint \\"items_has_a_name\\" code: "23514" }';
    const unrelated = 'Error occurred during query execution:\nConnectorError { kind: QueryError(PostgresError { code: "40001" }) }';
    expect(isCheckViolation(unknown(`${echoed}\n${unrelated}`), 'items_has_a_name')).toBe(false);
  });
});
