import { afterEach, describe, expect, it, vi } from 'vitest';
import { pingServer } from './connectivity';

describe('pingServer (M13-h)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('is true on a 200 from GET /api/health/live, asked with no-store', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"status":"ok"}', { status: 200 }));
    expect(await pingServer(fetchImpl)).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/health/live');
    expect(init.cache).toBe('no-store');
    expect(init.method ?? 'GET').toBe('GET');
  });

  it('is false on a non-2xx answer (a proxy with no server behind it)', async () => {
    const fetchImpl = vi.fn(async () => new Response('bad gateway', { status: 502 }));
    expect(await pingServer(fetchImpl)).toBe(false);
  });

  it('is false on a network error', async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await pingServer(fetchImpl)).toBe(false);
  });

  it('is false on a timeout, and aborts the request', async () => {
    vi.useFakeTimers();
    let aborted = false;
    const fetchImpl = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('aborted', 'AbortError'));
      });
    }));
    const result = pingServer(fetchImpl as unknown as typeof fetch, 4000);
    await vi.advanceTimersByTimeAsync(3999);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBe(false);
    expect(aborted).toBe(true);
  });

  it('is false on a timeout even when the fetch ignores the abort', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(() => new Promise<Response>(() => undefined));
    const result = pingServer(fetchImpl as unknown as typeof fetch, 4000);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await result).toBe(false);
  });
});
