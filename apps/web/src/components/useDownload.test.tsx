import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SubscriptionContext } from '../auth/useSubscription';
import { initI18n, setLocale } from '../i18n';
import { READ_ONLY } from '../test/subscriptionFixtures';
import { useDownload } from './useDownload';

const wrapper = (writable: boolean) => {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <SubscriptionContext.Provider value={{ subscription: writable ? null : READ_ONLY as never, timeZone: null, writable, refetch: async () => undefined }}>
        {children}
      </SubscriptionContext.Provider>
    );
  }
  return Wrapper;
};

describe('useDownload on a read-only subscription (D-049, D-054)', () => {
  beforeEach(async () => { await initI18n(); await setLocale('en'); });
  afterEach(() => vi.restoreAllMocks());

  it('refuses with the read-only message and never calls the request', async () => {
    const get = vi.fn();
    const { result } = renderHook(() => useDownload(), { wrapper: wrapper(false) });
    await act(async () => { await result.current.run(get); });
    expect(get).not.toHaveBeenCalled();
    expect(result.current.error).toBe('Your subscription is read-only, so downloads are turned off.');
    expect(result.current.busy).toBe(false);
  });

  it('runs the request when the company can write', async () => {
    const get = vi.fn().mockRejectedValue(new Error('x'));
    const { result } = renderHook(() => useDownload(), { wrapper: wrapper(true) });
    await act(async () => { await result.current.run(get); });
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  });
});
