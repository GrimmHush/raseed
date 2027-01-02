import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { SubscriptionContext } from '../auth/useSubscription';
import { initI18n, setLocale } from '../i18n';
import { READ_ONLY } from '../test/subscriptionFixtures';
import { PrintNote } from './PrintNote';

const downloadNote = vi.fn();
vi.mock('../api/queries', async (original) => ({ ...(await original<object>()), useApi: () => ({ downloadNote }) }));

const show = (props: Parameters<typeof PrintNote>[0], writable = true) =>
  render(
    <SubscriptionContext.Provider value={{ subscription: writable ? null : (READ_ONLY as never), timeZone: null, writable, refetch: async () => undefined }}>
      <PrintNote {...props} />
    </SubscriptionContext.Provider>,
  );

describe('PrintNote (D-244)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    downloadNote.mockReset().mockResolvedValue({ blob: new Blob(), filename: 'issue-note.pdf' });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  it('asks for the note of that movement or transfer, and saves it', async () => {
    const { unmount } = show({ of: 'movements', id: 'm1' });
    await userEvent.click(screen.getByRole('button', { name: 'Print note' }));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
    unmount();
    show({ of: 'transfers', id: 't1' });
    await userEvent.click(screen.getByRole('button', { name: 'Print note' }));
    expect(downloadNote.mock.calls).toEqual([['movements', 'm1'], ['transfers', 't1']]);
  });

  it('in a list, its name says which item it is for', () => {
    show({ of: 'movements', id: 'm1', item: 'Cement & sand' });
    expect(screen.getByRole('button', { name: 'Print note: \u2068Cement & sand\u2069' })).toHaveTextContent('Print note');
  });

  it('in a list, it stands clear of a voided row\'s line-through', () => {
    show({ of: 'movements', id: 'm1', item: 'Cement' });
    expect(screen.getByRole('button')).toHaveClass('inline-flex');
  });

  it('says why it failed', async () => {
    downloadNote.mockRejectedValue(new ApiError('EXPORT_FAILED', 503));
    show({ of: 'movements', id: 'm1' });
    await userEvent.click(screen.getByRole('button', { name: 'Print note' }));
    expect(await screen.findByRole('alert')).not.toBeEmptyDOMElement();
  });

  it('read-only: off with its reason, and left out of a list', () => {
    const { unmount } = show({ of: 'transfers', id: 't1' }, false);
    expect(screen.getByRole('button', { name: 'Print note' })).toBeDisabled();
    expect(screen.getByTestId('read-only-reason')).toBeInTheDocument();
    unmount();
    const { container } = show({ of: 'movements', id: 'm1', item: 'Cement' }, false);
    expect(container).toBeEmptyDOMElement();
  });
});
