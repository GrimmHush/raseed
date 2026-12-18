import { act, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import { Field } from './Field';
import { Input } from './Input';

beforeAll(async () => {
  await initI18n();
});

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

  it('links extra descriptions and an outside invalid state to the control', () => {
    // A message shared by several controls (a pair of names) lives outside any one Field.
    render(
      <>
        <Field id="a" label="Name A" hint="Hint" invalid describedBy="shared-error"><Input name="a" /></Field>
        <p id="shared-error">Shared problem</p>
      </>,
    );
    const input = screen.getByLabelText('Name A');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Hint Shared problem');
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

  it('marks a required field in text beside the label, not in its name', async () => {
    await act(() => setLocale('en'));
    render(<Field id="code" label="Code" required><Input name="code" /></Field>);
    const input = screen.getByRole('textbox', { name: 'Code' });
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(input).not.toHaveAttribute('required');
    const mark = screen.getByText('(required)');
    expect(mark).toBeInTheDocument();
    expect(mark).toHaveAttribute('id', 'code-required');
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(mark.closest('label')).toBeNull();
  });

  it('marks a required field in Arabic', async () => {
    await act(() => setLocale('ar'));
    render(<Field id="code" label="الرمز" required><Input name="code" /></Field>);
    expect(screen.getByText('(مطلوب)')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'الرمز' })).toHaveAttribute('aria-required', 'true');
    await act(() => setLocale('en'));
  });

  it('shows no mark when the field is not required', () => {
    render(<Field id="a" label="Name"><Input name="a" /></Field>);
    expect(screen.queryByText('(required)')).toBeNull();
    expect(screen.getByLabelText('Name')).not.toHaveAttribute('aria-required');
  });
});
