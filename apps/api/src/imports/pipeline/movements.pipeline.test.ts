import { HttpStatus } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';
import type { ImportedMovement } from '../../movements/movements.service';
import { previewRow, writeImportedLedgers } from './ledger-import';
import { matchMovementType, movementColumn, storedColumns } from './movements.pipeline';
import { swappedDateIssues } from './row-schema';

const P = '11111111-1111-4111-8111-111111111111';
const I1 = '22222222-2222-4222-8222-222222222222';
const I2 = '33333333-3333-4333-8333-333333333333';

function receipt(id: string, itemId: string, unitPrice?: string): ImportedMovement {
  return { id, entry: { type: 'RECEIPT', input: { projectId: P, itemId, qty: '10.0004', occurredAt: new Date('2026-08-20T21:00:00.001Z'), ...(unitPrice ? { unitPrice } : {}) } } };
}
function issueRow(id: string, itemId: string): ImportedMovement {
  return { id, entry: { type: 'ISSUE', input: { projectId: P, itemId, qty: '4', occurredAt: new Date('2026-08-20T21:00:00.002Z') } } };
}

describe('matchMovementType (D-041)', () => {
  it('reads the code or the en or ar label, case- and space-insensitive', () => {
    expect(matchMovementType('ISSUE')).toBe('ISSUE');
    expect(matchMovementType(' issue ')).toBe('ISSUE');
    expect(matchMovementType('صرف')).toBe('ISSUE');
    expect(matchMovementType('Return  from site')).toBe('RETURN_FROM_SITE');
    expect(matchMovementType('مرتجع إلى المورد')).toBe('RETURN_TO_SUPPLIER');
    expect(matchMovementType('adjustment_out')).toBe('ADJUSTMENT_OUT');
    expect(matchMovementType('تسوية واردة')).toBe('ADJUSTMENT_IN');
  });

  it('refuses transfers, the plain ADJUSTMENT and anything else', () => {
    for (const v of ['TRANSFER_IN', 'TRANSFER_OUT', 'ADJUSTMENT', 'OPENING_BALANCE', 'VOID', 'تسوية', 'receipts']) expect(matchMovementType(v)).toBeNull();
  });
});

describe('movementColumn', () => {
  it('names the template column a create schema path refers to', () => {
    expect(movementColumn(['occurredAt'])).toBe('date');
    expect(movementColumn(['itemId'])).toBe('itemCode');
    expect(movementColumn(['projectId'])).toBeNull();
    expect(movementColumn(['unitCost'])).toBe('unitPrice');
    expect(movementColumn(['reason'])).toBe('note');
    expect(movementColumn(['returnNote'])).toBe('note');
    expect(movementColumn(['direction'])).toBe('type');
    expect(movementColumn(['customFields', 'batch'])).toBe('batch');
    expect(movementColumn(['supplier'])).toBe('supplier');
  });
});

describe('previewRow', () => {
  it('replays a planned row as the write stores it (entryFor, roundQty)', () => {
    const at = new Date('2026-08-20T21:00:00.001Z');
    expect(previewRow(3, receipt('m1', I1), at)).toMatchObject({ row: 3, id: 'm1', type: 'RECEIPT', direction: 'IN', qty: '10', unitPrice: null, pricePending: true });
    expect(previewRow(4, receipt('m2', I1, '12.5'), at)).toMatchObject({ unitPrice: '12.5', pricePending: false });
    expect(previewRow(5, issueRow('m3', I2), at)).toMatchObject({ direction: 'OUT', unitPrice: null, pricePending: false, sourceMovementId: null });
  });
});

