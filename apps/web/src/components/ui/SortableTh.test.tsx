import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import { AnnounceContext } from './LiveAnnouncer';
import { SortableTh, useSortAnnouncer } from './SortableTh';
import type { SortState } from './sorting';

function head(sort: SortState | null, onSort = vi.fn(), align?: 'end') {
  render(
    <table>
      <thead>
        <tr>
          <SortableTh label="Name" sortKey="name" sort={sort} onSort={onSort} />
          <SortableTh label="Qty" sortKey="qty" sort={sort} onSort={onSort} align={align} />
        </tr>
      </thead>
    </table>,
  );
  return onSort;
}

describe('SortableTh', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });

  it('sets aria-sort only on the sorted column', () => {
    head({ key: 'name', dir: 'asc' });
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getByRole('columnheader', { name: 'Qty' })).not.toHaveAttribute('aria-sort');
  });

  it('says descending when it is', () => {
    head({ key: 'qty', dir: 'desc' });
    expect(screen.getByRole('columnheader', { name: 'Qty' })).toHaveAttribute('aria-sort', 'descending');
  });

  it('sets no aria-sort anywhere when nothing is sorted', () => {
    head(null);
    for (const th of screen.getAllByRole('columnheader')) expect(th).not.toHaveAttribute('aria-sort');
  });

  it('the button is named by the label alone', () => {
    head({ key: 'name', dir: 'asc' });
    expect(screen.getByRole('button', { name: 'Name' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Qty' })).toBeInTheDocument();
  });

  it('clicking calls onSort with its key', async () => {
    const onSort = head(null);
    await userEvent.click(screen.getByRole('button', { name: 'Qty' }));
    expect(onSort).toHaveBeenCalledWith('qty');
  });

  it('an end-aligned header aligns its button to the end', () => {
    head(null, vi.fn(), 'end');
    expect(screen.getByRole('button', { name: 'Qty' })).toHaveClass('justify-end', 'text-end');
    expect(screen.getByRole('button', { name: 'Name' })).toHaveClass('justify-start', 'text-start');
  });

  it('pads the button, not the header cell, so the label lines up with the column body', () => {
    head(null);
    const th = screen.getByRole('columnheader', { name: 'Name' });
    expect(th.className).not.toMatch(/(^|\s)p[xy]?-/);
    expect(screen.getByRole('button', { name: 'Name' })).toHaveClass('px-3', 'py-2', 'w-full');
  });

  it('passes an explicit role through for a stacked table', () => {
    render(<table><thead><tr><SortableTh label="Name" sortKey="n" sort={null} onSort={() => undefined} role="columnheader" /></tr></thead></table>);
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument();
  });
});

describe('useSortAnnouncer', () => {
  function Probe({ dir }: { dir: 'asc' | 'desc' }) {
    const say = useSortAnnouncer();
    return <button type="button" onClick={() => say('Name', dir)}>go</button>;
  }

  beforeEach(async () => {
    await initI18n();
  });

  it('announces the column and direction in English and Arabic', async () => {
    const announce = vi.fn();
    await setLocale('en');
    const { unmount } = render(<AnnounceContext.Provider value={announce}><Probe dir="desc" /></AnnounceContext.Provider>);
    await userEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(announce).toHaveBeenLastCalledWith('Sorted by Name, descending');
    unmount();
    await act(() => setLocale('ar'));
    const second = render(<AnnounceContext.Provider value={announce}><Probe dir="asc" /></AnnounceContext.Provider>);
    await userEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(announce).toHaveBeenLastCalledWith('مرتب حسب Name، تصاعديًا');
    second.unmount();
    await setLocale('en');
  });
});
