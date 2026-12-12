import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { stubApi } from '../test/stubApi';
import { sessionAs } from '../test/subscriptionFixtures';
import { AddUserForm } from './AddUserForm';

const SEATS_FULL = 'Every seat in this project is in use. Add an extra seat or deactivate a user to add another.';

/** Shows the signed-in role, so an absence is asserted only once the session is known. */
function Role() {
  const { session } = useAuth();
  return session ? <p data-testid="role">{session.user.role}</p> : null;
}

function open(role: string, seatsFull: boolean) {
  stubApi({ '/auth/refresh': sessionAs(role) });
  return render(
    <AuthProvider>
      <MemoryRouter>
        <AddUserForm projectId="p1" projectName="Westlands" seatsFull={seatsFull} onCreated={() => {}} onSeatLimit={() => {}} />
        <Role />
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('AddUserForm', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  // Checklist 01: a disabled "Add user" explains why and links to upgrade. Billing is MANAGEMENT's alone (HANDOVER 4).
  it('seats full shows an upgrade link to MANAGEMENT only', async () => {
    const full = open('MANAGEMENT', true);
    expect(await screen.findByTestId('role')).toHaveTextContent('MANAGEMENT');
    expect(screen.getByText(SEATS_FULL)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Buy a seat or upgrade your plan' })).toHaveAttribute('href', '/settings/billing');
    full.unmount();

    // Seats free: nothing to upgrade for.
    const free = open('MANAGEMENT', false);
    expect(await screen.findByTestId('role')).toHaveTextContent('MANAGEMENT');
    expect(screen.getByRole('button', { name: 'Add user' })).toBeEnabled();
    expect(screen.queryByRole('link', { name: 'Buy a seat or upgrade your plan' })).not.toBeInTheDocument();
    free.unmount();

    for (const role of ['STOREKEEPER', 'STORES_MANAGER', 'ACCOUNTANT']) {
      const view = open(role, true);
      // The same full-seat note is there; only the link is withheld.
      expect(await screen.findByTestId('role')).toHaveTextContent(role);
      expect(screen.getByText(SEATS_FULL)).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Buy a seat or upgrade your plan' })).not.toBeInTheDocument();
      view.unmount();
    }
  });
});
