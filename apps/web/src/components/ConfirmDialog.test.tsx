import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import { ConfirmDialog } from './ConfirmDialog';

beforeAll(async () => {
  await initI18n();
  await setLocale('en');
});

describe('ConfirmDialog', () => {
  it('disables cancel and shows the confirm busy while busy', () => {
    render(<ConfirmDialog title="Discard?" body="Gone." confirm="Discard" busy onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    const confirm = screen.getByRole('button', { name: 'Discard' });
    expect(confirm).toHaveAttribute('aria-busy', 'true');
    expect(confirm).toBeDisabled();
  });

  it('is idle by default and the confirm button is primary', () => {
    render(<ConfirmDialog title="Discard?" body="Gone." confirm="Discard" onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    const confirm = screen.getByRole('button', { name: 'Discard' });
    expect(confirm).toBeEnabled();
    expect(confirm.className).toContain('bg-brand-700');
  });

  it('can confirm with the danger variant', () => {
    render(<ConfirmDialog title="Discard?" body="Gone." confirm="Discard" confirmVariant="danger" onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Discard' }).className).toContain('bg-danger-600');
  });
});
