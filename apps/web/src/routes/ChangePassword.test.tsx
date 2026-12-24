import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { RequireAuth } from '../auth/RequireAuth';
import { initI18n, setLocale } from '../i18n';
import { db } from '../offline/db';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { ChangePassword } from './ChangePassword';

const TEMP = 'kT7mQ4xWpR9vNc2Z';
const NEW = 'my own long passphrase';

const sessionBody = (token: string, mustChangePassword: boolean, role = 'STOREKEEPER') => ({
  accessToken: token,
  user: { id: 'u', name: 'Amina', role, locale: 'ar', homeProjectId: null, mustChangePassword },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'ar', timezone: 'Africa/Nairobi' },
});

/** Where a successful change lands: shows the token and flag the session now holds. */
function Home() {
  const { session } = useAuth();
  return <p data-testid="home">{`${session?.accessToken ?? 'none'}:${String(session?.user.mustChangePassword)}`}</p>;
}

function renderScreen() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/account/password']}>
        <Routes>
          <Route path="/account/password" element={<RequireAuth offlineOk passwordChange><ChangePassword /></RequireAuth>} />
          <Route path="/" element={<Home />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('ChangePassword', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('ar');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('a forced change is titled for the temporary password and shows no navigation', async () => {
    stubApi({ '/auth/refresh': reply(200, sessionBody('t1', true)) });
    renderScreen();
    expect(await screen.findByRole('heading', { name: 'تغيير كلمة المرور المؤقتة', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    // The way out is still there: signing out is exempt from the gate.
    expect(screen.getByRole('button', { name: 'تسجيل الخروج' })).toBeInTheDocument();
  });

  it('refuses a confirmation that does not match, inline, and sends nothing', async () => {
    const fetch = stubApi({ '/auth/refresh': reply(200, sessionBody('t1', true)) });
    const u = userEvent.setup();
    renderScreen();
    await u.type(await screen.findByLabelText('كلمة المرور المؤقتة'), TEMP);
    await u.type(screen.getByLabelText('كلمة المرور الجديدة'), NEW);
    await u.type(screen.getByLabelText('تأكيد كلمة المرور الجديدة'), `${NEW}x`);
    await u.click(screen.getByRole('button', { name: 'تغيير كلمة المرور' }));
    expect(await screen.findByText('كلمتا المرور غير متطابقتين.')).toBeInTheDocument();
    expect(screen.getByLabelText('تأكيد كلمة المرور الجديدة')).toHaveAttribute('aria-invalid', 'true');
    expect(callsTo(fetch, '/auth/change-password')).toHaveLength(0);
  });

  it('refuses a new password equal to the current one with its own message', async () => {
    const fetch = stubApi({ '/auth/refresh': reply(200, sessionBody('t1', true)) });
    const u = userEvent.setup();
    renderScreen();
    await u.type(await screen.findByLabelText('كلمة المرور المؤقتة'), TEMP);
    await u.type(screen.getByLabelText('كلمة المرور الجديدة'), TEMP);
    await u.type(screen.getByLabelText('تأكيد كلمة المرور الجديدة'), TEMP);
    await u.click(screen.getByRole('button', { name: 'تغيير كلمة المرور' }));
    expect(await screen.findByText('اختر كلمة مرور مختلفة عن الحالية.')).toBeInTheDocument();
    expect(callsTo(fetch, '/auth/change-password')).toHaveLength(0);
  });

  it('a valid change sends both passwords, keeps the new tokens and goes home', async () => {
    const fetch = stubApi({
      '/auth/refresh': reply(200, sessionBody('t1', true)),
      '/auth/change-password': reply(200, sessionBody('t2', false)),
    });
    const u = userEvent.setup();
    renderScreen();
    await u.type(await screen.findByLabelText('كلمة المرور المؤقتة'), TEMP);
    await u.type(screen.getByLabelText('كلمة المرور الجديدة'), NEW);
    await u.type(screen.getByLabelText('تأكيد كلمة المرور الجديدة'), NEW);
    await u.click(screen.getByRole('button', { name: 'تغيير كلمة المرور' }));

    expect(await screen.findByTestId('home')).toHaveTextContent('t2:false');
    const [call] = callsTo(fetch, '/auth/change-password');
    expect(bodyOf(call)).toEqual({ currentPassword: TEMP, newPassword: NEW });
    expect((call?.[1]?.headers as Record<string, string>).authorization).toBe('Bearer t1');
  });

  it('a wrong current password is an inline error: no refresh, no sign-out', async () => {
    const fetch = stubApi({
      '/auth/refresh': reply(200, sessionBody('t1', true)),
      '/auth/change-password': reply(401, { code: 'WRONG_CURRENT_PASSWORD' }),
    });
    const u = userEvent.setup();
    renderScreen();
    await u.type(await screen.findByLabelText('كلمة المرور المؤقتة'), 'not the password');
    await u.type(screen.getByLabelText('كلمة المرور الجديدة'), NEW);
    await u.type(screen.getByLabelText('تأكيد كلمة المرور الجديدة'), NEW);
    await u.click(screen.getByRole('button', { name: 'تغيير كلمة المرور' }));

    expect(await screen.findByText('هذه ليست كلمة مرورك الحالية. حاول مرة أخرى.')).toBeInTheDocument();
    // Only the boot refresh: the 401 is not an expired token.
    expect(callsTo(fetch, '/auth/refresh')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'تغيير كلمة المرور المؤقتة', level: 1 })).toBeInTheDocument();
  });

  it('opened from the user menu (no forced change), it is titled plainly, inside the app frame', async () => {
    stubApi({ '/auth/refresh': reply(200, sessionBody('t1', false)) });
    renderScreen();
    expect(await screen.findByRole('heading', { name: 'تغيير كلمة المرور', level: 1 })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('كلمة المرور الحالية')).toBeInTheDocument();
  });
});

describe('ChangePassword from offline mode (a flagged snapshot)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('ar');
    localStorage.setItem('raseed.deviceId', 'device-1');
    await db.session.bulkPut([
      { key: 'deviceId', value: 'device-1' },
      {
        key: 'snapshot',
        value: {
          user: { id: 'u', name: 'Amina', role: 'STOREKEEPER', locale: 'ar', homeProjectId: null, mustChangePassword: true },
          company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'ar', timezone: 'Africa/Nairobi' },
          deviceId: 'device-1',
          savedAt: '2026-12-10T08:00:00.000Z',
        },
      },
    ]);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('warns, but a submit still reconnects and changes the password once the signal is back (no online event needed)', async () => {
    let up = false;
    const live = stubApi({
      '/auth/refresh': () => (up ? reply(200, sessionBody('t1', true)) : Promise.reject(new TypeError('offline'))),
      '/auth/change-password': reply(200, sessionBody('t2', false)),
    });
    const u = userEvent.setup();
    renderScreen();
    expect(await screen.findByText('اتصل بالإنترنت لتغيير كلمة المرور.')).toBeInTheDocument();

    up = true;
    await u.type(screen.getByLabelText('كلمة المرور المؤقتة'), TEMP);
    await u.type(screen.getByLabelText('كلمة المرور الجديدة'), NEW);
    await u.type(screen.getByLabelText('تأكيد كلمة المرور الجديدة'), NEW);
    await u.click(screen.getByRole('button', { name: 'تغيير كلمة المرور' }));

    expect(await screen.findByTestId('home')).toHaveTextContent('t2:false');
    expect(callsTo(live, '/auth/refresh')).toHaveLength(2);
    expect((callsTo(live, '/auth/change-password')[0]?.[1]?.headers as Record<string, string>).authorization).toBe('Bearer t1');
  });
});

describe('Review Focus 2: a change made in another tab', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('ar');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('a query answered SESSION_REPLACED shows the replaced-session message on the login page, once', async () => {
    const fetch = stubApi({
      '/auth/refresh': reply(200, sessionBody('t1', false, 'MANAGEMENT')),
      // The other tab changed the password: this tab's token belongs to the old session version.
      '/projects': reply(401, { code: 'SESSION_REPLACED' }),
    });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/settings/projects']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'تسجيل الدخول', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('تم فتح هذا الحساب على جهاز آخر. سجّل الدخول مرة أخرى لاستخدامه هنا.')).toBeInTheDocument();
    // No refresh-and-retry loop: the refusal ends the session at once.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(callsTo(fetch, '/auth/refresh')).toHaveLength(1);
    await waitFor(() => expect(callsTo(fetch, '/projects').length).toBeLessThanOrEqual(2));
  });
});
