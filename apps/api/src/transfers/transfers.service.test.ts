import { Prisma } from '@prisma/client';
import { TransferStatus } from '@raseed/shared';
import type { AuditService } from '../audit/audit.service';
import type { CorrectionsService } from '../movements/corrections.service';
import type { MovementsService } from '../movements/movements.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { ProjectAccessService } from '../projects/project-access.service';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import type { ValuationService } from '../valuation/valuation.service';
import { TransfersService } from './transfers.service';

/**
 * M24 final review minor 2 (D-195): `receive` recomputes only the destination ledgers that gained a TRANSFER_IN. A line
 * received at zero writes no row, and `recompute(..., { movementIds: [] })` would replay that ledger whole.
 */
describe('TransfersService.receive: the destination recomputes (M24 final review)', () => {
  const TRANSFER = 'tttttttt-0000-4000-8000-000000000001';
  const FROM = 'pppppppp-0000-4000-8000-000000000001';
  const TO = 'pppppppp-0000-4000-8000-000000000002';
  const ITEM_A = 'iiiiiiii-0000-4000-8000-00000000000a';
  const ITEM_B = 'iiiiiiii-0000-4000-8000-00000000000b';
  const LINE_A = 'llllllll-0000-4000-8000-00000000000a';
  const LINE_B = 'llllllll-0000-4000-8000-00000000000b';
  const dispatchedAt = new Date('2026-12-01T08:00:00Z');

  /** The service over mocks: line A (item A) and line B (item B), 5 sent each at 10. The view at the end throws `view`. */
  function world() {
    const lines = [
      { id: LINE_A, itemId: ITEM_A, sentQty: new Prisma.Decimal('5'), unitCost: new Prisma.Decimal('10') },
      { id: LINE_B, itemId: ITEM_B, sentQty: new Prisma.Decimal('5'), unitCost: new Prisma.Decimal('10') },
    ];
    const db = {
      $queryRaw: jest.fn(async () => [{ id: TRANSFER, status: TransferStatus.DISPATCHED, fromProjectId: FROM, toProjectId: TO, occurredAt: dispatchedAt }]),
      transferLine: { findMany: jest.fn(async () => lines), update: jest.fn(async () => ({})) },
      movement: { findFirst: jest.fn(async (q: { where: { transferLineId: string } }) => ({ id: `out-${q.where.transferLineId}` })) },
      transfer: {
        update: jest.fn(async () => ({ id: TRANSFER })),
        findFirst: jest.fn(async () => {
          throw new Error('view');
        }),
      },
    };
    const valuation = { lockLedgers: jest.fn(async () => new Map()), recompute: jest.fn(async () => ({})) };
    const movements = { insertMovement: jest.fn(async (_t: string, _d: string, input: { itemId: string }) => ({ id: `in-${input.itemId}` })) };
    const projects = { assertCanAccess: jest.fn(async () => undefined), assertWritable: jest.fn(async () => undefined) };
    const audit = { record: jest.fn(async () => undefined) };
    const service = new TransfersService(
      { db } as unknown as PrismaService,
      projects as unknown as ProjectAccessService,
      valuation as unknown as ValuationService,
      movements as unknown as MovementsService,
      {} as CorrectionsService,
      audit as unknown as AuditService,
    );
    const run = <T>(fn: () => Promise<T>) =>
      tenantStorage.run({ companyId: 'c', userId: 'u', role: 'STORES_MANAGER', homeProjectId: TO, db } as unknown as TenantContext, fn);
    return { service, valuation, movements, run };
  }

  it('a line received at zero leaves its ledger alone; the line received above zero recomputes from its TRANSFER_IN', async () => {
    const { service, valuation, movements, run } = world();
    const input = { occurredAt: new Date('2026-12-02T08:00:00Z'), lines: [{ lineId: LINE_A, receivedQty: '0' }, { lineId: LINE_B, receivedQty: '5' }] };
    await expect(run(() => service.receive(TRANSFER, input as never))).rejects.toThrow('view');
    expect(movements.insertMovement).toHaveBeenCalledTimes(1);
    expect(valuation.recompute.mock.calls).toEqual([[TO, ITEM_B, { movementIds: [`in-${ITEM_B}`] }]]);
  });

  it('every line received at zero recomputes nothing', async () => {
    const { service, valuation, run } = world();
    const input = { occurredAt: new Date('2026-12-02T08:00:00Z'), lines: [{ lineId: LINE_A, receivedQty: '0' }, { lineId: LINE_B, receivedQty: '0' }] };
    await expect(run(() => service.receive(TRANSFER, input as never))).rejects.toThrow('view');
    expect(valuation.recompute).not.toHaveBeenCalled();
  });
});
