import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import * as auth from '../../auth/AuthProvider';
import { clearKnown } from '../../auth/alertStore';
import { SubscriptionProvider } from '../../auth/SubscriptionProvider';
import { RouteFocus } from '../RouteFocus';
import { AppShell } from './AppShell';
import { LegalStatusProvider } from './LegalStatus';
import { resetShellSettled, SHELL_SETTLE_CAP_MS, ShellSettleProvider } from './useShellSettled';

interface Deferred { resolve: (v: unknown) => void; reject: (e: unknown) => void }

let pending: Record<string, Deferred[]> = {};
/** Every read the shell (or a route) made: `/me`, `/alerts`, `/route-data`. */
let calls: string[] = [];

function deferredFetch(path: string) {
  calls.push(path);
  return new Promise((resolve, reject) => {
    (pending[path] ??= []).push({ resolve, reject });
  });
}

function signInAs(userId = 'u', offline = false, role = 'STOREKEEPER') {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session: {
      accessToken: 't',
      user: { id: userId, name: 'Saif', role, locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    },
    loading: false, restoring: false, offline, notice: null,
    signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(),
    authedFetch: vi.fn((path: string) => deferredFetch(path)) as never,
    updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
  } as never);
}

/** A route that starts its own read on mount and keeps typed state, as a form does. */
function Screen({ name }: { name: string }) {
  const [text, setText] = useState('');
  const { authedFetch } = auth.useAuth();
  const navigate = useNavigate();
  useEffect(() => { void authedFetch('/route-data').catch(() => undefined); }, [authedFetch]);
  return (
    <AppShell>
      <main id="main">
        <h1>{name}</h1>
        <label>Note<input value={text} onChange={(e) => setText(e.target.value)} /></label>
        <button type="button" onClick={() => { void navigate(name === 'A' ? '/b' : '/a'); }}>Go</button>
      </main>
    </AppShell>
  );
}

function renderApp() {
  return render(tree());
}
function tree() {
  return (
    <MemoryRouter initialEntries={['/a']}>
      <RouteFocus />
      <SubscriptionProvider>
        <LegalStatusProvider>
          <ShellSettleProvider>
            <Routes>
              <Route path="/a" element={<Screen name="A" />} />
              <Route path="/b" element={<Screen name="B" />} />
            </Routes>
          </ShellSettleProvider>
        </LegalStatusProvider>
      </SubscriptionProvider>
    </MemoryRouter>
  );
}

const content = () => screen.getByTestId('shell-content');
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
async function answer(path: string, value: unknown) {
  await act(async () => { pending[path]?.shift()?.resolve(value); });
  await flush();
}
async function fail(path: string) {
  await act(async () => { pending[path]?.shift()?.reject(new Error('network')); });
  await flush();
}
const URGENT = { alerts: [], counts: { MIN_QTY: 1 } };
const NONE = { alerts: [], counts: {} };

