import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from '../routes/Dashboard';
import { Login } from '../routes/Login';
import { initI18n, setLocale } from '../i18n';
import { reply, stubApi } from '../test/stubApi';
import { AuthProvider } from './AuthProvider';
import { RequireAuth } from './RequireAuth';

function renderApp() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<RequireAuth><Dashboard /></RequireAuth>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('RequireAuth with a restorable session', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the dashboard after reload when the refresh cookie is valid', async () => {
    stubApi({
      '/auth/refresh': reply(200, {
        accessToken: 't',
        user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
        company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
      }),
    });
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Log in' })).not.toBeInTheDocument();
  });

  it('renders nothing, and does not redirect, while the restore is in flight', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const { container } = renderApp();
    expect(container).toBeEmptyDOMElement();
  });

  it('redirects to login when the refresh is rejected', async () => {
    stubApi();
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Log in', level: 1 })).toBeInTheDocument();
  });
});
