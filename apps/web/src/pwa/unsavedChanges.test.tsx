import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  Link, MemoryRouter, Navigate, Route, RouterProvider, Routes, createMemoryRouter, useNavigate, useRoutes,
} from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { UNLOAD_SUPPRESS_MS, resetUnloadWarning } from './dirtyForm';
import { useUnsavedChanges } from './unsavedChanges';
import { applyUpdate, registerUpdates, resetUpdateStore } from './updateStore';

const hooks = vi.hoisted(() => ({ updateSW: vi.fn(async () => {}) }));
vi.mock('virtual:pwa-register', () => ({ registerSW: () => hooks.updateSW }));

const SESSION = {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
};

/** The session the stubbed useAuth hands out; `endSession` signs out and re-renders every reader. */
const store = { session: SESSION as typeof SESSION | null, listeners: new Set<() => void>() };
function endSession() {
  store.session = null;
  store.listeners.forEach((l) => l());
}

function stubAuth() {
  vi.spyOn(auth, 'useAuth').mockImplementation(() => {
    const session = useSyncExternalStore(
      (l) => { store.listeners.add(l); return () => { store.listeners.delete(l); }; },
      () => store.session,
    );
    return { session } as unknown as ReturnType<typeof auth.useAuth>;
  });
}

/**
 * Sends a signed-out user to /login. The form stays mounted beside the redirect, so the test proves the guard itself
 * stands down on a null session (RequireAuth would also unmount the form, which removes the blocker anyway).
 */
function Guarded({ children }: { children: ReactNode }) {
  const { session } = auth.useAuth();
  return <>{children}{session === null && <Navigate to="/login" />}</>;
}

function TinyForm() {
  const [text, setText] = useState('');
  const navigate = useNavigate();
  const { allowLeave, guard } = useUnsavedChanges(text !== '');
  return (
    <>
      <label>Note <input value={text} onChange={(e) => setText(e.target.value)} /></label>
      <button type="button" onClick={() => { allowLeave(); void navigate('/saved'); }}>Save</button>
      <button type="button" onClick={endSession}>End session</button>
      <Link to="/elsewhere">Elsewhere</Link>
      <Link to="/form?other=1">Same screen, new query</Link>
      <Link to="#notes">Same screen, new hash</Link>
      {guard}
    </>
  );
}

/** A form that saves by itself as its box is left: a save is on its way while `state` is "saving". */
function SelfSaving() {
  const [state, setState] = useState<'saving' | 'saved' | 'failed'>('saving');
  const { guard } = useUnsavedChanges(state !== 'saved', state === 'saving');
  return (
    <>
      <input aria-label="Count" onBlur={() => setState('saving')} />
      <button type="button" onClick={() => setState('saved')}>It is saved</button>
      <button type="button" onClick={() => setState('failed')}>It failed</button>
      <button type="button" onClick={() => setState('saving')}>It is sent again</button>
      <Link to="/elsewhere">Elsewhere</Link>
      {guard}
    </>
  );
}

/** The app's shape (App.tsx): one catch-all data route whose element renders the route table through useRoutes. */
function Screens() {
  return useRoutes([
    { path: '/form', element: <Guarded><TinyForm /></Guarded> },
    { path: '/saving', element: <Guarded><SelfSaving /></Guarded> },
    { path: '/elsewhere', element: <h1>Elsewhere</h1> },
    { path: '/saved', element: <h1>Saved</h1> },
    { path: '/login', element: <h1>Login</h1> },
  ]);
}

