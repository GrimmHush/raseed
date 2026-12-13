import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BarChart } from './BarChart';

const rows = [
  { id: 'a', label: 'Cement', value: '120', display: '120 bag' },
  { id: 'b', label: 'Sand', value: '30', display: '30 bag' },
];
const headers = { item: 'Item', value: 'Issued' };
const LTR = 'ltr' as const;

describe('BarChart', () => {
  it('svg is hidden from assistive tech and a table carries the values', () => {
    const { container } = render(<BarChart rows={rows} dir={LTR} caption="Most requested items" headers={headers} emptyText="None" />);
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(2);
    svgs.forEach((svg) => {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg).not.toHaveAttribute('role');
    });
    expect(screen.queryByRole('img')).toBeNull();

    const table = screen.getByRole('table', { name: 'Most requested items' });
    expect(within(table).getByRole('columnheader', { name: 'Item' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Issued' })).toBeInTheDocument();
    const cement = within(table).getByRole('rowheader', { name: 'Cement' }).closest('tr')!;
    expect(within(cement).getByRole('cell')).toHaveTextContent(/^120 bag$/);
    const sand = within(table).getByRole('rowheader', { name: 'Sand' }).closest('tr')!;
    expect(within(sand).getByRole('cell')).toHaveTextContent(/^30 bag$/);
  });

  it('colours the bar with the brand token class, not a hex fill', () => {
    render(<BarChart rows={rows} dir={LTR} caption="c" headers={headers} emptyText="None" />);
    const [bar] = screen.getAllByTestId('bar');
    expect(bar).toHaveClass('fill-brand-700');
    expect(bar).not.toHaveAttribute('fill');
  });

  it('shows the empty text, and no table, when there are no rows', () => {
    render(<BarChart rows={[]} dir={LTR} caption="c" headers={headers} emptyText="None" />);
    expect(screen.getByText('None')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
