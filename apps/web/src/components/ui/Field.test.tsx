import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Field } from './Field';
import { Input } from './Input';

describe('Field', () => {
  it('points aria-describedby at the real hint and error elements', () => {
    render(
      <Field id="pw" label="Password" hint="At least 12 characters" error="Check this field">
        <Input name="pw" />
      </Field>,
    );
    const input = screen.getByLabelText('Password');
    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids).toEqual(['pw-hint', 'pw-error']);
    // Each id must resolve to the element carrying that text, not just exist as a string.
    expect(document.getElementById(ids[0]!)).toHaveTextContent('At least 12 characters');
    expect(document.getElementById(ids[1]!)).toHaveTextContent('Check this field');
    expect(input).toHaveAccessibleDescription('At least 12 characters Check this field');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('keeps the hint visible when an error is shown', () => {
    render(
      <Field id="pw" label="Password" hint="At least 12 characters" error="Check this field">
        <Input name="pw" />
      </Field>,
    );
    expect(screen.getByText('At least 12 characters')).toBeVisible();
    expect(screen.getByText('Check this field')).toBeVisible();
  });

  it('describes only what exists', () => {
    render(<Field id="a" label="Name"><Input name="a" /></Field>);
    const input = screen.getByLabelText('Name');
    expect(input).not.toHaveAttribute('aria-describedby');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('links the label to the control it wraps', () => {
    render(<Field id="x" label="Email" hint="h"><Input name="x" /></Field>);
    expect(screen.getByLabelText('Email')).toHaveAttribute('id', 'x');
  });
});
