import { fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from '../routes/Dashboard';
import { Login } from '../routes/Login';
import { initI18n, setLocale } from '../i18n';
import { reply, stubApi } from '../test/stubApi';
import * as offline from '../offline/OfflineProvider';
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
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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

  it('a screen opened without a network says it needs one; the one already open stays (D-218)', async () => {
    stubApi({
      '/auth/refresh': reply(200, {
        accessToken: 't',
        user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: null },
        company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
      }),
    });
    const net = vi.spyOn(offline, 'useOffline').mockReturnValue({ online: true } as never);
    const tree = () => (
      <AuthProvider>
        <MemoryRouter initialEntries={['/form']}>
          <Routes>
            <Route path="/form" element={<RequireAuth><p>half-filled form</p><Link to="/items">items</Link></RequireAuth>} />
            <Route path="/items" element={<RequireAuth><p>item list</p></RequireAuth>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );
    const { rerender } = render(tree());
    await screen.findByText('half-filled form');
    net.mockReturnValue({ online: false, pending: 0, issues: 0, waitingFor: [] } as never);
    rerender(tree());
    expect(screen.getByText('half-filled form')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'items' }));
    expect(await screen.findByRole('heading', { name: 'Needs a connection' })).toBeInTheDocument();
    expect(screen.queryByText('item list')).not.toBeInTheDocument();
    net.mockReturnValue({ online: true, pending: 0, issues: 0, waitingFor: [] } as never);
    rerender(tree());
    expect(await screen.findByText('item list')).toBeInTheDocument();
  });

  it('redirects to login when the refresh is rejected', async () => {
    stubApi();
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Log in', level: 1 })).toBeInTheDocument();
  });
});
