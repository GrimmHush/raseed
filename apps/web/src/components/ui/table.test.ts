import { describe, expect, it } from 'vitest';
import { STACK_LABEL, STACK_THEAD, STACK_THEAD_STICKY, STACK_TR, TABLE, TABLE_SCROLL_Y, TABLE_WRAP, TD, TD_NUM, THEAD_STICKY, cellLabel } from './table';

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

  it('stacked rows are a grid below sm and table rows from sm', () => {
    expect(STACK_TR).toMatch(/(^| )grid grid-cols-2( |$)/);
    expect(STACK_TR).toContain('sm:table-row');
  });

  it('the label is generated content, gone from sm up', () => {
    expect(STACK_LABEL).toContain('before:content-[attr(data-label)]');
    expect(STACK_LABEL).toContain('sm:before:content-none');
  });

  it('a stacked header is not displayed below sm, never merely visually hidden', () => {
    // A visually hidden header keeps the columns a card drops and its sort buttons take focus unseen (M23 final I1).
    for (const head of [STACK_THEAD, STACK_THEAD_STICKY]) {
      expect(head).toMatch(/(^| )hidden( |$)/);
      expect(head).toMatch(/(^| )sm:table-header-group( |$)/);
      expect(head).not.toMatch(/(^| )(sm:not-)?sr-only( |$)/);
    }
  });

  it('a stacked header sticks through sm:sticky', () => {
    expect(STACK_THEAD_STICKY).toContain('sm:sticky');
    expect(STACK_THEAD_STICKY).toContain('sm:top-0');
    expect(STACK_THEAD_STICKY).toMatch(/\bsm:bg-/);
  });
});

it('gives the label as data-label, which the card draws on its own line', () => {
  expect(cellLabel('Assigned')).toEqual({ 'data-label': 'Assigned' });
  expect(cellLabel('المخصص')).toEqual({ 'data-label': 'المخصص' });
});
