import { Prisma } from '@prisma/client';
import type { LedgerMovement } from './replay';
import { toEngine } from './valuation.service';

/** D-035: custom fields never reach the valuation engine. */
describe('toEngine', () => {
  const row = {
    id: 'm1',
    type: 'RECEIPT',
    direction: 'IN',
    qty: new Prisma.Decimal('10'),
    unitPrice: new Prisma.Decimal('5'),
    pricePending: false,
    sourceUnitCost: null,
    voided: false,
    voidsMovementId: null,
    sourceMovementId: null,
    occurredAt: new Date(Date.UTC(2026, 0, 1)),
    createdAt: new Date(Date.UTC(2026, 0, 1)),
    unitCost: null,
    totalValue: null,
  } as const;

  it('copies no customFields key, even from a row that carries one', () => {
    const [out] = toEngine([{ ...row, customFields: { gate: 'A' } } as unknown as Parameters<typeof toEngine>[0][number]]);
    expect(out).toBeDefined();
    expect('customFields' in out!).toBe(false);
  });

  it('has no customFields in its output type', () => {
    const out = {} as ReturnType<typeof toEngine>[number];
    // @ts-expect-error the engine row type carries no customFields
    void out.customFields;
    const asEngine: LedgerMovement = out;
    expect(asEngine).toBeDefined();
  });
});
