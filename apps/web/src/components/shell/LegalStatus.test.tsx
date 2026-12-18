import { render, screen, waitFor, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LegalStatus } from '@raseed/shared';
import { LegalStatusProvider, useLegalStatus } from './LegalStatus';

const auth = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('../../auth/AuthProvider', () => ({ useAuth: () => auth.value }));

const statusFor = (terms: string): LegalStatus => ({
  current: terms, effectiveAt: '2027-02-01T00:00:00.000Z', bannerFrom: '2026-12-01T00:00:00.000Z', bannerUntil: '2027-02-15T00:00:00.000Z',
  dismissed: false, cancelsAt: null,
});

function setUser(id: string, fetchImpl: () => Promise<unknown>, over: { role?: string; offline?: boolean } = {}) {
  auth.value = { session: { user: { id, role: over.role ?? 'MANAGEMENT' } }, offline: over.offline ?? false, authedFetch: fetchImpl };
}

function Probe() {
  const { status } = useLegalStatus();
  return <p data-testid="terms">{status?.current ?? 'none'}</p>;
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

  // M22 T15: the shell's first-load hold waits for a manager's first read, which can mount TermsNotice.
  function SettledProbe() {
    return <p data-testid="settled">{String(useLegalStatus().settled)}</p>;
  }
  it('a manager\'s status is settled once the first read lands, answered or failed', async () => {
    let rejectRead!: (e: unknown) => void;
    setUser('a', () => new Promise((_r, reject) => { rejectRead = reject; }));
    render(<LegalStatusProvider><SettledProbe /></LegalStatusProvider>);
    expect(screen.getByTestId('settled')).toHaveTextContent('false');
    await act(async () => { rejectRead(new Error('network')); });
    await waitFor(() => expect(screen.getByTestId('settled')).toHaveTextContent('true'));
  });

  it.each([
    ['another role', { role: 'STOREKEEPER' }],
    ['offline', { offline: true }],
  ])('%s is settled at once (no read to wait for)', (_name, over) => {
    setUser('a', () => new Promise(() => undefined), over);
    render(<LegalStatusProvider><SettledProbe /></LegalStatusProvider>);
    expect(screen.getByTestId('settled')).toHaveTextContent('true');
  });
});
