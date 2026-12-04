import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { sessionAs } from '../test/subscriptionFixtures';
import { FakeCheckout } from './FakeCheckout';

describe('FakeCheckout', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('Pay posts the ref and returns to the billing page', async () => {
    const mock = stubApi({ '/auth/refresh': sessionAs('MANAGEMENT'), '/billing/fake/complete': reply(200, { outcome: 'APPLIED' }) });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/billing/fake-checkout?ref=rsd_a_1']}>
          <Routes>
            <Route path="/billing/fake-checkout" element={<FakeCheckout />} />
            <Route path="/settings/billing" element={<p>billing page</p>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Pay' }));
    expect(await screen.findByText('billing page')).toBeInTheDocument();
    const calls = callsTo(mock, '/billing/fake/complete');
    expect(calls).toHaveLength(1);
    expect(bodyOf(calls[0])).toEqual({ ref: 'rsd_a_1' });
  });

  it('shows a translated error and stays when the payment cannot be completed', async () => {
    stubApi({ '/auth/refresh': sessionAs('MANAGEMENT'), '/billing/fake/complete': reply(404, { code: 'NOT_FOUND' }) });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/billing/fake-checkout?ref=x']}>
          <Routes><Route path="/billing/fake-checkout" element={<FakeCheckout />} /></Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Pay' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
  });
});
