import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Suspense, useEffect, useState, type ComponentType } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lazyRoute } from '../lazyRoute';
import { RouteFocus } from './RouteFocus';

/** Lives outside the routes, so it keeps focus across a navigation until something moves it. */
function GoTo({ to }: { to: string }) {
  const navigate = useNavigate();
  return <button type="button" onClick={() => { void navigate(to); }}>Go {to}</button>;
}

function Home() {
  return <main><h1>Home</h1></main>;
}

/** A screen whose h1 shows only once its "data" has loaded, after it mounted. */
function Slow() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 20);
    return () => clearTimeout(timer);
  }, []);
  return <main>{ready ? <h1>Slow</h1> : <p>Loading</p>}</main>;
}

function Empty() {
  return <main><p>No heading here</p></main>;
}

function renderApp(routes: Record<string, ComponentType>, to: string) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <RouteFocus />
      <GoTo to={to} />
      <Suspense fallback={<p>Loading chunk</p>}>
        <Routes>
          <Route path="/" element={<Home />} />
          {Object.entries(routes).map(([path, Screen]) => <Route key={path} path={path} element={<Screen />} />)}
        </Routes>
      </Suspense>
    </MemoryRouter>,
  );
}

describe('RouteFocus', () => {
  afterEach(() => {
    vi.useRealTimers();
    sessionStorage.clear();
  });

  it('moves focus to the new h1 after navigation, including through a lazy route that resolves later', async () => {
    let resolve!: (module: { Later: ComponentType }) => void;
    const Later = lazyRoute(() => new Promise<{ Later: ComponentType }>((r) => { resolve = r; }), 'Later');
    renderApp({ '/later': Later }, '/later');
    const go = screen.getByRole('button', { name: 'Go /later' });
    go.focus();
    await act(async () => { fireEvent.click(go); });
    // The chunk has not arrived: no new heading yet, and focus has not moved.
    expect(screen.queryByRole('heading', { name: 'Later' })).not.toBeInTheDocument();
    expect(go).toHaveFocus();
    await act(async () => { resolve({ Later: () => <main><h1>Later</h1></main> }); });
    const heading = await screen.findByRole('heading', { level: 1, name: 'Later' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveAttribute('tabindex', '-1');
  });

  it('moves focus to an h1 that renders after the new screen mounted', async () => {
    renderApp({ '/slow': Slow }, '/slow');
    const go = screen.getByRole('button', { name: 'Go /slow' });
    go.focus();
    await act(async () => { fireEvent.click(go); });
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(go).toHaveFocus();
    const heading = await screen.findByRole('heading', { level: 1, name: 'Slow' });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it('does nothing on first render', () => {
    renderApp({}, '/');
    const heading = screen.getByRole('heading', { level: 1, name: 'Home' });
    expect(heading).not.toHaveFocus();
    expect(heading).not.toHaveAttribute('tabindex');
  });

  it('leaves focus alone when no h1 appears within 3 s', async () => {
    vi.useFakeTimers();
    renderApp({ '/empty': Empty }, '/empty');
    const go = screen.getByRole('button', { name: 'Go /empty' });
    go.focus();
    await act(async () => { fireEvent.click(go); });
    expect(screen.getByText('No heading here')).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(3001); });
    expect(go).toHaveFocus();
    // A heading that turns up after the 3 s is no longer waited for.
    const late = document.createElement('h1');
    late.textContent = 'Too late';
    await act(async () => { screen.getByRole('main').append(late); });
    expect(go).toHaveFocus();
    expect(late).not.toHaveAttribute('tabindex');
  });
});
