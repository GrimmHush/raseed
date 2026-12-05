import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { StatTile } from './StatTile';

describe('StatTile', () => {
  it('with `to` is a link named by label and value', () => {
    render(<MemoryRouter><StatTile label="Open alerts" value="12" to="/alerts" /></MemoryRouter>);
    const link = screen.getByRole('link', { name: /Open alerts/ });
    expect(link).toHaveTextContent('12');
    expect(link).toHaveAttribute('href', '/alerts');
  });

  it('without `to` is not a link', () => {
    render(<StatTile label="Items" value="40" />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
  });
});
