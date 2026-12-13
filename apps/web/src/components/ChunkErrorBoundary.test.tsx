import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import { CHUNK_RELOAD_KEY, chunkReload, lazyRoute } from '../lazyRoute';
import { reportError } from '../observability/sentry';
import { ChunkErrorBoundary } from './ChunkErrorBoundary';

vi.mock('../observability/sentry', () => ({ reportError: vi.fn() }));

describe('ChunkErrorBoundary', () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(chunkReload, 'reload').mockImplementation(() => {});
    // React logs every caught render error; the tests below expect them.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(reportError).mockClear();
  });

  const mount = (node: React.ReactNode) =>
    render(
      <MemoryRouter>
        <ChunkErrorBoundary>
          <Suspense fallback={<p>loading</p>}>{node}</Suspense>
        </ChunkErrorBoundary>
      </MemoryRouter>,
    );

  it('shows errors:chunkLoad and a Reload button when a chunk fails after its one reload', async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    const Broken = lazyRoute(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')) as Promise<{ default: () => null }>);
    mount(<Broken />);
    expect(await screen.findByText('This page could not be loaded. Check your connection, then reload.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(chunkReload.reload).not.toHaveBeenCalled();
  });

  it('passes any other error on to the next boundary', () => {
    function Throws(): null {
      throw new Error('not a chunk');
    }
    expect(() => mount(<Throws />)).toThrow('not a chunk');
    expect(reportError).not.toHaveBeenCalled();
  });

  // A failed load may be a module that throws while it evaluates (a real bug), not only a lost chunk: online,
  // the boundary reports what the import rejected with, so a broken screen is never silent.
  it('reports the cause of a chunk failure once when online', async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    const cause = new TypeError('Failed to fetch dynamically imported module');
    const Broken = lazyRoute(() => Promise.reject(cause) as Promise<{ default: () => null }>);
    mount(<Broken />);
    await screen.findByRole('button', { name: 'Reload' });
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(cause);
  });

  it('does not report a chunk failure while offline, where it is expected', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    const Broken = lazyRoute(() => Promise.reject(new TypeError('Failed to fetch')) as Promise<{ default: () => null }>);
    mount(<Broken />);
    await screen.findByRole('button', { name: 'Reload' });
    expect(reportError).not.toHaveBeenCalled();
  });
});
