import { Prisma } from '@prisma/client';
import { dec, ERROR_CODES, MovementDirection, MovementType, Role } from '@raseed/shared';
import type { AuditService } from '../audit/audit.service';
import type { ItemsService } from '../catalog/items.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { ReplayResult } from '../valuation/replay';
import type { ValuationService } from '../valuation/valuation.service';
import type { ProjectAccessService } from '../projects/project-access.service';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import { directionFor, isBeyondBackdateLimit, MovementsService } from './movements.service';

const COMPANY = '00000000-0000-4000-8000-000000000000';
const USER = '44444444-4444-4444-8444-444444444444';
const PROJECT = '11111111-1111-4111-8111-111111111111';
const ITEM = '22222222-2222-4222-8222-222222222222';
const MOVEMENT = '33333333-3333-4333-8333-333333333333';

const emptyReplay = (negativeAt: string[] = []): ReplayResult => ({
  movements: [],
  qty: dec(0),
  avgCost: dec(0),
  value: dec(0),
  pricePendingCount: 0,
  negativeAt,
});

function setup(
  options: { available?: string; negativeAt?: string[]; negativeBefore?: string[]; active?: boolean } = {},
) {
  const calls: string[] = [];
  const stored = {
    id: MOVEMENT,
    type: MovementType.RECEIPT,
    direction: MovementDirection.IN,
    projectId: PROJECT,
    itemId: ITEM,
    qty: new Prisma.Decimal('1'),
    unitPrice: new Prisma.Decimal('1'),
    unitCost: new Prisma.Decimal('1'),
    totalValue: new Prisma.Decimal('1'),
    pricePending: false,
    occurredAt: new Date(0),
    createdAt: new Date(0),
    docNo: null,
    supplier: null,
    expiryDate: null,
    block: null,
    floor: null,
    apartment: null,
    element: null,
    supervisor: null,
    customFields: null,
  };
  const db = {
    company: {
      findFirstOrThrow: jest.fn(async () => {
        calls.push('company');
        return { backdateLimitDays: 7 };
      }),
    },
    movement: {
      create: jest.fn(async () => {
        calls.push('insert');
        return { id: MOVEMENT };
      }),
      findUniqueOrThrow: jest.fn(async () => {
        calls.push('read');
        return stored;
      }),
    },
  };
  const projects = {
    assertCanAccess: jest.fn(async () => {
      calls.push('access');
    }),
    assertWritable: jest.fn(async () => {
      calls.push('writable');
    }),
  };
  const items = {
    get: jest.fn(async () => {
      calls.push('item');
      return { id: ITEM, active: options.active ?? true };
    }),
  };
  const valuation = {
    lockLedger: jest.fn(async () => {
      calls.push('lock');
      return dec(options.available ?? '0');
    }),
    recompute: jest.fn(async () => {
      calls.push('recompute');
      return emptyReplay(options.negativeAt);
    }),
    // The verdict the ledger gives without the row just inserted: what the replay reported
    // before this movement existed. Only consulted when the replay reports a negative.
    negativeWithout: jest.fn(async () => {
      calls.push('negativeWithout');
      return options.negativeBefore ?? [];
    }),
  };
  const audit = {
    record: jest.fn(async () => {
      calls.push('audit');
    }),
  };
  const service = new MovementsService(
    { db } as unknown as PrismaService,
    projects as unknown as ProjectAccessService,
    items as unknown as ItemsService,
    valuation as unknown as ValuationService,
    audit as unknown as AuditService,
  );
  return { service, db, projects, items, valuation, audit, calls };
}

const receiptInput = { projectId: PROJECT, itemId: ITEM, qty: '1', occurredAt: new Date() };
const issueInput = { projectId: PROJECT, itemId: ITEM, qty: '1', occurredAt: new Date() };

/**
 * The service reads the actor's role and id from the request context, as a STOREKEEPER
 * entering today's movement -- the ordinary case, inside the back-date limit.
 */
function run<T>(fn: () => Promise<T>): Promise<T> {
  const ctx = {
    companyId: COMPANY,
    userId: USER,
    role: Role.STOREKEEPER,
    homeProjectId: PROJECT,
    db: {} as TenantContext['db'],
  };
  return tenantStorage.run(ctx, fn);
}

