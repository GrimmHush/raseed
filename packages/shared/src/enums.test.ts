import { describe, expect, it } from 'vitest';
import { CORRECTABLE_TYPES, DEFAULT_TIMEZONE, ENTRY_MOVEMENT_TYPES, MovementType, countryForTimezone, fixedDirectionOf } from './enums';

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
  it('exposes the six entry types', () => {
    expect([...ENTRY_MOVEMENT_TYPES].sort()).toEqual(
      [
        MovementType.RECEIPT,
        MovementType.ISSUE,
        MovementType.RETURN_FROM_SITE,
        MovementType.RETURN_TO_SUPPLIER,
        MovementType.ADJUSTMENT,
        MovementType.OPENING_BALANCE,
      ].sort(),
    );
  });
  it('CORRECTABLE_TYPES excludes VOID, TRANSFER_OUT and TRANSFER_IN', () => {
    expect(CORRECTABLE_TYPES).not.toContain(MovementType.VOID);
    expect(CORRECTABLE_TYPES).not.toContain(MovementType.TRANSFER_OUT);
    expect(CORRECTABLE_TYPES).not.toContain(MovementType.TRANSFER_IN);
    expect(CORRECTABLE_TYPES).toHaveLength(6);
  });
});

describe('countryForTimezone (M15, C18, D-123)', () => {
  it('signup in Africa/Nairobi sets KE; another zone leaves null', () => {
    expect(countryForTimezone('Africa/Nairobi')).toBe('KE');
    expect(countryForTimezone(DEFAULT_TIMEZONE)).toBe('KE');
    for (const zone of ['Africa/Cairo', 'Europe/Istanbul', 'UTC', 'Africa/Kampala', '']) expect(countryForTimezone(zone)).toBeNull();
  });
});
