import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../auth/AuthProvider';
import { UpdateBanner } from '../components/UpdateBanner';
import { initI18n, setLocale } from '../i18n';
import enAuth from '../locales/en/auth.json';
import enLanding from '../locales/en/landing.json';
import { db } from '../offline/db';
import { deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { PublicPageUpdate } from './PublicPageUpdate';
import { registerUpdates, resetUpdateStore } from './updateStore';

const hooks = vi.hoisted(() => ({
  updateSW: vi.fn(async () => {}),
  options: {} as { onNeedRefresh?: () => void },
}));
vi.mock('virtual:pwa-register', () => ({
  registerSW: (options: typeof hooks.options) => {
    hooks.options = options;
    return hooks.updateSW;
  },
}));

const waiting = () => act(() => hooks.options.onNeedRefresh?.());

function openAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App />);
}

/** Lets pending effects and promises run, so a "not called" is not just "not called yet". */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

/** Another open tab of the site: 'hold' answers every question, 'clean' (signed out, nothing typed) never answers. */
const peers: BroadcastChannel[] = [];
function otherTab(kind: 'hold' | 'clean') {
  const peer = new BroadcastChannel('raseed-update');
  peers.push(peer);
  const asked = vi.fn();
  peer.onmessage = (event: MessageEvent<{ type: string; id: string }>) => {
    if (event.data.type !== 'may-apply') return;
    asked();
    if (kind === 'hold') peer.postMessage({ type: 'hold', id: event.data.id });
  };
  return asked;
}

/** M21 Task 8: a signed-out page applies a waiting worker itself; signed-in screens keep UpdateBanner (D-047). */
describe('a waiting update on a signed-out page', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    hooks.updateSW.mockClear();
    resetUpdateStore();
    registerUpdates();
  });
  afterEach(() => {
    cleanup();
    peers.splice(0).forEach((p) => p.close());
    window.history.pushState({}, '', '/');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('on the landing, applies the update at once (updateSW(true): the page reloads into the new build)', async () => {
    stubApi();
    openAt('/');
    expect(await screen.findByRole('heading', { name: enLanding.hero.title, level: 1 })).toBeInTheDocument();
    expect(hooks.updateSW).not.toHaveBeenCalled(); // control: nothing is waiting yet
    waiting();
    await waitFor(() => expect(hooks.updateSW).toHaveBeenCalledWith(true));
    expect(hooks.updateSW).toHaveBeenCalledTimes(1);
  });

  it('a worker already waiting at page load is applied once the session settles signed out, not before', async () => {
    const refresh = deferred<Reply>();
    stubApi({ '/auth/refresh': () => refresh.promise });
    waiting();
    openAt('/');
    await settle();
    // Restoring: this may yet be a signed-in user, whose update stays theirs to choose.
    expect(hooks.updateSW).not.toHaveBeenCalled();
    refresh.resolve(reply(401, { code: 'UNAUTHENTICATED' }));
    expect(await screen.findByRole('heading', { name: enLanding.hero.title, level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(hooks.updateSW).toHaveBeenCalledWith(true));
    expect(hooks.updateSW).toHaveBeenCalledTimes(1);
  });

  it('on /login with a typed email, waits for the next navigation', async () => {
    stubApi();
    openAt('/login');
    const email = await screen.findByLabelText(enAuth.login.identifier);
    await userEvent.type(email, 'saif@example.com');
    waiting();
    await settle();
    expect(hooks.updateSW).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('link', { name: enAuth.login.forgot }));
    expect(await screen.findByRole('heading', { name: enAuth.forgotPassword.title, level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(hooks.updateSW).toHaveBeenCalledWith(true));
  });

  it('on /login with nothing typed, applies at once', async () => {
    stubApi();
    openAt('/login');
    await screen.findByLabelText(enAuth.login.identifier);
    waiting();
    await waitFor(() => expect(hooks.updateSW).toHaveBeenCalledWith(true));
  });

  it('another tab that holds (signed in, banner or dirty form) stops the apply; the next navigation asks again', async () => {
    stubApi();
    const asked = otherTab('hold');
    openAt('/login');
    await screen.findByLabelText(enAuth.login.identifier);
    waiting();
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 600)); // past the handshake wait
    expect(hooks.updateSW).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('link', { name: enAuth.login.forgot }));
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(hooks.updateSW).not.toHaveBeenCalled();
  });

  it('another tab that is signed out and clean does not object: applied', async () => {
    stubApi();
    const asked = otherTab('clean');
    openAt('/');
    await screen.findByRole('heading', { name: enLanding.hero.title, level: 1 });
    waiting();
    await waitFor(() => expect(hooks.updateSW).toHaveBeenCalledWith(true));
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('without BroadcastChannel the other tabs cannot be asked: never applied automatically', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    resetUpdateStore();
    registerUpdates();
    stubApi();
    openAt('/');
    await screen.findByRole('heading', { name: enLanding.hero.title, level: 1 });
    waiting();
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(hooks.updateSW).not.toHaveBeenCalled();
  });

  it.each([
    ['with an UpdateBanner mounted, never applies', true, false],
    ['without one (control), applies', false, true],
  ])('signed out %s', async (_name, banner, applies) => {
    stubApi();
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/x']}>
          <PublicPageUpdate />
          {banner && <UpdateBanner />}
        </MemoryRouter>
      </AuthProvider>,
    );
    await settle(); // the session settles signed out
    waiting();
    if (applies) await waitFor(() => expect(hooks.updateSW).toHaveBeenCalledWith(true));
    else {
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(hooks.updateSW).not.toHaveBeenCalled();
    }
  });

  it('on the emailed reset link, waits: the token lives in the page state only', async () => {
    stubApi();
    openAt('/reset-password?token=abc');
    expect(await screen.findByRole('heading', { name: enAuth.resetPassword.title, level: 1 })).toBeInTheDocument();
    waiting();
    await settle();
    expect(hooks.updateSW).not.toHaveBeenCalled();
  });
});