describe('MovementsService ordering', () => {
  it('scopes, then checks the project state, then locks before reading anything it decides on', async () => {
    const { service, calls } = setup();
    await run(() => service.createReceipt(receiptInput));
    expect(calls).toEqual(['access', 'writable', 'lock', 'item', 'company', 'insert', 'recompute', 'read', 'audit']);
  });

  it('refuses an issue short of the balance without inserting, recomputing or auditing', async () => {
    const { service, db, valuation, audit } = setup({ available: '0.5' });
    await expect(run(() => service.createIssue(issueInput))).rejects.toMatchObject({
      code: ERROR_CODES.INSUFFICIENT_STOCK,
    });
    expect(db.movement.create).not.toHaveBeenCalled();
    expect(valuation.recompute).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('allows an issue exactly equal to the balance', async () => {
    const { service, db } = setup({ available: '1' });
    await run(() => service.createIssue(issueInput));
    expect(db.movement.create).toHaveBeenCalledTimes(1);
  });

  /**
   * A back-dated outbound can pass the balance compare and still drive the running
   * balance below zero at its own date. The replay reports it; the write path refuses
   * it, and the audit row must not be written for a movement that is rolled back.
   *
   * The position is new -- the ledger without this row has none -- so it is this movement's
   * doing (D-016).
   */
  it('refuses a movement whose replay adds a negative position, after recomputing and before auditing', async () => {
    const { service, calls, audit } = setup({ available: '100', negativeAt: [MOVEMENT] });
    await expect(run(() => service.createIssue(issueInput))).rejects.toMatchObject({
      code: ERROR_CODES.INSUFFICIENT_STOCK,
      details: { negativeAt: [MOVEMENT], addedAt: [MOVEMENT] },
    });
    expect(calls).toEqual([
      'access',
      'writable',
      'lock',
      'item',
      'company',
      'insert',
      'recompute',
      'negativeWithout',
    ]);
    expect(audit.record).not.toHaveBeenCalled();
  });

  /**
   * The same verdict, where the ledger already read negative at exactly that position before
   * the movement was inserted: the movement added nothing, so it stands (D-016). This is the
   * imported ledger of HANDOVER section 14 -- reported, and still issuable from.
   */
  it('allows an outbound movement whose replay adds no negative position the ledger lacked', async () => {
    const { service, calls, audit } = setup({
      available: '100',
      negativeAt: [MOVEMENT],
      negativeBefore: [MOVEMENT],
    });
    await run(() => service.createIssue(issueInput));
    expect(calls).toEqual([
      'access',
      'writable',
      'lock',
      'item',
      'company',
      'insert',
      'recompute',
      'negativeWithout',
      'read',
      'audit',
    ]);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  /**
   * The same replay verdict on an INBOUND movement is not a refusal (D-016). A receipt only
   * raises the running balance from its own position onward, so a non-empty `negativeAt` after
   * one says the ledger was already negative -- and the receipt is what repairs it.
   */
  it('accepts an inbound movement whose replay reports an already-negative ledger', async () => {
    const { service, calls, audit } = setup({ negativeAt: [MOVEMENT] });
    await run(() => service.createReceipt(receiptInput));
    // No `negativeWithout` in the calls: an inbound movement cannot add a negative position,
    // so it is not made to prove it with a second replay.
    expect(calls).toEqual(['access', 'writable', 'lock', 'item', 'company', 'insert', 'recompute', 'read', 'audit']);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('refuses an inbound movement for a deactivated item and allows an outbound one', async () => {
    const inbound = setup({ active: false });
    await expect(run(() => inbound.service.createReceipt(receiptInput))).rejects.toMatchObject({
      code: ERROR_CODES.ITEM_INACTIVE,
    });
    expect(inbound.db.movement.create).not.toHaveBeenCalled();

    const outbound = setup({ active: false, available: '10' });
    await run(() => outbound.service.createIssue(issueInput));
    expect(outbound.db.movement.create).toHaveBeenCalledTimes(1);
  });
});

/**
 * The Zod schemas already refuse a non-positive quantity and a negative price, so these
 * CHECKs are unreachable over HTTP and can only be provoked here. Mapped anyway: a
 * CHECK violation arrives as a raw PrismaClientUnknownRequestError with no code and no
 * meta, so with no handling it renders as INTERNAL and a 500 if the schemas ever drift.
 */
describe('MovementsService database constraint translation', () => {
  const engineError = (constraint: string) =>
    new Prisma.PrismaClientUnknownRequestError(
      'Invalid `prisma.movement.create()` invocation\nError occurred during query execution:\n' +
        'ConnectorError { kind: QueryError(PostgresError { code: "23514", ' +
        `message: "new row for relation \\"movements\\" violates check constraint \\"${constraint}\\"" }) }`,
      { clientVersion: 'test' },
    );

  it('maps the qty and unitPrice CHECKs to a 422 naming the field', async () => {
    for (const [constraint, path] of [
      ['movements_qty_positive', 'qty'],
      ['movements_unitPrice_non_negative', 'unitPrice'],
    ] as const) {
      const { service, db } = setup();
      db.movement.create.mockRejectedValueOnce(engineError(constraint));
      await expect(run(() => service.createReceipt(receiptInput))).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_FAILED,
        status: 422,
        details: { fields: [{ path, code: 'custom' }] },
      });
    }
  });

  it('leaves the unitCost CHECK untranslated, so a broken replay is not reported as user error', async () => {
    const { service, db } = setup();
    const boom = engineError('movements_unitCost_non_negative');
    db.movement.create.mockRejectedValueOnce(boom);
    // A negative unitCost means the replay engine is broken, not that the user
    // typed something wrong: a 500 is the honest answer.
    await expect(run(() => service.createReceipt(receiptInput))).rejects.toBe(boom);
  });
});

describe('isBeyondBackdateLimit', () => {
  // Mid-afternoon, so a comparison counting elapsed time rather than whole days is half a
  // day out and the boundary cases below catch it.
  const now = new Date('2026-11-11T15:30:00.000Z');
  const utc = (iso: string) => new Date(iso);

  it('allows the whole of the day exactly limitDays back, and nothing before it', () => {
    // HANDOVER 7.2 states the limit in days and a date picker sends midnight, so the
    // earliest acceptable instant under a limit of 7 is 2026-11-04T00:00:00Z.
    expect(isBeyondBackdateLimit(utc('2026-11-04T00:00:00.000Z'), 7, now)).toBe(false);
    expect(isBeyondBackdateLimit(utc('2026-11-04T23:59:59.999Z'), 7, now)).toBe(false);
    expect(isBeyondBackdateLimit(utc('2026-11-03T23:59:59.999Z'), 7, now)).toBe(true);
  });

  it('counts calendar days, not elapsed milliseconds', () => {
    // Midnight 7 days back is 7 days and 15.5 hours before `now`: inside the limit as a
    // business date, outside it as elapsed time. This is the case that was wrong.
    const elapsedDays = (now.getTime() - utc('2026-11-04T00:00:00.000Z').getTime()) / 86_400_000;
    expect(elapsedDays).toBeGreaterThan(7);
    expect(isBeyondBackdateLimit(utc('2026-11-04T00:00:00.000Z'), 7, now)).toBe(false);
  });

  it('allows anything dated today when the limit is zero, and refuses yesterday', () => {
    expect(isBeyondBackdateLimit(now, 0, now)).toBe(false);
    expect(isBeyondBackdateLimit(utc('2026-11-11T00:00:00.000Z'), 0, now)).toBe(false);
    expect(isBeyondBackdateLimit(utc('2026-11-10T23:59:59.999Z'), 0, now)).toBe(true);
  });

  it('allows a far older date under a large limit', () => {
    // 365 days before 2026-11-11 is 2025-11-11, so that day is the earliest allowed one.
    expect(isBeyondBackdateLimit(utc('2025-11-11T00:00:00.000Z'), 365, now)).toBe(false);
    expect(isBeyondBackdateLimit(utc('2025-11-10T23:59:59.999Z'), 365, now)).toBe(true);
  });
});

describe('directionFor', () => {
  it('returns the direction every M1 type fixes', () => {
    expect(directionFor(MovementType.OPENING_BALANCE)).toBe(MovementDirection.IN);
    expect(directionFor(MovementType.RECEIPT)).toBe(MovementDirection.IN);
    expect(directionFor(MovementType.ISSUE)).toBe(MovementDirection.OUT);
  });

  /**
   * ADJUSTMENT and VOID carry their direction per row (D-010), so fixedDirectionOf
   * returns null for them. Throwing rather than asserting non-null with `!` is what
   * stops M2's first adjustment being filed as an IN (pre-flight ruling F3).
   */
  it('throws for the types whose direction is not fixed, rather than defaulting', () => {
    expect(() => directionFor(MovementType.ADJUSTMENT)).toThrow(/ADJUSTMENT/);
    expect(() => directionFor(MovementType.VOID)).toThrow(/VOID/);
  });
});
