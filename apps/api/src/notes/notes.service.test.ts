import { inFirstOrder } from './notes.service';

const row = (id: string, replacesMovementId: string | null = null) => ({ id, replacesMovementId });
const order = (...rows: ReturnType<typeof row>[]) => inFirstOrder(rows).map((r) => r.id);

describe('inFirstOrder (D-244)', () => {
  it('a corrected line stays in its place, however often it was corrected', () => {
    expect(order(row('a'), row('b'), row('c'), row('a2', 'a'))).toEqual(['a', 'a2', 'b', 'c']);
    expect(order(row('a'), row('b'), row('c'), row('b2', 'b'), row('a2', 'a'), row('b3', 'b2'))).toEqual(['a', 'a2', 'b', 'b2', 'b3', 'c']);
  });

  it('a correction read without the line it replaced comes where it was recorded', () => {
    expect(order(row('a2', 'gone'), row('b'))).toEqual(['a2', 'b']);
  });
});
