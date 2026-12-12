import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import { CHUNK_RELOAD_KEY, chunkReload, lazyRoute } from '../lazyRoute';
import { ChunkErrorBoundary } from './ChunkErrorBoundary';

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
  afterEach(() => vi.restoreAllMocks());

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
  });
});
