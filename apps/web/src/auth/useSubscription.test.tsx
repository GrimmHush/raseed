import fs from 'node:fs';
import path from 'node:path';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifySubscriptionReadOnly } from '../api/client';
import { initI18n, setLocale } from '../i18n';
import { OfflineProvider } from '../offline/OfflineProvider';
import { referenceData, seedReference, seedSnapshot, unreachable } from '../test/offlineFixtures';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { READ_ONLY, meReply, sessionAs, sub } from '../test/subscriptionFixtures';
import { AuthProvider } from './AuthProvider';
import { SubscriptionProvider } from './SubscriptionProvider';
import { useCanWrite, useSubscription } from './useSubscription';

function Probe() {
  const { subscription } = useSubscription();
  const canWrite = useCanWrite();
  return <p data-testid="probe">{`${subscription?.status ?? 'unknown'}|${String(canWrite)}`}</p>;
}

const mount = () => render(
  <AuthProvider><OfflineProvider><SubscriptionProvider><Probe /></SubscriptionProvider></OfflineProvider></AuthProvider>,
);

describe('useSubscription (D-054)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('is writable while unknown, then follows /me', async () => {
    stubApi({ '/auth/refresh': sessionAs('MANAGEMENT'), '/me': meReply(READ_ONLY), '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }) });
    mount();
    expect(screen.getByTestId('probe')).toHaveTextContent('unknown|true');
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('READ_ONLY|false'));
    // M6-j: the print rule keys on this attribute.
    expect(document.documentElement).toHaveAttribute('data-readonly');
    expect(fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8')).toMatch(/@media print \{\s*html\[data-readonly\] main \{\s*display: none;/);
  });

  it('reads /me again when any API call is answered SUBSCRIPTION_READ_ONLY', async () => {
    let current = sub();
    const mock = stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'), '/me': () => meReply(current),
      '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }),
    });
    mount();
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('ACTIVE|true'));
    const before = callsTo(mock, '/me').length;
    current = READ_ONLY;
    notifySubscriptionReadOnly();
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('READ_ONLY|false'));
    expect(callsTo(mock, '/me').length).toBe(before + 1);
  });

  it('offline, takes writable from the cached reference snapshot', async () => {
    await seedSnapshot('STOREKEEPER');
    await seedReference(referenceData({ writable: false }));
    stubApi({ '/auth/refresh': unreachable });
    mount();
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('unknown|false'));
  });

  it('offline, a snapshot cached before M6 (no writable) counts as writable', async () => {
    await seedSnapshot('STOREKEEPER');
    const old = referenceData() as unknown as Record<string, unknown>;
    delete old.writable;
    await seedReference(old as never);
    stubApi({ '/auth/refresh': unreachable });
    mount();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByTestId('probe')).toHaveTextContent('unknown|true');
  });
});
