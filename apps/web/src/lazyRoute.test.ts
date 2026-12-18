import { render, screen } from '@testing-library/react';
import { createElement, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHUNK_RELOAD_KEY, ChunkLoadError, chunkReload, lazyRoute, loadOnce } from './lazyRoute';

function Page() {
  return null;
}

const failing = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

/** Settles the promise against a short timer, so a never-settling one reads as 'pending'. */
async function state(promise: Promise<unknown>): Promise<'pending' | 'resolved' | 'rejected'> {
  const timer = new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 20));
  return Promise.race([promise.then(() => 'resolved' as const, () => 'rejected' as const), timer]);
}

describe('lazyRoute preload', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('rejects on a failed chunk without reloading or setting the flag', async () => {
    // An idle preload that fails (offline before the worker controls the page) must not count as the one reload.
    const reload = vi.spyOn(chunkReload, 'reload').mockImplementation(() => {});
    const Route = lazyRoute(failing as () => Promise<{ default: typeof Page }>);
    const preloading = Route.preload();
    expect(await state(preloading)).toBe('rejected');
    await expect(preloading).rejects.toBeInstanceOf(TypeError);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });
});

describe('lazyRoute clearsFlag', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  const Loaded = () => createElement('p', null, 'loaded');
  const show = (Route: ReturnType<typeof lazyRoute>) =>
    render(createElement(Suspense, { fallback: null }, createElement(Route)));

  it('a clearsFlag: false load (a lazy non-route, NeedsConnection) leaves the flag set', async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    show(lazyRoute(() => Promise.resolve({ Loaded }), 'Loaded', { clearsFlag: false }));
    expect(await screen.findByText('loaded')).toBeInTheDocument();
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBe('1');
  });

  it('a route load (the default) clears it', async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    show(lazyRoute(() => Promise.resolve({ Loaded }), 'Loaded'));
    expect(await screen.findByText('loaded')).toBeInTheDocument();
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });
});

describe('loadOnce (the lazyRoute loader)', () => {
  let reload: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    sessionStorage.clear();
    reload = vi.spyOn(chunkReload, 'reload').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('reloads once when the chunk fails and the flag is unset', async () => {
    const loading = loadOnce(failing, 'Page');
    // The page is going away: the promise must not reject into the error boundary first.
    expect(await state(loading)).toBe('pending');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBe('1');
  });

  it('does not reload a second time; the error surfaces', async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    const loading = loadOnce(failing, 'Page');
    // 'rejected', not 'pending': a second reload would leave the promise unsettled.
    expect(await state(loading)).toBe('rejected');
    await expect(loading).rejects.toBeInstanceOf(ChunkLoadError);
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload when storage is unavailable, since the reload could not be counted', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    await expect(loadOnce(failing, 'Page')).rejects.toBeInstanceOf(ChunkLoadError);
    expect(reload).not.toHaveBeenCalled();
  });

  it('clears the flag after a successful load', async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    await loadOnce(() => Promise.resolve({ Page }), 'Page');
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('resolves a named export', async () => {
    // A default export beside it: picking the default instead of the name returns Other.
    const Other = () => null;
    expect(await loadOnce(() => Promise.resolve({ default: Other, Page }), 'Page')).toEqual({ default: Page });
  });

  it('resolves the default export when no name is given', async () => {
    expect(await loadOnce(() => Promise.resolve({ default: Page }))).toEqual({ default: Page });
  });
});
