import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { EDIT_REQUESTS_CHANGED } from '../routes/editRequestsChanged';
import { reply, stubApi } from '../test/stubApi';
import { AlertWatch, resetAlertWatchStore } from './AlertWatch';
import { DecisionNotice } from './DecisionNotice';

const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Karim', role: 'STOREKEEPER', locale: 'en', homeProjectId: 'p' },
  company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
});

function open(decided: () => number, path = '/items') {
  stubApi({ '/auth/refresh': session, '/alerts': () => reply(200, { alerts: [], counts: { EDIT_REQUESTS_DECIDED: decided() } }) });
  render(<AuthProvider><MemoryRouter initialEntries={[path]}><DecisionNotice /><AlertWatch /></MemoryRouter></AuthProvider>);
}

describe('DecisionNotice (D-219)', () => {
  beforeEach(async () => {
    localStorage.clear();
    resetAlertWatchStore();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('says how many answers wait, leads to them, and goes once they were seen', async () => {
    let decided = 2;
    open(() => decided);
    expect(await screen.findByTestId('decision-notice')).toHaveTextContent('A manager answered 2 of your edit requests.');
    expect(screen.getByRole('link', { name: 'See the answer' })).toHaveAttribute('href', '/edit-requests');
    decided = 0;
    act(() => { window.dispatchEvent(new Event(EDIT_REQUESTS_CHANGED)); });
    await waitFor(() => expect(screen.queryByTestId('decision-notice')).not.toBeInTheDocument());
  });

  it('is not shown on the screen that has the answers', async () => {
    open(() => 1, '/edit-requests');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('decision-notice')).not.toBeInTheDocument();
  });
});
