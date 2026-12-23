import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import { RetryButton } from './RetryButton';

describe('RetryButton (M28)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('is busy until the load settles, keeps the focus, then can be pressed again', async () => {
    let settle = () => {};
    const onRetry = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    render(<RetryButton onRetry={onRetry} />);
    const button = screen.getByRole('button');
    expect(button).not.toHaveAttribute('aria-busy');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveFocus();
    await userEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
    settle();
    await waitFor(() => expect(button).not.toHaveAttribute('aria-busy'));
    expect(button).toHaveFocus();
    await userEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});
