import { planLineMatches } from './plan-matching';

const line = (block: string | null, element: string | null) => ({ block, element });
const tags = (block: string | null, element: string | null) => ({ block, element });

/** Review Focus 2: plan matching with absent fields (D-026). */
describe('planLineMatches', () => {
  it('an issue to block A counts toward (item, A) and (item, no block), never (item, B)', () => {
    expect(planLineMatches(line('Block A', null), tags('Block A', null))).toBe(true);
    expect(planLineMatches(line(null, null), tags('Block A', null))).toBe(true);
    expect(planLineMatches(line('Block B', null), tags('Block A', null))).toBe(false);
  });

  it('a line with no block counts every block, and one with no element every element', () => {
    expect(planLineMatches(line(null, null), tags('Block B', 'slab'))).toBe(true);
    expect(planLineMatches(line('Block B', null), tags('Block B', 'columns'))).toBe(true);
    expect(planLineMatches(line(null, 'slab'), tags('Block C', 'slab'))).toBe(true);
  });

  it('a line that sets both fields needs both equal', () => {
    expect(planLineMatches(line('Block B', 'slab'), tags('Block B', 'slab'))).toBe(true);
    expect(planLineMatches(line('Block B', 'slab'), tags('Block B', 'columns'))).toBe(false);
    expect(planLineMatches(line('Block B', 'slab'), tags('Block A', 'slab'))).toBe(false);
  });

  it('an issue (or an unsourced return) with no tags counts only toward the line that sets neither field', () => {
    expect(planLineMatches(line(null, null), tags(null, null))).toBe(true);
    expect(planLineMatches(line('Block A', null), tags(null, null))).toBe(false);
    expect(planLineMatches(line(null, 'slab'), tags(null, null))).toBe(false);
    expect(planLineMatches(line('Block A', 'slab'), tags('Block A', null))).toBe(false);
  });

  it('compares block and element case-insensitively (ruling M3a-R14): with empty lists, issues keep free-text spellings', () => {
    expect(planLineMatches(line('Block A', null), tags('block a', null))).toBe(true);
    expect(planLineMatches(line(null, 'Slab'), tags('Block A', 'SLAB'))).toBe(true);
    expect(planLineMatches(line('Block A', 'slab'), tags('BLOCK A', 'columns'))).toBe(false);
    expect(planLineMatches(line('Block A', null), tags('Block B', null))).toBe(false);
  });
});