describe('writeImportedLedgers (D-043, A3 backstop)', () => {
  const plan = { keys: [{ projectId: P, itemId: I1 }, { projectId: P, itemId: I2 }], rows: [receipt('m1', I1), receipt('m2', I1), issueRow('m3', I2), issueRow('m4', I2)] };

  function deps() {
    const calls: string[] = [];
    return {
      calls,
      movements: { insertImportedMovements: jest.fn(async (rows: readonly ImportedMovement[]) => (calls.push('insert'), rows.length)) },
      valuation: {
        recompute: jest.fn(async (_p: string, itemId: string) => (calls.push(`recompute:${itemId}`), {}) as never),
        assertNoNewNegatives: jest.fn(async () => void calls.push('assert')),
      },
    };
  }

  it('with acceptNegative, writes then recomputes each touched ledger once', async () => {
    const d = deps();
    await expect(writeImportedLedgers(d.movements, d.valuation, plan, { acceptNegative: true, jobId: 'job-1' })).resolves.toBe(4);
    expect(d.calls).toEqual(['insert', `recompute:${I1}`, `recompute:${I2}`]);
    expect(d.valuation.assertNoNewNegatives).not.toHaveBeenCalled();
    // C24: the rows are written tagged with the job.
    expect(d.movements.insertImportedMovements).toHaveBeenCalledWith(plan.rows, 'job-1');
    // Task 5 minor 3: each ledger is told only its own rows, where its replay may resume (D-195).
    expect(d.valuation.recompute.mock.calls).toEqual([
      [P, I1, { movementIds: ['m1', 'm2'] }],
      [P, I2, { movementIds: ['m3', 'm4'] }],
    ]);
  });

  it('without it, judges the recomputed ledgers against the written ids, as a row-by-row write is', async () => {
    const d = deps();
    await writeImportedLedgers(d.movements, d.valuation, plan, { acceptNegative: false, jobId: 'job-1' });
    expect(d.calls).toEqual(['insert', 'assert']);
    expect(d.movements.insertImportedMovements).toHaveBeenCalledWith(plan.rows, 'job-1');
    expect(d.valuation.assertNoNewNegatives).toHaveBeenCalledWith({ keys: plan.keys, insertedIds: ['m1', 'm2', 'm3', 'm4'], voidedIds: [], replaces: [] });
  });

  it('an added position the preview missed refuses the commit with IMPORT_NEGATIVE_NOT_ACCEPTED', async () => {
    const d = deps();
    d.valuation.assertNoNewNegatives.mockRejectedValueOnce(
      DomainException.conflict(ERROR_CODES.INSUFFICIENT_STOCK, { projectId: P, itemId: I2, negativeAt: ['m4'], addedAt: ['m4'] }),
    );
    const error = await writeImportedLedgers(d.movements, d.valuation, plan, { acceptNegative: false, jobId: 'job-1' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainException);
    expect((error as DomainException).code).toBe(ERROR_CODES.IMPORT_NEGATIVE_NOT_ACCEPTED);
    expect((error as DomainException).getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect((error as DomainException).details).toEqual({ id: 'job-1', projectId: P, itemId: I2, negativeAt: ['m4'], addedAt: ['m4'], backstop: true });
  });

  it('any other failure passes through unchanged', async () => {
    const d = deps();
    const boom = new Error('db down');
    d.valuation.assertNoNewNegatives.mockRejectedValueOnce(boom);
    await expect(writeImportedLedgers(d.movements, d.valuation, plan, { acceptNegative: false, jobId: 'job-1' })).rejects.toBe(boom);
  });
});

describe('storedColumns with swappedDateIssues (Ruling T8-d)', () => {
  const row = { row: 4, cells: { date: { t: 'd' as const, v: '2026-08-03' }, expiryDate: { t: 'd' as const, v: '2027-03-01' } }, custom: {} };
  const flagged = (type: Parameters<typeof storedColumns>[0]) => swappedDateIssues(row, storedColumns(type), new Set()).map((i) => i.column);

  it('flags the expiry date only on a RECEIPT, which stores it; the date on every row', () => {
    expect(flagged('RECEIPT')).toEqual(['date', 'expiryDate']);
    // An ISSUE does not store an expiry: its value is NOT_FOR_TYPE, one warning is enough.
    expect(flagged('ISSUE')).toEqual(['date']);
    expect(flagged('ADJUSTMENT_IN')).toEqual(['date']);
    // A type the import cannot read stores nothing it knows of beyond the base columns.
    expect(flagged(null)).toEqual(['date']);
  });
});
