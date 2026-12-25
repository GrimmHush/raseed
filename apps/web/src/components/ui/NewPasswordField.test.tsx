import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { passwordField } from '@raseed/shared';
import { initI18n, setLocale } from '../../i18n';
import { NewPasswordField, PASSWORD_MIN } from './NewPasswordField';

const RULES = /^At least 12 characters Not found in a known data leak/;

describe('NewPasswordField', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });
  const field = () => screen.getByLabelText('Password');
  const length = (container: HTMLElement) => container.querySelector('[data-rule="length"]')!;

  it('uses the length the server asks for', () => {
    expect(passwordField.safeParse('x'.repeat(PASSWORD_MIN)).success).toBe(true);
    expect(passwordField.safeParse('x'.repeat(PASSWORD_MIN - 1)).success).toBe(false);
  });

  it('says every rule before anything is typed, and marks the length met without changing its words', async () => {
    const { container } = render(<NewPasswordField id="password" label="Password" />);
    expect(field()).toHaveAccessibleDescription(RULES);
    expect(length(container)).not.toHaveAttribute('data-met');
    await userEvent.type(field(), 'four words here');
    expect(length(container)).toHaveAttribute('data-met');
    expect(field()).toHaveAccessibleDescription(RULES);
  });

  it('too short is said once: the rule turns red and no second message comes', async () => {
    const { container } = render(<NewPasswordField id="password" label="Password" error="Use at least 12 characters." />);
    await userEvent.type(field(), 'short');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(length(container)).toHaveAttribute('data-broken');
    expect(screen.queryByText('Use at least 12 characters.')).toBeNull();
  });

  it('a problem the rules do not say has its own message', async () => {
    const { container } = render(<NewPasswordField id="password" label="Password" error="Choose a password different from the current one." />);
    await userEvent.type(field(), 'long enough to pass');
    expect(screen.getByText('Choose a password different from the current one.')).toBeInTheDocument();
    expect(length(container)).not.toHaveAttribute('data-broken');
  });
});
