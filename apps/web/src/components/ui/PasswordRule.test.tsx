import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { passwordField } from '@raseed/shared';
import { PASSWORD_MIN, PasswordRule } from './PasswordRule';

describe('PasswordRule', () => {
  it('uses the length the server asks for', () => {
    expect(passwordField.safeParse('x'.repeat(PASSWORD_MIN)).success).toBe(true);
    expect(passwordField.safeParse('x'.repeat(PASSWORD_MIN - 1)).success).toBe(false);
  });

  it('marks the rule met without changing its words', () => {
    const { container, rerender } = render(<PasswordRule length={3}>At least 12 characters</PasswordRule>);
    expect(container.querySelector('[data-met]')).toBeNull();
    rerender(<PasswordRule length={12}>At least 12 characters</PasswordRule>);
    expect(container.querySelector('[data-met]')).not.toBeNull();
    expect(container).toHaveTextContent(/^At least 12 characters$/);
  });
});
