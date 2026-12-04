import { describe, expect, it } from 'vitest';
import { TABLE, TD, TD_NUM } from './table';

describe('table classes', () => {
  it('sets the text colour on the table, so a cell colour such as text-danger-700 is not overridden', () => {
    expect(TABLE).toContain('text-ink');
    expect(TD).not.toContain('text-ink');
    expect(TD_NUM).not.toContain('text-ink');
  });
});
