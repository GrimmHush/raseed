import { describe, expect, it } from 'vitest';
import { decimalString, positiveDecimalString } from './decimal';

// The widest value a Decimal(18, s) column holds is (18 - s) integer digits and s
// decimal places. These pin schema and column together: Movement.totalValue is
// (18,2), qty/minQty (18,3), unitPrice/unitCost/avgCost (18,4).
describe.each([2, 3, 4])('decimalString(%i)', (dp) => {
  const intDigits = 18 - dp;
  const widest = `${'9'.repeat(intDigits)}.${'9'.repeat(dp)}`;
  it('accepts the widest value its column holds', () => {
    expect(decimalString(dp).safeParse(widest).success).toBe(true);
  });
  it('rejects one more integer digit', () => {
    expect(decimalString(dp).safeParse(`9${widest}`).success).toBe(false);
  });
  it('rejects one more decimal place', () => {
    expect(decimalString(dp).safeParse(`${widest}9`).success).toBe(false);
  });
});

describe('positiveDecimalString', () => {
  it('rejects zero and accepts a positive value', () => {
    expect(positiveDecimalString(3).safeParse('0.000').success).toBe(false);
    expect(positiveDecimalString(3).safeParse('0.001').success).toBe(true);
  });
});