describe('useShellSettled (M22 T15)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    pending = {};
    calls = [];
    resetShellSettled();
    clearKnown();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not hold without the provider', () => {
    signInAs();
    render(<MemoryRouter><AppShell><main id="main">Page body</main></AppShell></MemoryRouter>);
    expect(content()).not.toHaveAttribute('hidden');
    expect(screen.getByText('Page body')).toBeVisible();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('holds the page until the first /me and alerts read settle', async () => {
    signInAs();
    renderApp();
    await flush();
    expect(content()).toHaveAttribute('hidden');
    expect(content()).not.toHaveClass('contents'); // a display class would beat [hidden] in the browser
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    await answer('/me', { company: { subscription: null } });
    expect(content()).toHaveAttribute('hidden');
    await answer('/alerts?only=counts', URGENT);
    expect(content()).not.toHaveAttribute('hidden');
    expect(content()).toHaveClass('contents');
    expect(screen.queryByRole('status')).toBeNull();
    // The count is already in place in the frame the page shows in.
    expect(screen.getAllByTestId(/alerts-count$/).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'A' })).toBeVisible();
  });

  it('waits for /me when the alerts answer first', async () => {
    signInAs();
    renderApp();
    await flush();
    await answer('/alerts?only=counts', NONE);
    expect(content()).toHaveAttribute('hidden');
    await answer('/me', {});
    expect(content()).not.toHaveAttribute('hidden');
  });

  it('holds a manager until the terms status read settles too (it can raise TermsNotice)', async () => {
    signInAs('u', false, 'MANAGEMENT');
    renderApp();
    await flush();
    expect(calls).toContain('/legal/status');
    await answer('/me', {});
    await answer('/alerts?only=counts', NONE);
    expect(content()).toHaveAttribute('hidden');
    await answer('/legal/status', null);
    expect(content()).not.toHaveAttribute('hidden');
  });

  it('a failed read settles too', async () => {
    signInAs();
    renderApp();
    await flush();
    await fail('/me');
    expect(content()).toHaveAttribute('hidden');
    await fail('/alerts?only=counts');
    expect(content()).not.toHaveAttribute('hidden');
    expect(screen.queryAllByTestId(/alerts-count$/)).toHaveLength(0);
  });

  it('shows the page after the cap', async () => {
    signInAs();
    renderApp();
    await flush();
    await act(async () => { vi.advanceTimersByTime(SHELL_SETTLE_CAP_MS - 1); });
    expect(content()).toHaveAttribute('hidden');
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(content()).not.toHaveAttribute('hidden');
    expect(screen.getByRole('heading', { name: 'A' })).toBeVisible();
  });

  it('does not hold offline', async () => {
    signInAs('u', true);
    renderApp();
    expect(content()).not.toHaveAttribute('hidden');
    expect(calls).not.toContain('/me');
  });

  it('an offline cold start that comes back online never hides the page it showed', async () => {
    signInAs('u', true);
    const { rerender } = renderApp();
    expect(content()).not.toHaveAttribute('hidden');
    await flush();
    signInAs('u', false); // reconnected: /me and the alerts are read again, unanswered yet
    rerender(tree());
    await flush();
    expect(calls).toContain('/me');
    expect(content()).not.toHaveAttribute('hidden');
  });

  it('does not hold on the next navigation', async () => {
    signInAs();
    renderApp();
    await flush();
    await answer('/me', {});
    await answer('/alerts?only=counts', NONE);
    expect(content()).not.toHaveAttribute('hidden');
    // The next screen's shell is a new mount (another route), its alerts read again in flight.
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await flush();
    expect(screen.getByRole('heading', { name: 'B' })).toBeVisible();
    expect(content()).not.toHaveAttribute('hidden');
  });

  it('a remount mid-hold keeps the cap counted from the first mount', async () => {
    signInAs();
    renderApp();
    await flush();
    await act(async () => { vi.advanceTimersByTime(SHELL_SETTLE_CAP_MS - 100); });
    // Held content is out of the accessibility tree; a redirect still remounts the shell.
    fireEvent.click(screen.getByRole('button', { name: 'Go', hidden: true }));
    await flush();
    expect(content()).toHaveAttribute('hidden');
    await act(async () => { vi.advanceTimersByTime(100); });
    expect(content()).not.toHaveAttribute('hidden');
  });

  it('a new user is held again', async () => {
    signInAs('u');
    const { unmount } = renderApp();
    await flush();
    await answer('/me', {});
    await answer('/alerts?only=counts', NONE);
    expect(content()).not.toHaveAttribute('hidden');
    unmount();
    clearKnown(); // AuthProvider does this when another user is adopted
    signInAs('someone-else');
    renderApp();
    await flush();
    expect(content()).toHaveAttribute('hidden');
  });

  it('the route\'s content mounts while held, and keeps its state when shown', async () => {
    signInAs();
    renderApp();
    await flush();
    expect(content()).toHaveAttribute('hidden');
    expect(calls).toContain('/route-data');
    const note = screen.getByLabelText('Note', { selector: 'input' }) as HTMLInputElement;
    fireEvent.change(note, { target: { value: 'typed while held' } });
    await act(async () => { vi.advanceTimersByTime(SHELL_SETTLE_CAP_MS); });
    expect(content()).not.toHaveAttribute('hidden');
    // The same element, not a remount.
    expect(screen.getByLabelText('Note', { selector: 'input' })).toBe(note);
    expect(note.value).toBe('typed while held');
  });

  it('defers the route focus while held and gives it when the page shows', async () => {
    signInAs();
    renderApp();
    await flush();
    await answer('/me', {});
    await answer('/alerts?only=counts', NONE);
    // A fresh page view for the same owner would not hold, so reset and navigate before settling.
    resetShellSettled();
    clearKnown();
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await flush();
    expect(content()).toHaveAttribute('hidden');
    const heading = screen.getByRole('heading', { name: 'B', hidden: true });
    expect(document.activeElement).not.toBe(heading);
    await act(async () => { vi.advanceTimersByTime(SHELL_SETTLE_CAP_MS); });
    expect(content()).not.toHaveAttribute('hidden');
    expect(document.activeElement).toBe(heading);
  });

  it('the skip link does not try to focus a held page', async () => {
    signInAs();
    renderApp();
    await flush();
    fireEvent.click(screen.getByRole('link', { name: /skip to/i }));
    expect(document.activeElement).not.toBe(document.querySelector('main'));
  });
});
