import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { SegmentedControl } from './SegmentedControl';

const OPTIONS = [
  { value: 'A', label: 'Alpha' },
  { value: 'B', label: 'Bravo' },
  { value: 'C', label: 'Charlie' },
];

function Harness({ dir, initial = 'A' }: { dir?: 'ltr' | 'rtl'; initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div dir={dir}>
      <SegmentedControl name="seg" label="Kind" value={value} onChange={setValue} options={OPTIONS} />
      <output data-testid="value">{value}</output>
    </div>
  );
}

const radio = (name: string) => screen.getByRole('radio', { name });

describe('SegmentedControl', () => {
  afterEach(() => { document.documentElement.dir = ''; });

  it('is a labelled radiogroup of 44px options, with only the checked one in the tab order', () => {
    render(<Harness />);
    expect(screen.getByRole('radiogroup', { name: 'Kind' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(radio('Alpha')).toHaveAttribute('aria-checked', 'true');
    expect(radio('Bravo')).toHaveAttribute('aria-checked', 'false');
    expect(radio('Alpha')).toHaveAttribute('tabindex', '0');
    expect(radio('Bravo')).toHaveAttribute('tabindex', '-1');
    expect(radio('Charlie')).toHaveAttribute('tabindex', '-1');
    for (const r of screen.getAllByRole('radio')) expect(r.className).toContain('min-h-11');
  });

  it('a click chooses, and the tab stop follows the choice', async () => {
    const u = userEvent.setup();
    render(<Harness />);
    await u.click(radio('Charlie'));
    expect(screen.getByTestId('value')).toHaveTextContent('C');
    expect(radio('Charlie')).toHaveAttribute('tabindex', '0');
    expect(radio('Alpha')).toHaveAttribute('tabindex', '-1');
  });

  it('in ltr, Right moves to the next option and Left to the previous, wrapping, and the focus moves with the choice', async () => {
    const u = userEvent.setup();
    render(<Harness dir="ltr" />); // logical-css-ignore: the direction is what this test pins
    await u.tab();
    expect(radio('Alpha')).toHaveFocus();
    await u.keyboard('{ArrowRight}');
    expect(screen.getByTestId('value')).toHaveTextContent('B');
    expect(radio('Bravo')).toHaveFocus();
    await u.keyboard('{ArrowRight}{ArrowRight}');
    expect(screen.getByTestId('value')).toHaveTextContent('A');
    await u.keyboard('{ArrowLeft}');
    expect(screen.getByTestId('value')).toHaveTextContent('C');
    expect(radio('Charlie')).toHaveFocus();
  });

  it('in rtl, Left moves to the next option (it is further along to the left) and Right to the previous', async () => {
    const u = userEvent.setup();
    render(<Harness dir="rtl" />);
    await u.tab();
    await u.keyboard('{ArrowLeft}');
    expect(screen.getByTestId('value')).toHaveTextContent('B');
    expect(radio('Bravo')).toHaveFocus();
    await u.keyboard('{ArrowRight}');
    expect(screen.getByTestId('value')).toHaveTextContent('A');
    await u.keyboard('{ArrowRight}');
    expect(screen.getByTestId('value')).toHaveTextContent('C');
  });

  it('follows the page direction when no nearer element sets one', async () => {
    document.documentElement.dir = 'rtl';
    const u = userEvent.setup();
    const seen: string[] = [];
    render(<SegmentedControl name="s" label="Kind" value="A" onChange={(v) => seen.push(v)} options={OPTIONS} />);
    radio('Alpha').focus();
    await u.keyboard('{ArrowLeft}');
    expect(seen).toEqual(['B']);
  });

  it('Up and Down move in document order in both directions; Home and End jump to the ends', async () => {
    const u = userEvent.setup();
    render(<Harness dir="rtl" initial="B" />);
    radio('Bravo').focus();
    await u.keyboard('{ArrowDown}');
    expect(screen.getByTestId('value')).toHaveTextContent('C');
    await u.keyboard('{ArrowUp}{ArrowUp}');
    expect(screen.getByTestId('value')).toHaveTextContent('A');
    await u.keyboard('{End}');
    expect(screen.getByTestId('value')).toHaveTextContent('C');
    await u.keyboard('{Home}');
    expect(screen.getByTestId('value')).toHaveTextContent('A');
    expect(radio('Alpha')).toHaveFocus();
  });

  it('hides the label visually but keeps the group named', () => {
    render(<SegmentedControl name="s" label="Kind" labelHidden value="A" onChange={() => undefined} options={OPTIONS} />);
    expect(screen.getByRole('radiogroup', { name: 'Kind' })).toBeInTheDocument();
    expect(screen.getByText('Kind')).toHaveClass('sr-only');
  });

  it('shows the label by default', () => {
    render(<SegmentedControl name="s" label="Kind" value="A" onChange={() => undefined} options={OPTIONS} />);
    expect(screen.getByText('Kind')).not.toHaveClass('sr-only');
  });

  it('the toggle variant keeps roving tabindex', async () => {
    const u = userEvent.setup();
    function Toggle() {
      const [value, setValue] = useState('A');
      return <SegmentedControl name="t" label="Kind" labelHidden variant="toggle" value={value} onChange={setValue} options={OPTIONS.slice(0, 2)} />;
    }
    render(<Toggle />);
    expect(radio('Alpha')).toHaveAttribute('tabindex', '0');
    expect(radio('Bravo')).toHaveAttribute('tabindex', '-1');
    // No layout here, so no thumb: the checked option draws its own white face and teal edge.
    expect(radio('Alpha').className).toContain('ring-brand-700');
    expect(radio('Bravo').className).not.toContain('ring-brand-700');
    expect(radio('Alpha').className).toContain('min-h-11');
    await u.tab();
    await u.keyboard('{ArrowRight}');
    expect(radio('Bravo')).toHaveFocus();
    expect(radio('Bravo')).toHaveAttribute('tabindex', '0');
    expect(radio('Alpha')).toHaveAttribute('tabindex', '-1');
  });

  it('with no option checked, the first one is the tab stop', () => {
    render(<SegmentedControl name="s" label="Kind" value="Z" onChange={() => undefined} options={OPTIONS} />);
    expect(radio('Alpha')).toHaveAttribute('tabindex', '0');
    expect(screen.getAllByRole('radio').every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
  });
});