function openForm(at = '/form') {
  const router = createMemoryRouter([{ path: '*', element: <Screens /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

/** Fires a cancelable beforeunload, as the browser does on a tab close or reload; true when the page objected. */
function unloadObjects(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

const LEAVE_TITLE = 'Leave this page?';

describe('useUnsavedChanges (M22 Task 5)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    store.session = SESSION;
    stubAuth();
    hooks.updateSW.mockClear();
    resetUpdateStore();
  });
  afterEach(() => {
    cleanup();
    resetUnloadWarning();
    vi.restoreAllMocks();
  });

  it('a link pressed while the last save is on its way waits for it, then goes on without a question', async () => {
    openForm('/saving');
    fireEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));
    expect(screen.queryByText(LEAVE_TITLE)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Elsewhere' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'It is saved' }));
    expect(await screen.findByRole('heading', { name: 'Elsewhere' })).toBeInTheDocument();
  });

  it('a link pressed while a save is on its way asks once that save has failed, and goes on if it is saved after all', async () => {
    openForm('/saving');
    fireEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));
    fireEvent.click(screen.getByRole('button', { name: 'It failed' }));
    expect(await screen.findByText(LEAVE_TITLE)).toBeInTheDocument();
    fireEvent.click(screen.getByText('It is saved'));
    expect(await screen.findByRole('heading', { name: 'Elsewhere' })).toBeInTheDocument();
  });

  it('a question asked after a save has failed is taken back, and the link followed, once all is saved', async () => {
    openForm('/saving');
    fireEvent.click(screen.getByRole('button', { name: 'It failed' }));
    fireEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));
    expect(await screen.findByText(LEAVE_TITLE)).toBeInTheDocument();
    fireEvent.click(screen.getByText('It is saved'));
    expect(await screen.findByRole('heading', { name: 'Elsewhere' })).toBeInTheDocument();
  });

  it('any other form asks until it is answered, even when nothing is left unsaved meanwhile', async () => {
    openForm();
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));
    expect(await screen.findByText(LEAVE_TITLE)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: '' } });
    expect(screen.getByText(LEAVE_TITLE)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Leave without saving'));
    expect(await screen.findByRole('heading', { name: 'Elsewhere' })).toBeInTheDocument();
  });

  it('once asked, the question stays while what failed is sent again and fails', async () => {
    openForm('/saving');
    fireEvent.click(screen.getByText('It failed'));
    fireEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));
    const question = await screen.findByText(LEAVE_TITLE);
    fireEvent.click(screen.getByText('It is sent again'));
    expect(question).toBeInTheDocument();
    fireEvent.click(screen.getByText('It failed'));
    expect(question).toBeInTheDocument();
    fireEvent.click(screen.getByText('Leave without saving'));
    expect(await screen.findByRole('heading', { name: 'Elsewhere' })).toBeInTheDocument();
  });

  it('Back from inside a box saves it first, and asks only when that save fails', async () => {
    const router = openForm('/saving');
    const typedThenBack = async () => {
      fireEvent.click(screen.getByText('It failed'));
      act(() => screen.getByLabelText('Count').focus());
      await act(() => router.navigate('/elsewhere'));
      expect(screen.queryByText(LEAVE_TITLE)).toBeNull();
    };
    await typedThenBack();
    fireEvent.click(screen.getByText('It failed'));
    expect(await screen.findByText(LEAVE_TITLE)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByLabelText('Count')).toHaveFocus();
    await typedThenBack();
    fireEvent.click(screen.getByText('It is saved'));
    expect(await screen.findByRole('heading', { name: 'Elsewhere' })).toBeInTheDocument();
  });

  it('asks before leaving a dirty form for another route', async () => {
    openForm();
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('Note'), 'half typed');
    await u.click(screen.getByRole('link', { name: 'Elsewhere' }));
    expect(await screen.findByRole('dialog', { name: LEAVE_TITLE })).toBeInTheDocument();
    expect(screen.getByText('What you typed here has not been saved and will be lost.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Elsewhere' })).not.toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Leave without saving' }));
    expect(await screen.findByRole('heading', { name: 'Elsewhere' })).toBeInTheDocument();
  });

  it('stays on the page when the user cancels', async () => {
    const router = openForm();
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('Note'), 'half typed');
    await u.click(screen.getByRole('link', { name: 'Elsewhere' }));
    await screen.findByRole('dialog', { name: LEAVE_TITLE });
    await u.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: LEAVE_TITLE })).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/form');
    expect(screen.getByLabelText('Note')).toHaveValue('half typed');
    // Still guarded: a second attempt asks again.
    await u.click(screen.getByRole('link', { name: 'Elsewhere' }));
    expect(await screen.findByRole('dialog', { name: LEAVE_TITLE })).toBeInTheDocument();
  });

  it('does not ask when the form is clean', async () => {
    openForm();
    await userEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));
    expect(await screen.findByRole('heading', { name: 'Elsewhere' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it("lets the form's own navigation after saving through", async () => {
    openForm();
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('Note'), 'saved text');
    // allowLeave() and navigate() run in one tick, before React commits anything.
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { name: 'Saved' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not block when the session ends', async () => {
    openForm();
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('Note'), 'half typed');
    await u.click(screen.getByRole('button', { name: 'End session' }));
    expect(await screen.findByRole('heading', { name: 'Login' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks the browser before closing the tab while dirty', async () => {
    openForm();
    expect(unloadObjects()).toBe(false);
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'half typed' } });
    expect(unloadObjects()).toBe(true);
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: '' } });
    expect(unloadObjects()).toBe(false);
  });

  it('a confirmed update reload raises no beforeunload prompt', async () => {
    registerUpdates();
    openForm();
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'half typed' } });
    expect(unloadObjects()).toBe(true);
    // UpdateBanner's Reload, after the user confirmed losing the input.
    await applyUpdate();
    expect(hooks.updateSW).toHaveBeenCalledWith(true);
    expect(unloadObjects()).toBe(false);
  });

  it('treats a new query on the same path as leaving, and a new hash as staying (fix round 1)', async () => {
    const router = openForm();
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('Note'), 'half typed');
    await u.click(screen.getByRole('link', { name: 'Same screen, new hash' }));
    expect(router.state.location.hash).toBe('#notes');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await u.click(screen.getByRole('link', { name: 'Same screen, new query' }));
    expect(await screen.findByRole('dialog', { name: LEAVE_TITLE })).toBeInTheDocument();
    expect(router.state.location.search).toBe('');
  });

  it('asks on tab close again if the confirmed update reload never happens (fix round 1)', async () => {
    registerUpdates();
    openForm();
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'half typed' } });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await applyUpdate();
      expect(unloadObjects()).toBe(false);
      vi.advanceTimersByTime(UNLOAD_SUPPRESS_MS - 1);
      expect(unloadObjects()).toBe(false);
      vi.advanceTimersByTime(1);
      expect(unloadObjects()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders no blocker outside a data router', async () => {
    render(
      <MemoryRouter initialEntries={['/form']}>
        <Routes>
          <Route path="/form" element={<TinyForm />} />
          <Route path="/elsewhere" element={<h1>Elsewhere</h1>} />
        </Routes>
      </MemoryRouter>,
    );
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('Note'), 'half typed');
    await u.click(screen.getByRole('link', { name: 'Elsewhere' }));
    expect(await screen.findByRole('heading', { name: 'Elsewhere' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
