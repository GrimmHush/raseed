import { dec } from '@raseed/shared';
import { adjustmentFor, differenceOf, reviewKeyOf, valueOf } from './stock-count-figures';

const line = (counted: string, book: string, lineId = 'a') => ({ lineId, counted: dec(counted), book: dec(book) });

describe('stock count figures (D-243)', () => {
  it.each([
    ['97', '100', '-3', { direction: 'OUT', qty: '3' }],
    ['100.5', '100', '0.5', { direction: 'IN', qty: '0.5' }],
    ['0', '12.345', '-12.345', { direction: 'OUT', qty: '12.345' }],
    ['100', '100.000', '0', null],
    ['0', '0', '0', null],
  ])('counted %s against %s: difference %s', (counted, book, difference, adjustment) => {
    const l = line(counted, book);
    expect(differenceOf(l).toString()).toBe(difference);
    const made = adjustmentFor(l);
    expect(made && { direction: made.direction, qty: made.qty.toString() }).toEqual(adjustment);
  });

  it('a difference is worth its quantity at the cost, with its sign', () => {
    expect(valueOf(dec('-3'), '800').toString()).toBe('-2400');
    expect(valueOf(dec('2.5'), '0').toString()).toBe('0');
    expect(valueOf(dec('1'), '0.005').decimalPlaces()).toBeLessThanOrEqual(2);
  });

  it('the review key follows the counts and differences, not their order or how a number is written', () => {
    const key = reviewKeyOf([line('97', '100', 'a'), line('5', '5', 'b')]);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(reviewKeyOf([line('5.000', '5', 'b'), line('97.0', '100', 'a')])).toBe(key);
    for (const changed of [
      [line('96', '100', 'a'), line('5', '5', 'b')],
      [line('97', '99', 'a'), line('5', '5', 'b')],
      [line('97', '100', 'a')],
      [line('97', '100', 'b'), line('5', '5', 'a')],
    ]) {
      expect(reviewKeyOf(changed)).not.toBe(key);
    }
  });
});
