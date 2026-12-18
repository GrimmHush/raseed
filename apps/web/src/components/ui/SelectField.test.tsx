import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import { SelectField } from './SelectField';

beforeAll(async () => {
  await initI18n();
  await setLocale('en');
});

describe('SelectField', () => {
  it('labels the select and names its hint as its description', () => {
    render(
      <SelectField id="role" label="Role" hint="Pick one">
        <option value="a">Alpha</option>
      </SelectField>,
    );
    const select = screen.getByLabelText('Role');
    expect(select.tagName).toBe('SELECT');
    expect(select).toHaveAccessibleDescription('Pick one');
  });

  it('has no description when there is no hint', () => {
    render(<SelectField id="role" label="Role"><option>Alpha</option></SelectField>);
    expect(screen.getByLabelText('Role')).not.toHaveAttribute('aria-describedby');
  });

  it('passes value, change and disabled through to the select', async () => {
    const seen = vi.fn();
    function Harness({ disabled = false }: { disabled?: boolean }) {
      const [value, setValue] = useState('a');
      return (
        <SelectField id="role" label="Role" value={value} disabled={disabled} onChange={(e) => { seen(e.target.value); setValue(e.target.value); }}>
          <option value="a">Alpha</option>
          <option value="b">Beta</option>
        </SelectField>
      );
    }
    const { rerender } = render(<Harness />);
    const select = screen.getByLabelText('Role');
    expect(select).toHaveValue('a');
    await userEvent.setup().selectOptions(select, 'b');
    expect(seen).toHaveBeenCalledWith('b');
    expect(select).toHaveValue('b');
    expect(select).toBeEnabled();
    rerender(<Harness disabled />);
    expect(screen.getByLabelText('Role')).toBeDisabled();
  });

  it('shows and links an error', () => {
    render(
      <SelectField id="role" label="Role" hint="Pick one" error="Choose a role">
        <option value="a">Alpha</option>
      </SelectField>,
    );
    const select = screen.getByLabelText('Role');
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect((select.getAttribute('aria-describedby') ?? '').split(' ')).toEqual(['role-hint', 'role-error']);
    expect(screen.getByText('Choose a role')).toBeVisible();
    expect(select).toHaveAccessibleDescription('Pick one Choose a role');
  });

  it('is not invalid without an error', () => {
    render(<SelectField id="role" label="Role"><option>Alpha</option></SelectField>);
    expect(screen.getByLabelText('Role')).not.toHaveAttribute('aria-invalid');
  });

  it('marks a required select', () => {
    render(<SelectField id="role" label="Role" required><option>Alpha</option></SelectField>);
    const select = screen.getByRole('combobox', { name: 'Role' });
    expect(select).toHaveAttribute('aria-required', 'true');
    expect(select).not.toHaveAttribute('required');
    expect(screen.getByText('(required)')).toHaveAttribute('id', 'role-required');
  });
});
