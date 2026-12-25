import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearKnown, writeKnown } from '../auth/alertStore';
import * as auth from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { forgetClearedAlerts, markAlertsSeen, unseenAlerts } from '../offline/seenAlerts';
import { UrgentNotice } from './UrgentNotice';

const know = (...urgentIds: string[]) => act(() => writeKnown('c:u', { urgent: urgentIds.length, attention: 0, followUp: 0, urgentIds }));
const open = (path = '/items') => render(<MemoryRouter initialEntries={[path]}><UrgentNotice /></MemoryRouter>);
const card = () => screen.queryByTestId('urgent-notice');

describe('UrgentNotice (D-223)', () => {
  beforeEach(async () => {
    localStorage.clear();
    clearKnown();
    await initI18n();
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({ session: { user: { id: 'u' }, company: { id: 'c' } } } as unknown as ReturnType<typeof auth.useAuth>);
  });
  afterEach(() => vi.restoreAllMocks());

  it('says how many are new and leads to them; dismissed, it comes back only for a new one', async () => {
    open();
    know('a', 'b');
    expect(card()).toHaveTextContent('2 new urgent alerts');
    expect(screen.getByRole('link', { name: 'View' })).toHaveAttribute('href', '/alerts');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(card()).toBeNull();
    // The same number, but one of them is another alert.
    know('b', 'c');
    expect(card()).toHaveTextContent('1 new urgent alert');
  });

  it('an alert that cleared and came back is new again', async () => {
    open();
    know('a');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    // What AlertWatch does with each answer.
    forgetClearedAlerts('u', []);
    know();
    know('a');
    expect(card()).not.toBeNull();
  });

  it('opening the alerts page is reading them; the dashboard lists them itself', () => {
    const { unmount } = open('/');
    know('a');
    expect(card()).toBeNull();
    unmount();
    const alerts = open('/alerts');
    expect(card()).toBeNull();
    alerts.unmount();
    open();
    expect(card()).toBeNull();
  });

  it('an older server names none, and nothing shows', () => {
    open();
    act(() => writeKnown('c:u', { urgent: 3, attention: 0, followUp: 0 }));
    expect(card()).toBeNull();
  });

  it('a tab that has read less does not bring back what another tab dismissed', () => {
    markAlertsSeen('u', ['a', 'b']);
    markAlertsSeen('u', ['a']);
    open();
    know('a', 'b');
    expect(card()).toBeNull();
    expect(unseenAlerts('u', ['a', 'b', 'c'])).toEqual(['c']);
  });
});
