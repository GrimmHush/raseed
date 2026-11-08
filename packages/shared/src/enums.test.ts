import { describe, expect, it } from 'vitest';
import { M1_MOVEMENT_TYPES, MovementType, fixedDirectionOf } from './enums';

describe('fixedDirectionOf', () => {
  it('is total: every movement type has an explicit entry, so a new type cannot default silently to IN', () => {
    const expected: Record<string, 'IN' | 'OUT' | null> = {
      OPENING_BALANCE: 'IN',
      RECEIPT: 'IN',
      ISSUE: 'OUT',
      RETURN_FROM_SITE: 'IN',
      RETURN_TO_SUPPLIER: 'OUT',
      TRANSFER_OUT: 'OUT',
      TRANSFER_IN: 'IN',
      ADJUSTMENT: null,
      VOID: null,
    };
    expect(Object.keys(expected).sort()).toEqual(Object.values(MovementType).sort());
    for (const type of Object.values(MovementType)) {
      expect(fixedDirectionOf(type), type).toBe(expected[type]);
    }
  });
  it('exposes exactly opening balance, receipt and issue over HTTP in M1', () => {
    expect([...M1_MOVEMENT_TYPES]).toEqual([
      MovementType.OPENING_BALANCE,
      MovementType.RECEIPT,
      MovementType.ISSUE,
    ]);
  });
});
