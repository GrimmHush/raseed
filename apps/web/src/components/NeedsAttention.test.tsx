import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlertRow } from '../api/queries';
import * as auth from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { NeedsAttention, pickUrgent } from './NeedsAttention';

const low = (code: string): AlertRow => ({ type: 'MIN_QTY', projectId: 'p', projectName: 'Site A', itemId: code, itemCode: code, itemNameEn: 'Cement', itemNameAr: null, qty: '2', threshold: '10' });
const short: AlertRow = { type: 'TRANSFER_SHORT', projectId: 'p', projectName: 'Site A', transferId: 't1', date: '2026-12-20', value: '50' };
const pending: AlertRow = { type: 'PRICE_PENDING', projectId: 'p', projectName: 'Site A', movementId: 'm' };
const COUNTS = { urgent: 6, attention: 0, followUp: 1 };

describe('NeedsAttention (D-223)', () => {
  const fetcher = vi.fn();
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({ session: { user: { id: 'u' }, company: { id: 'c' } }, authedFetch: fetcher } as unknown as ReturnType<typeof auth.useAuth>);
  });
  afterEach(() => vi.restoreAllMocks());
  const open = () => render(<MemoryRouter><NeedsAttention counts={COUNTS} /></MemoryRouter>);

  it('takes one of each kind before more of the same, and only urgent ones', () => {
    const picked = pickUrgent([low('A'), low('B'), low('C'), low('D'), low('E'), short, pending]);
    expect(picked.map((a) => a.itemCode ?? a.type)).toEqual(['A', 'TRANSFER_SHORT', 'B', 'C']);
  });

  it('names each alert, says what is wrong, and leads to it', async () => {
    fetcher.mockResolvedValue({ alerts: [low('A'), short], counts: {} });
    open();
    const list = await screen.findByTestId('needs-attention');
    const [item, transfer] = within(list).getAllByRole('link');
    expect(item).toHaveTextContent('A Cement');
    expect(item).toHaveTextContent('Below minimum quantity, Site A');
    expect(item).toHaveTextContent('Minimum: 10');
    expect(item).toHaveAttribute('href', '/items/A/card?projectId=p');
    expect(transfer).toHaveAttribute('href', '/transfers/t1');
    expect(screen.getByRole('link', { name: 'See all alerts' })).toHaveAttribute('href', '/alerts');
  });

  it('shows nothing when the read fails', async () => {
    fetcher.mockRejectedValue(new Error('offline'));
    open();
    await vi.waitFor(() => expect(screen.queryByText('Needs attention')).toBeNull());
  });
});
