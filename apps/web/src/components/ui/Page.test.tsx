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
    // Every width starts at the same edge (D-222): only the box inside differs.
    expect(mains[0]).toHaveClass('mx-auto', 'w-full', 'max-w-7xl', 'p-4', 'sm:p-6');
    expect(mains[0]!.firstElementChild).toHaveClass(cls, 'space-y-6');
    expect(mains[0]).not.toHaveAttribute('aria-busy');
  });

  it('says it is busy', () => {
    render(<Page width="reading" busy>x</Page>);
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('aria-busy', 'true');
  });
});
