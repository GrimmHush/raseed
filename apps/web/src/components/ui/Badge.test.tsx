import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Badge } from './Badge';

describe('Badge', () => {
  it('renders its text and differs per tone', () => {
    render(<><Badge tone="success">Ok</Badge><Badge tone="danger">Bad</Badge></>);
    expect(screen.getByText('Ok').className).not.toBe(screen.getByText('Bad').className);
  });
});
