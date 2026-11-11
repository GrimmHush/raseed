import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SelectField } from './SelectField';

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
});
