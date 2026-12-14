import { describe, expect, it } from 'vitest';
import { addMoney, dec, mulMoney, roundMoney, roundQty, roundUnitCost, weightedAverage } from './money';

describe('weightedAverage', () => {
  it('reproduces the cement example from HANDOVER section 7.3', () => {
    // Receipt 100 bags @ 800 -> value 80,000
    let qty = dec(100);
    let avgCost = dec(800);
    expect(mulMoney(qty, avgCost).toString()).toBe('80000');

    // Receipt 50 bags @ 860 -> value 43,000
    const inQty = dec(50);
    const inUnitCost = dec(860);
    expect(mulMoney(inQty, inUnitCost).toString()).toBe('43000');

    // Average 150 bags @ 820 -> value 123,000
    avgCost = weightedAverage({ qty, avgCost, inQty, inUnitCost });
    qty = addMoney(qty, inQty);
    expect(qty.toString()).toBe('150');
    expect(avgCost.toString()).toBe('820');
    expect(mulMoney(qty, avgCost).toString()).toBe('123000');

    // Issue 60 bags @ 820 -> value 49,200
    const outQty = dec(60);
    expect(mulMoney(outQty, avgCost).toString()).toBe('49200');

    // Remaining 90 bags @ 820 -> value 73,800
    qty = dec(qty.minus(outQty));
    expect(qty.toString()).toBe('90');
    expect(mulMoney(qty, avgCost).toString()).toBe('73800');
  });

  it('adopts the incoming cost when opening stock is zero', () => {
    const avg = weightedAverage({ qty: dec(0), avgCost: dec(0), inQty: dec(40), inUnitCost: dec(125.5) });
    expect(avg.toString()).toBe('125.5');
  });

  it('keeps the existing average when the incoming quantity is zero', () => {
    const avg = weightedAverage({ qty: dec(10), avgCost: dec(30), inQty: dec(0), inUnitCost: dec(999) });
    expect(avg.toString()).toBe('30');
  });

  it('returns zero rather than NaN when both quantities are zero', () => {
    const avg = weightedAverage({ qty: dec(0), avgCost: dec(0), inQty: dec(0), inUnitCost: dec(0) });
    expect(avg.toString()).toBe('0');
  });

  it('rejects a negative incoming quantity', () => {
    expect(() =>
      weightedAverage({ qty: dec(1), avgCost: dec(1), inQty: dec(-1), inUnitCost: dec(1) }),
    ).toThrow('inQty must not be negative');
  });

  it('does not accumulate binary floating point error', () => {
    // 0.1 + 0.2 === 0.30000000000000004 in JS floats.
    const avg = weightedAverage({ qty: dec('0.1'), avgCost: dec('1'), inQty: dec('0.2'), inUnitCost: dec('1') });
    expect(avg.toString()).toBe('1');
    expect(addMoney('0.1', '0.2').toString()).toBe('0.3');
  });
});

describe('rounding', () => {
  it('rounds money to 2 decimal places, half up', () => {
    expect(roundMoney('10.005').toString()).toBe('10.01');
    expect(roundMoney('10.004').toString()).toBe('10');
  });

  it('rounds quantities to 3 decimal places', () => {
    expect(roundQty('1.23449').toString()).toBe('1.234');
    expect(roundQty('1.23450').toString()).toBe('1.235');
  });
});

describe('dec', () => {
  it('accepts strings, numbers and Decimals without precision loss', () => {
    expect(dec('123456789.123456789').toString()).toBe('123456789.123456789');
    expect(dec(42).toString()).toBe('42');
    expect(dec(dec('7')).toString()).toBe('7');
  });

  it('rejects a non-finite value instead of producing NaN', () => {
    expect(() => dec(Number.NaN)).toThrow('not a finite number');
    expect(() => dec('abc')).toThrow('not a finite number');
  });
});

describe('roundUnitCost (C1, D-118)', () => {
  it('roundUnitCost rounds half-up at 4 dp', () => {
    expect(roundUnitCost('1.00005').toString()).toBe('1.0001');
    // Half-up is away from zero: a negative half rounds down, never towards zero (that would be half-even's or
    // half-ceil's answer).
    expect(roundUnitCost('-1.00005').toString()).toBe('-1.0001');
    expect(roundUnitCost('1.00004999').toString()).toBe('1');
    // Half-even would give 1.0002 here.
    expect(roundUnitCost('1.00025').toString()).toBe('1.0003');
  });
});