describe('a waiting update on a signed-in screen, online', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    hooks.updateSW.mockClear();
    resetUpdateStore();
    registerUpdates();
  });
  afterEach(() => {
    cleanup();
    window.history.pushState({}, '', '/');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('never applies it by itself: the banner offers Reload', async () => {
    stubApi({
      '/auth/refresh': reply(200, {
        accessToken: 't',
        user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
        company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
      }),
      '/projects': reply(200, { projects: [], usage: { used: 0, max: 3 } }),
    });
    openAt('/settings/projects');
    expect(await screen.findByRole('heading', { name: 'Projects', level: 1 })).toBeInTheDocument();
    waiting();
    expect(await screen.findByText('New version available')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(hooks.updateSW).not.toHaveBeenCalled();
  });
});

describe('a waiting update on a signed-in screen', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    hooks.updateSW.mockClear();
    resetUpdateStore();
    registerUpdates();
    // A storekeeper's offline snapshot: signed in, every screen in AppShell (as App.test.tsx's offline routes).
    localStorage.setItem('raseed.deviceId', 'device-1');
    await db.session.bulkPut([
      { key: 'deviceId', value: 'device-1' },
      {
        key: 'snapshot',
        value: {
          user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: 'p1' },
          company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
          deviceId: 'device-1',
          savedAt: '2026-12-04T08:00:00.000Z',
        },
      },
    ]);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
  });
  afterEach(async () => {
    cleanup();
    window.history.pushState({}, '', '/');
    await db.session.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('never applies it by itself: the banner offers Reload, across a navigation too', async () => {
    openAt('/reports');
    expect(await screen.findByRole('heading', { name: 'Needs a connection', level: 1 })).toBeInTheDocument();
    waiting();
    expect(await screen.findByText('New version available')).toBeInTheDocument();
    await settle();
    expect(hooks.updateSW).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('link', { name: 'Record a movement' }));
    expect(await screen.findByRole('heading', { name: 'Record movement', level: 1 })).toBeInTheDocument();
    await settle();
    expect(hooks.updateSW).not.toHaveBeenCalled();
  });
});
