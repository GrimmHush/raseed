import { describe, expect, it } from 'vitest';
import { TABLE, TABLE_SCROLL_Y, TABLE_WRAP, TD, TD_NUM, THEAD_STICKY } from './table';

describe('table classes', () => {
  it('sets the text colour on the table, so a cell colour such as text-danger-700 is not overridden', () => {
    expect(TABLE).toContain('text-ink');
    expect(TD).not.toContain('text-ink');
    expect(TD_NUM).not.toContain('text-ink');
  });

  it('keeps sr-only header text inside the scroll wrapper, so it cannot widen the page', () => {
    // An absolutely positioned sr-only span escapes overflow-x-auto unless the wrapper is positioned.
    expect(TABLE_WRAP).toContain('relative');
  });

  it('THEAD_STICKY is sticky at the top with a background', () => {
    expect(THEAD_STICKY).toContain('sticky');
    expect(THEAD_STICKY).toContain('top-0');
    expect(THEAD_STICKY).toMatch(/\bbg-/);
  });

  it('TABLE_SCROLL_Y names the class index.css defines', () => {
    expect(TABLE_SCROLL_Y).toBe('table-scroll-y');
  });
});
