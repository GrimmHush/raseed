import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import { SupportDialog } from './LazySupportDialog';

vi.mock('./SupportDialog', () => { throw new TypeError('Failed to fetch dynamically imported module'); });

beforeEach(async () => {
  await initI18n();
  await setLocale('en');
});

it('says so when it cannot be loaded, and leaves the page as it is', async () => {
  const onClose = vi.fn();
  render(<SupportDialog open onClose={onClose} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Help & support could not be loaded.');
  await userEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
