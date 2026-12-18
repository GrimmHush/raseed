import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Page } from './Page';

describe('Page', () => {
  it.each([
    ['data', 'max-w-7xl'],
    ['reading', 'max-w-5xl'],
    ['form', 'max-w-xl'],
  ] as const)('renders one main#main for width %s with %s', (width, cls) => {
    render(<Page width={width}><h1>Title</h1></Page>);
    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    expect(mains[0]).toHaveAttribute('id', 'main');
    expect(mains[0]).toHaveClass(cls, 'mx-auto', 'w-full', 'space-y-6', 'p-4', 'sm:p-6');
    expect(mains[0]).not.toHaveAttribute('aria-busy');
  });

  it('passes busy and extra classes through', () => {
    render(<Page width="reading" busy className="space-y-4">x</Page>);
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('aria-busy', 'true');
    expect(main).toHaveClass('space-y-4', 'max-w-5xl');
  });
});
