import { render, screen, waitFor, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LegalStatus } from '@raseed/shared';
import { LegalStatusProvider, useLegalStatus } from './LegalStatus';

const auth = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('../../auth/AuthProvider', () => ({ useAuth: () => auth.value }));

const statusFor = (terms: string): LegalStatus => ({
  current: { terms, privacy: terms, termsNoticeFrom: '2026-12-01', termsEffectiveFrom: '2027-02-01', material: true },
  accepted: false, noticeFrom: '2026-12-01T00:00:00.000Z', effectiveFrom: '2027-02-01T00:00:00.000Z', mustAccept: false, material: true, cancelsAt: null,
});

function setUser(id: string, fetchImpl: () => Promise<unknown>, over: { role?: string; offline?: boolean } = {}) {
  auth.value = { session: { user: { id, role: over.role ?? 'MANAGEMENT' } }, offline: over.offline ?? false, authedFetch: fetchImpl };
}

function Probe() {
  const { status } = useLegalStatus();
  return <p data-testid="terms">{status?.current?.terms ?? 'none'}</p>;
}

describe('LegalStatusProvider (T7a)', () => {
  afterEach(() => { auth.value = null; });

  it('a slow read for user A that resolves after a switch to B changes nothing: B shows its own status', async () => {
    let resolveA!: (v: unknown) => void;
    setUser('a', () => new Promise((r) => { resolveA = r; }));
    const { rerender } = render(<LegalStatusProvider><Probe /></LegalStatusProvider>);
    setUser('b', async () => statusFor('B'));
    rerender(<LegalStatusProvider><Probe /></LegalStatusProvider>);
    await waitFor(() => expect(screen.getByTestId('terms')).toHaveTextContent('B'));
    await act(async () => { resolveA(statusFor('A')); });
    expect(screen.getByTestId('terms')).toHaveTextContent('B');
  });

  it('A resolving last, after the read for B landed, never overwrites B', async () => {
    let resolveB!: (v: unknown) => void;
    let resolveA!: (v: unknown) => void;
    setUser('a', () => new Promise((r) => { resolveA = r; }));
    const { rerender } = render(<LegalStatusProvider><Probe /></LegalStatusProvider>);
    setUser('b', () => new Promise((r) => { resolveB = r; }));
    rerender(<LegalStatusProvider><Probe /></LegalStatusProvider>);
    await act(async () => { resolveB(statusFor('B')); });
    await waitFor(() => expect(screen.getByTestId('terms')).toHaveTextContent('B'));
    await act(async () => { resolveA(statusFor('A')); });
    expect(screen.getByTestId('terms')).toHaveTextContent('B');
  });

  it.each([
    ['going offline and back online', { offline: true }],
    ['a role change away from MANAGEMENT and back', { role: 'STOREKEEPER' }],
  ])('a read that resolves after %s does not overwrite the newer read (Minor 1)', async (_name, away) => {
    let resolveOld!: (v: unknown) => void;
    setUser('a', () => new Promise((r) => { resolveOld = r; }));
    const { rerender } = render(<LegalStatusProvider><Probe /></LegalStatusProvider>);
    setUser('a', async () => statusFor('X'), away);
    rerender(<LegalStatusProvider><Probe /></LegalStatusProvider>);
    setUser('a', async () => statusFor('NEW'));
    rerender(<LegalStatusProvider><Probe /></LegalStatusProvider>);
    await waitFor(() => expect(screen.getByTestId('terms')).toHaveTextContent('NEW'));
    await act(async () => { resolveOld(statusFor('OLD')); });
    expect(screen.getByTestId('terms')).toHaveTextContent('NEW');
  });
});
