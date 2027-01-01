import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { Prisma } from '@prisma/client';
import { dec, ERROR_CODES, MovementDirection, MovementType, Role } from '@raseed/shared';
import type { AuditService } from '../audit/audit.service';
import type { ItemsService } from '../catalog/items.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { ReplayResult } from '../valuation/replay';
import type { ValuationService } from '../valuation/valuation.service';
import type { PlansService } from '../plans/plans.service';
import type { ProjectListsService } from '../project-lists/project-lists.service';
import type { ProjectAccessService } from '../projects/project-access.service';
import { DomainException } from '../common/errors/domain.exception';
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

function setup(options: { available?: string; addsNegative?: boolean; active?: boolean } = {}) {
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
        return { backdateLimitDays: 7, timezone: 'Africa/Nairobi' };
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
    lockLedgers: jest.fn(async (keys: { projectId: string; itemId: string }[]) => {
      calls.push('lock');
      return new Map(keys.map((k) => [`${k.projectId}:${k.itemId}`, dec(options.available ?? '0')]));
    }),
    availableQty: jest.fn(async () => {
      calls.push('available');
      return dec(options.available ?? '0');
    }),
    // The final-state guard: recomputes, then refuses a request that added a negative position
    // (D-016). Its own verdict is ValuationService's to test; here it either passes or throws.
    assertNoNewNegatives: jest.fn(async () => {
      calls.push('guard');
      if (options.addsNegative) {
        throw DomainException.conflict(ERROR_CODES.INSUFFICIENT_STOCK, { addedAt: [MOVEMENT] });
      }
    }),
    recompute: jest.fn(async () => {
      calls.push('recompute');
      return emptyReplay();
    }),
  };
  const audit = {
    record: jest.fn(async () => {
      calls.push('audit');
    }),
  };
  const plans = {
    assertWithinPlan: jest.fn(async () => {
      calls.push('plan');
    }),
  };
  const service = new MovementsService(
    { db } as unknown as PrismaService,
    projects as unknown as ProjectAccessService,
    items as unknown as ItemsService,
    valuation as unknown as ValuationService,
    audit as unknown as AuditService,
    { normaliseIssueTags: jest.fn(async (_p: string, tags: object) => tags) } as unknown as ProjectListsService,
    plans as unknown as PlansService,
    { validate: jest.fn(async (_e: string, values: unknown) => values ?? null) } as unknown as CustomFieldsService,
  );
  return { service, db, projects, items, valuation, audit, plans, calls };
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
  /**
   * Scope and project state come before the lock, so a request that may not write here never
   * takes the item-wide lock; `insertMovement` repeats them so no caller can skip them.
   */
  it('scopes, then checks the project state, then locks before reading anything it decides on', async () => {
    const { service, calls } = setup();
    await run(() => service.createReceipt(receiptInput));
    expect(calls).toEqual([
      'access', // createReceipt's own scope check, ahead of the custom field validation
      'access',
      'writable',
      'lock',
      'access',
      'writable',
      'item',
      'company',
      'insert',
      'recompute',
      'read',
      'audit',
    ]);
  });

  it('takes no lock for a request refused for scope', async () => {
    const { service, projects, valuation } = setup();
    projects.assertCanAccess.mockRejectedValueOnce(DomainException.forbidden());
    await expect(run(() => service.createIssue(issueInput))).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
    expect(valuation.lockLedgers).not.toHaveBeenCalled();
  });

  /**
   * D-016's cheap half: an inbound row only raises the running balance from its own position
   * onward, so it cannot add a negative position and is not judged at all.
   */
  it('recomputes an inbound-only request without judging it', async () => {
    const { service, valuation } = setup();
    await run(() => service.createReceipt(receiptInput));
    expect(valuation.assertNoNewNegatives).not.toHaveBeenCalled();
    expect(valuation.recompute).toHaveBeenCalledTimes(1);
  });

  /**
   * The quantity `lockLedgers` returned is the one compared: no second balance read. The guard
   * recomputes the ledger it judges, so the write path does not recompute twice, and it is told
   * exactly what this request changed.
   */
  it('compares an outbound against the locked quantity and guards the final state with its delta', async () => {
    const { service, calls, valuation } = setup({ available: '10' });
    await run(() => service.createIssue(issueInput));
    expect(calls).toEqual([
      'access', // createIssue: the scope check ahead of the project lists (D-025)
      'access',
      'writable',
      'lock',
      'access',
      'writable',
      'item',
      'company',
      'insert',
      'guard',
      // Ruling M3a-R13: the over-plan check runs after the insert and the final-state guard, still
      // under the ledger lock (D-026, Review Focus 3), so back-date and stock refusals come first.
      'plan',
      'read',
      'audit',
    ]);
    expect(valuation.availableQty).not.toHaveBeenCalled();
    expect(valuation.recompute).not.toHaveBeenCalled();
    expect(valuation.assertNoNewNegatives).toHaveBeenCalledWith({
      keys: [{ projectId: PROJECT, itemId: ITEM }],
      insertedIds: [MOVEMENT],
      voidedIds: [],
      replaces: [],
    });
  });

  it('refuses an issue short of the balance without inserting, recomputing or auditing', async () => {
    const { service, db, valuation, audit } = setup({ available: '0.5' });
    await expect(run(() => service.createIssue(issueInput))).rejects.toMatchObject({
      code: ERROR_CODES.INSUFFICIENT_STOCK,
      details: { available: '0.5', requested: '1' },
    });
    expect(db.movement.create).not.toHaveBeenCalled();
    expect(valuation.recompute).not.toHaveBeenCalled();
    expect(valuation.assertNoNewNegatives).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('refuses an issue short of the balance before the over-plan check runs (ruling M3a-R13)', async () => {
    const { service, calls } = setup({ available: '0.5' });
    await expect(run(() => service.createIssue(issueInput))).rejects.toMatchObject({ code: ERROR_CODES.INSUFFICIENT_STOCK });
    expect(calls).not.toContain('plan');
  });

  it('passes the over-plan check the inserted quantity, so it counts the new row (ruling M3a-R13)', async () => {
    const { service, plans } = setup({ available: '10' });
    await run(() => service.createIssue({ ...issueInput, qty: '3', block: 'Block A' }));
    expect(plans.assertWithinPlan).toHaveBeenCalledWith(PROJECT, ITEM, { block: 'Block A', element: null }, '3');
  });

  it('allows an issue exactly equal to the balance', async () => {
    const { service, db } = setup({ available: '1' });
    await run(() => service.createIssue(issueInput));
    expect(db.movement.create).toHaveBeenCalledTimes(1);
  });

  /**
   * A back-dated outbound can pass the balance compare and still drive the running balance
   * below zero at its own date. The final-state guard refuses it (D-016); the audit row must
   * not be written for a movement that is rolled back.
   */
  it('refuses a movement the final-state guard rejects, after inserting and before auditing', async () => {
    const { service, calls, audit } = setup({ available: '100', addsNegative: true });
    await expect(run(() => service.createIssue(issueInput))).rejects.toMatchObject({
      code: ERROR_CODES.INSUFFICIENT_STOCK,
      details: { addedAt: [MOVEMENT] },
    });
    expect(calls.slice(-2)).toEqual(['insert', 'guard']);
    expect(audit.record).not.toHaveBeenCalled();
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

/** D-240: several items on one receipt or issue go through the steps above, line by line, under one set of locks. */
describe('MovementsService.createReceiptLines / createIssueLines', () => {
  const OTHER = '55555555-5555-4555-8555-555555555555';
  const header = { projectId: PROJECT, occurredAt: new Date() };
  const lines = [{ itemId: OTHER, qty: '1' }, { itemId: ITEM, qty: '1' }];
  const inserted = (db: ReturnType<typeof setup>['db']) =>
    (db.movement.create.mock.calls as unknown as [{ data: { id: string; itemId: string; documentId: string } }][]).map(([arg]) => arg.data);

  it('locks every ledger in one call, then checks and judges each line, and audits only when all have passed', async () => {
    const { service, calls, valuation } = setup({ available: '10' });
    await run(() => service.createIssueLines({ ...header, lines }));
    const one = ['access', 'writable', 'item', 'company', 'insert', 'guard', 'plan'];
    expect(calls).toEqual(['access', 'access', 'writable', 'lock', ...one, ...one, 'read', 'audit', 'read', 'audit']);
    expect(valuation.lockLedgers).toHaveBeenCalledTimes(1);
    expect(valuation.lockLedgers).toHaveBeenCalledWith([{ projectId: PROJECT, itemId: OTHER }, { projectId: PROJECT, itemId: ITEM }]);
  });

  it('gives the lines one documentId, and ids that sort in the order of the lines', async () => {
    const { service, db } = setup();
    const document = await run(() => service.createReceiptLines({ ...header, lines }));
    const data = inserted(db);
    expect(data.map((d) => d.itemId)).toEqual([OTHER, ITEM]);
    expect(data.map((d) => d.documentId)).toEqual([document.id, document.id]);
    expect(data[0]!.id < data[1]!.id).toBe(true);
    expect(document.movements).toHaveLength(2);
  });

  it('names the line that is refused, keeps the details, and audits nothing', async () => {
    const { service, valuation, audit } = setup({ available: '10' });
    valuation.assertNoNewNegatives.mockImplementationOnce(async () => undefined);
    valuation.assertNoNewNegatives.mockImplementationOnce(async () => {
      throw DomainException.conflict(ERROR_CODES.INSUFFICIENT_STOCK, { addedAt: [MOVEMENT] });
    });
    await expect(run(() => service.createIssueLines({ ...header, lines }))).rejects.toMatchObject({
      code: ERROR_CODES.INSUFFICIENT_STOCK,
      status: 409,
      details: { addedAt: [MOVEMENT], line: 1 },
    });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('an item the lock does not find names its line', async () => {
    const { service, valuation, items, db } = setup();
    valuation.lockLedgers.mockRejectedValueOnce(DomainException.notFound('item'));
    const known = items.get.getMockImplementation()!;
    items.get.mockImplementationOnce(known).mockRejectedValueOnce(DomainException.notFound('item'));
    await expect(run(() => service.createReceiptLines({ ...header, lines }))).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
      details: { entity: 'item', line: 1 },
    });
    expect(db.movement.create).not.toHaveBeenCalled();
  });

  it('a single entry has no documentId, and its refusal no line', async () => {
    const { service, db } = setup({ available: '10' });
    await run(() => service.createIssue(issueInput));
    expect(inserted(db)[0]).not.toHaveProperty('documentId');
    const short = setup({ available: '0' });
    const refusal: unknown = await run(() => short.service.createIssue(issueInput)).catch((e: unknown) => e);
    expect((refusal as DomainException).details).not.toHaveProperty('line');
  });

  it('a fault that is no refusal passes through untouched', async () => {
    const { service, db } = setup();
    const boom = new Error('connection lost');
    db.movement.create.mockRejectedValueOnce(boom);
    await expect(run(() => service.createReceiptLines({ ...header, lines }))).rejects.toBe(boom);
  });
});

/**
 * The insert half of `create`, for the M2 flows that write several rows before one guard.
 * It neither locks nor recomputes: its caller holds the locks and judges the final state.
 */
describe('MovementsService.insertMovement', () => {
  const { IN, OUT } = MovementDirection;

  it('takes no lock and recomputes nothing', async () => {
    const { service, calls, valuation } = setup({ available: '10' });
    await run(() => service.insertMovement(MovementType.ISSUE, OUT, issueInput, {}));
    expect(calls).toEqual(['access', 'writable', 'item', 'company', 'available', 'insert']);
    expect(valuation.lockLedgers).not.toHaveBeenCalled();
    expect(valuation.recompute).not.toHaveBeenCalled();
    expect(valuation.assertNoNewNegatives).not.toHaveBeenCalled();
  });

  /**
   * Controller ruling R1: a correction voids a row and inserts its replacement in one request,
   * and the replacement may use stock only the void restores -- which the balance row does not
   * show until the request recomputes. The final-state guard still judges the outcome.
   */
  it('skipBalanceGuard skips only the pre-insert balance compare for an outbound row', async () => {
    const { service, db, valuation } = setup({ available: '0' });
    await run(() => service.insertMovement(MovementType.ISSUE, OUT, issueInput, {}, { skipBalanceGuard: true }));
    expect(db.movement.create).toHaveBeenCalledTimes(1);
    expect(valuation.availableQty).not.toHaveBeenCalled();

    const guarded = setup({ available: '0' });
    await expect(
      run(() => guarded.service.insertMovement(MovementType.ISSUE, OUT, issueInput, {})),
    ).rejects.toMatchObject({ code: ERROR_CODES.INSUFFICIENT_STOCK });
  });

  it('skipBalanceGuard leaves the project, inactive-item and back-date checks in force', async () => {
    const archived = setup();
    archived.projects.assertWritable.mockRejectedValueOnce(DomainException.notFound('project'));
    await expect(
      run(() => archived.service.insertMovement(MovementType.ISSUE, OUT, issueInput, {}, { skipBalanceGuard: true })),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });

    const inactive = setup({ active: false });
    await expect(
      run(() => inactive.service.insertMovement(MovementType.RECEIPT, IN, receiptInput, {}, { skipBalanceGuard: true })),
    ).rejects.toMatchObject({ code: ERROR_CODES.ITEM_INACTIVE });

    const backdated = setup();
    const old = { ...issueInput, occurredAt: new Date(Date.now() - 30 * 86_400_000) };
    await expect(
      run(() => backdated.service.insertMovement(MovementType.ISSUE, OUT, old, {}, { skipBalanceGuard: true })),
    ).rejects.toMatchObject({ code: ERROR_CODES.BACKDATE_NOT_ALLOWED });
  });

  /** A transfer's receiving side lands stock that already exists, whatever the item's flag (Task 7). */
  it('skipActiveCheck lets an inbound row in for a deactivated item', async () => {
    const { service, db } = setup({ active: false });
    await run(() => service.insertMovement(MovementType.RECEIPT, IN, receiptInput, {}, { skipActiveCheck: true }));
    expect(db.movement.create).toHaveBeenCalledTimes(1);
  });

  it('compares against a passed available quantity instead of reading it again', async () => {
    const { service, valuation } = setup({ available: '100' });
    await expect(
      run(() => service.insertMovement(MovementType.ISSUE, OUT, issueInput, {}, { available: dec('0.5') })),
    ).rejects.toMatchObject({ code: ERROR_CODES.INSUFFICIENT_STOCK, details: { available: '0.5' } });
    expect(valuation.availableQty).not.toHaveBeenCalled();
  });

  it('returns the inserted id and stores the rounded quantity with the actor', async () => {
    const { service, db } = setup();
    const created = await run(() =>
      service.insertMovement(MovementType.RECEIPT, IN, { ...receiptInput, qty: '1.0004' }, { unitPrice: '5' }),
    );
    expect(created).toEqual({ id: MOVEMENT });
    expect(db.movement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: 'RECEIPT', direction: 'IN', qty: '1', unitPrice: '5', createdById: USER }),
      }),
    );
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
  // D-024: days are counted on the company's wall clock. The cases below that pass 'UTC' pin the
  // whole-day arithmetic; this one pins the zone, at the hour where the two disagree.
  it('counts days in the company timezone, not in UTC', () => {
    // 21:30Z on the 19th is 00:30 on the 20th in Nairobi (UTC+3), so "1 day back" is the 19th.
    const lateEvening = new Date('2026-11-19T21:30:00Z');
    expect(isBeyondBackdateLimit(new Date('2026-11-19T09:00:00Z'), 1, 'Africa/Nairobi', lateEvening)).toBe(false);
    expect(isBeyondBackdateLimit(new Date('2026-11-18T09:00:00Z'), 1, 'Africa/Nairobi', lateEvening)).toBe(true);
    // The same instants in a UTC company: still the 19th there, so the 18th is within one day.
    expect(isBeyondBackdateLimit(new Date('2026-11-18T09:00:00Z'), 1, 'UTC', lateEvening)).toBe(false);
  });


  // Mid-afternoon, so a comparison counting elapsed time rather than whole days is half a
  // day out and the boundary cases below catch it.
  const now = new Date('2026-11-11T15:30:00.000Z');
  const utc = (iso: string) => new Date(iso);

  it('allows the whole of the day exactly limitDays back, and nothing before it', () => {
    // HANDOVER 7.2 states the limit in days and a date picker sends midnight, so the
    // earliest acceptable instant under a limit of 7 is 2026-11-04T00:00:00Z.
    expect(isBeyondBackdateLimit(utc('2026-11-04T00:00:00.000Z'), 7, 'UTC', now)).toBe(false);
    expect(isBeyondBackdateLimit(utc('2026-11-04T23:59:59.999Z'), 7, 'UTC', now)).toBe(false);
    expect(isBeyondBackdateLimit(utc('2026-11-03T23:59:59.999Z'), 7, 'UTC', now)).toBe(true);
  });

  it('counts calendar days, not elapsed milliseconds', () => {
    // Midnight 7 days back is 7 days and 15.5 hours before `now`: inside the limit as a
    // business date, outside it as elapsed time. This is the case that was wrong.
    const elapsedDays = (now.getTime() - utc('2026-11-04T00:00:00.000Z').getTime()) / 86_400_000;
    expect(elapsedDays).toBeGreaterThan(7);
    expect(isBeyondBackdateLimit(utc('2026-11-04T00:00:00.000Z'), 7, 'UTC', now)).toBe(false);
  });

  it('allows anything dated today when the limit is zero, and refuses yesterday', () => {
    expect(isBeyondBackdateLimit(now, 0, 'UTC', now)).toBe(false);
    expect(isBeyondBackdateLimit(utc('2026-11-11T00:00:00.000Z'), 0, 'UTC', now)).toBe(false);
    expect(isBeyondBackdateLimit(utc('2026-11-10T23:59:59.999Z'), 0, 'UTC', now)).toBe(true);
  });

  it('allows a far older date under a large limit', () => {
    // 365 days before 2026-11-11 is 2025-11-11, so that day is the earliest allowed one.
    expect(isBeyondBackdateLimit(utc('2025-11-11T00:00:00.000Z'), 365, 'UTC', now)).toBe(false);
    expect(isBeyondBackdateLimit(utc('2025-11-10T23:59:59.999Z'), 365, 'UTC', now)).toBe(true);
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
