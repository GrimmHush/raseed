import { describe, expect, it } from 'vitest';
import { searchFold } from './search-fold';
import { SEARCH_FOLD_PAIRS } from './search-fold.fixtures';

describe('searchFold', () => {
  it('has a fixture table large enough to pin every rule', () => {
    expect(SEARCH_FOLD_PAIRS.length).toBeGreaterThanOrEqual(16);
  });

  it.each(SEARCH_FOLD_PAIRS.map(([input, folded]) => [JSON.stringify(input), input, folded]))(
    'folds %s',
    (_label, input, folded) => {
      expect(searchFold(input)).toBe(folded);
    },
  );

  it('is idempotent on every fixture', () => {
    for (const [, folded] of SEARCH_FOLD_PAIRS) expect(searchFold(folded)).toBe(folded);
  });

  it('makes the spellings an Arabic keyboard varies on equal', () => {
    expect(searchFold('أسمنت')).toBe(searchFold('اسمنت'));
    expect(searchFold('مؤشر')).toBe(searchFold('موشر'));
    expect(searchFold('بيئة')).toBe(searchFold('بييه'));
  });
});
