import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Card } from './Card';

describe('Card', () => {
  it('with a title is a region named by that title', () => {
    render(<Card title="Recent" actions={<button type="button">More</button>}>body</Card>);
    const region = screen.getByRole('region', { name: 'Recent' });
    expect(region).toHaveTextContent('body');
    expect(screen.getByRole('heading', { level: 2, name: 'Recent' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
  });

  it('without a title is not a region', () => {
    render(<Card>plain</Card>);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(screen.getByText('plain')).toBeInTheDocument();
  });
});
