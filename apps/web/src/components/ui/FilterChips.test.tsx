import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import { FilterChips } from './FilterChips';

const [A, B, C] = [
  { key: 'a', label: 'Status', value: 'In transit' },
  { key: 'b', label: 'Project', value: 'Depot' },
  { key: 'c', label: 'Direction', value: 'Incoming' },
];
const ALL = [A, B, C];

function Host({ initial = ALL, clearAll = true }: { initial?: typeof ALL; clearAll?: boolean }) {
  const [chips, setChips] = useState(initial);
  return (
    <>
      <input id="first" aria-label="first" />
      <FilterChips
        label="Active filters"
        emptyFocusId="first"
        chips={chips.map((c) => ({ ...c, onRemove: () => setChips((all) => all.filter((x) => x.key !== c.key)) }))}
        onClearAll={clearAll ? () => setChips([]) : undefined}
      />
    </>
  );
}

/** A parent whose removal lands late: one render with the chip still there, then the removal (a router transition). */
function LateHost({ initial }: { initial: typeof ALL }) {
  const [chips, setChips] = useState(initial);
  const [, setRenders] = useState(0);
  const late = (change: (all: typeof ALL) => typeof ALL) => {
    setRenders((n) => n + 1);
    setTimeout(() => setChips(change), 20);
  };
  return (
    <>
      <input id="first" aria-label="first" />
      <FilterChips
        label="Active filters"
        emptyFocusId="first"
        chips={chips.map((c) => ({ ...c, onRemove: () => late((all) => all.filter((x) => x.key !== c.key)) }))}
        onClearAll={() => late(() => [])}
      />
    </>
  );
}

const settle = () => act(() => new Promise<void>((r) => { setTimeout(r, 50); }));

describe('FilterChips', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('renders nothing without chips', () => {
    const { container } = render(<Host initial={[]} />);
    expect(container.querySelector('ul')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it("a chip's accessible name says what it removes", () => {
    render(<Host />);
    expect(screen.getByRole('list', { name: 'Active filters' })).toBeInTheDocument();
    const chip = screen.getByRole('button', { name: 'Remove filter Status: \u2068In transit\u2069' });
    expect(chip.querySelector('bdi')).toHaveTextContent('In transit');
  });

  it("a chip's accessible name is Arabic", async () => {
    await setLocale('ar');
    render(<Host />);
    expect(screen.getByRole('button', { name: 'إزالة عامل التصفية Status: \u2068In transit\u2069' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'مسح الكل' })).toBeInTheDocument();
  });

  it('removing a chip moves focus to the next chip', async () => {
    render(<Host />);
    await userEvent.click(screen.getByRole('button', { name: /Remove filter Status/ }));
    expect(screen.getByRole('button', { name: /Remove filter Project/ })).toHaveFocus();
  });

  it('removing the last of the chips falls back to the previous chip', async () => {
    render(<Host />);
    await userEvent.click(screen.getByRole('button', { name: /Remove filter Direction/ }));
    expect(screen.getByRole('button', { name: /Remove filter Project/ })).toHaveFocus();
  });

  it('removing the last chip moves focus to the empty-focus target', async () => {
    render(<Host initial={[A]} />);
    await userEvent.click(screen.getByRole('button', { name: /Remove filter Status/ }));
    expect(screen.getByLabelText('first')).toHaveFocus();
  });

  // Final review m1: a render before the removal lands must not spend the focus decision.
  it('a removal that lands a render late still moves focus to the empty-focus target', async () => {
    render(<LateHost initial={[A]} />);
    await userEvent.click(screen.getByRole('button', { name: /Remove filter Status/ }));
    await settle();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByLabelText('first')).toHaveFocus();
  });

  it('a removal that lands a render late still moves focus to the next chip', async () => {
    render(<LateHost initial={ALL} />);
    await userEvent.click(screen.getByRole('button', { name: /Remove filter Status/ }));
    await settle();
    expect(screen.getByRole('button', { name: /Remove filter Project/ })).toHaveFocus();
  });

  it('a Clear all that lands a render late still moves focus to the empty-focus target', async () => {
    render(<LateHost initial={[A, B]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await settle();
    expect(screen.getByLabelText('first')).toHaveFocus();
  });

  it('clear all appears from two chips', async () => {
    const { unmount } = render(<Host initial={[A]} />);
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
    unmount();
    render(<Host initial={[A, B]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByLabelText('first')).toHaveFocus();
  });
});
