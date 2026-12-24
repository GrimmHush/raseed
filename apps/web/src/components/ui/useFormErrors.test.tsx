import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Field } from './Field';
import { Input } from './Input';
import { SelectField } from './SelectField';
import { useFormErrors } from './formValidation';

function check(form: HTMLFormElement): Record<string, string> {
  const data = new FormData(form);
  return {
    ...(String(data.get('newPassword')).length < 4 ? { newPassword: 'too short' } : {}),
    ...(data.get('newPassword') !== data.get('confirmPassword') ? { confirmPassword: 'not the same' } : {}),
  };
}

function Form({ server }: { server?: Record<string, string> }) {
  const { errors, refuse, clear, formProps } = useFormErrors(check);
  return (
    <form
      noValidate
      {...formProps}
      onSubmit={(event) => {
        event.preventDefault();
        const found = check(event.currentTarget);
        if (Object.keys(found).length > 0) refuse(found, event.currentTarget);
        else if (server) refuse(server, event.currentTarget);
        else clear();
      }}
    >
      <Field id="a" label="New" error={errors['newPassword']}><Input name="newPassword" /></Field>
      <Field id="b" label="Again" error={errors['confirmPassword']}><Input name="confirmPassword" /></Field>
      <button type="submit">Go</button>
    </form>
  );
}

const field = (name: string) => screen.getByLabelText(name);

function Choice() {
  const [value, setValue] = useState('');
  const { errors, refuse, formProps } = useFormErrors((): Record<string, string> => (value ? {} : { site: 'choose one' }));
  return (
    <form {...formProps} onSubmit={(event) => { event.preventDefault(); refuse({ site: 'choose one' }); }}>
      <SelectField id="site" name="site" label="Site" error={errors['site']} value={value} onChange={(event) => setValue(event.target.value)}>
        <option value="">None</option>
        <option value="a">A</option>
      </SelectField>
      <button type="submit">Go</button>
    </form>
  );
}

describe('useFormErrors', () => {
  it('keeps the option chosen in a select that shows an error, and takes the error away', async () => {
    render(<Choice />);
    await userEvent.click(screen.getByText('Go'));
    await userEvent.selectOptions(field('Site'), 'a');
    expect(field('Site')).toHaveValue('a');
    expect(screen.queryByText('choose one')).toBeNull();
  });

  it('says nothing while a field is first typed in or left untouched, and speaks on leaving it edited', async () => {
    render(<Form />);
    await userEvent.click(field('New'));
    await userEvent.tab();
    expect(screen.queryByText('too short')).toBeNull();
    await userEvent.type(field('New'), 'ab');
    expect(screen.queryByText('too short')).toBeNull();
    await userEvent.tab();
    expect(screen.getByText('too short')).toBeInTheDocument();
  });

  it('takes the message away at the keystroke that puts it right', async () => {
    render(<Form />);
    await userEvent.type(field('New'), 'abc');
    await userEvent.tab();
    await userEvent.type(field('New'), 'd');
    expect(screen.queryByText('too short')).toBeNull();
  });

  it('focuses the first problem on a refused submit, and re-checks the repeat when the first changes', async () => {
    render(<Form />);
    await userEvent.type(field('New'), 'abcd');
    await userEvent.type(field('Again'), 'abcde');
    await userEvent.click(screen.getByText('Go'));
    expect(field('Again')).toHaveFocus();
    expect(screen.getByText('not the same')).toBeInTheDocument();
    await userEvent.type(field('New'), 'e');
    expect(screen.queryByText('not the same')).toBeNull();
  });

  it("keeps a server's refusal until its field is edited", async () => {
    render(<Form server={{ newPassword: 'seen in a breach' }} />);
    await userEvent.type(field('New'), 'abcd');
    await userEvent.type(field('Again'), 'abcd');
    await userEvent.click(screen.getByText('Go'));
    await userEvent.tab();
    expect(screen.getByText('seen in a breach')).toBeInTheDocument();
    await userEvent.type(field('New'), 'e');
    expect(screen.queryByText('seen in a breach')).toBeNull();
  });
});
