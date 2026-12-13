import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Input } from './Input';

describe('Input direction', () => {
  it('free-text inputs default to dir=auto', () => {
    // A name typed in Latin script inside the Arabic UI (or the reverse) reads in its own direction.
    render(<Input aria-label="name" />);
    expect(screen.getByLabelText('name')).toHaveAttribute('dir', 'auto');
  });

  it('ltr inputs stay dir=ltr', () => {
    render(<Input aria-label="email" ltr />);
    expect(screen.getByLabelText('email')).toHaveAttribute('dir', 'ltr');
  });

  it('type=number and inputMode=decimal are ltr', () => {
    render(
      <>
        <Input aria-label="number" type="number" />
        <Input aria-label="decimal" inputMode="decimal" />
      </>,
    );
    expect(screen.getByLabelText('number')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByLabelText('decimal')).toHaveAttribute('dir', 'ltr');
  });
});
