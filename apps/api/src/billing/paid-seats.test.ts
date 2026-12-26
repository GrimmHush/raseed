import { keepPaid } from './paid-seats';

const p = (id: string, extraSeats: number, free: number) => ({ id, extraSeats, free });

describe('keepPaid (D-233)', () => {
  it('changes nothing when what is held was paid for, or more was', () => {
    expect(keepPaid([p('a', 2, 2)], 2)).toEqual([]);
    expect(keepPaid([p('a', 2, 2)], 5)).toEqual([]);
    expect(keepPaid([], 1)).toEqual([]);
  });

  it('takes seats nobody uses first, whichever project they are in', () => {
    expect(keepPaid([p('a', 2, 0), p('b', 3, 3)], 3)).toEqual([{ id: 'b', from: 3, to: 1 }]);
  });

  it('then takes seats in use, down to what was paid', () => {
    expect(keepPaid([p('a', 2, 1), p('b', 3, 0)], 1)).toEqual([{ id: 'a', from: 2, to: 0 }, { id: 'b', from: 3, to: 1 }]);
  });

  it('a project already over its seats has none free, and more free than extra counts as the extra', () => {
    expect(keepPaid([p('a', 2, -1), p('b', 1, 4)], 2)).toEqual([{ id: 'b', from: 1, to: 0 }]);
  });
});
