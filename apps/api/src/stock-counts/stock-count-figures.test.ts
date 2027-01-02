import { dec } from '@raseed/shared';
import { adjustmentFor, countedMoment, differenceOf, reviewKeyOf } from './stock-count-figures';

const line = (counted: string, book: string, lineId = 'a', value = '0') => ({ lineId, counted: dec(counted), book: dec(book), value: dec(value) });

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

  const NOW = Date.parse('2027-01-01T10:05:00.000Z');
  it.each([
    ['without a time of sending, as it arrived', undefined, 5_000, -5_000],
    ['long on its way', -30_000, 1_000, -31_000],
    ['sent further back than a save can be', -600_000, 1_000, -1_000],
    ['sent a little ahead of this clock, counted long before', 400, 60_400, -60_000],
    ['sent a little ahead of this clock, counted just now: not after it arrived', 400, 0, 0],
    ['before the count was started', 0, 5 * 3_600_000, -3_600_000],
  ])('a line counted %s', (_name, sentAt, agoMs, expected) => {
    const at = countedMoment({ now: NOW, sentAt: sentAt === undefined ? undefined : NOW + sentAt, agoMs, startedAt: NOW - 3_600_000 });
    expect(at.getTime() - NOW).toBe(expected);
  });

  it('the review key follows the counts, the differences and their value, not their order or how a number is written', () => {
    const key = reviewKeyOf([line('97', '100', 'a'), line('5', '5', 'b')]);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(reviewKeyOf([line('5.000', '5', 'b'), line('97.0', '100', 'a')])).toBe(key);
    for (const changed of [
      [line('96', '100', 'a'), line('5', '5', 'b')],
      [line('97', '99', 'a'), line('5', '5', 'b')],
      [line('97', '100', 'a')],
      [line('97', '100', 'a', '-3'), line('5', '5', 'b')],
      [line('97', '100', 'b'), line('5', '5', 'a')],
    ]) {
      expect(reviewKeyOf(changed)).not.toBe(key);
    }
  });
});
