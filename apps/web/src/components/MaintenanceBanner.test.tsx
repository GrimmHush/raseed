import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SubscriptionContext, type SubscriptionValue } from '../auth/useSubscription';
import { initI18n, setLocale } from '../i18n';
import { MaintenanceBanner } from './MaintenanceBanner';

// 21:00 to 23:00 Nairobi (+03:00) on 10 January 2027.
const WINDOW = { startsAt: '2027-01-10T18:00:00.000Z', endsAt: '2027-01-10T20:00:00.000Z' };

function show(maintenance: SubscriptionValue['maintenance'], timeZone: string | null = 'Africa/Nairobi') {
  const value: SubscriptionValue = { subscription: null, timeZone, maintenance, writable: true, refetch: async () => undefined };
  return render(<SubscriptionContext.Provider value={value}><MaintenanceBanner /></SubscriptionContext.Provider>);
}

function now(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}

describe('MaintenanceBanner (M26)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    now('2027-01-05T09:00:00.000Z');
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('null renders nothing', () => {
    show(null);
    expect(screen.queryByTestId('maintenance-banner')).not.toBeInTheDocument();
  });

  it("before the start it names the day and both times in the company's zone", () => {
    show(WINDOW);
    expect(screen.getByTestId('maintenance-banner')).toHaveTextContent(
      'Planned maintenance on Jan 10, 2027, 9:00 PM to 11:00 PM. Raseed Stock may be unavailable then; entries saved offline will sync afterwards.',
    );
  });

  it('a window that crosses midnight in the company zone shows the end with its own date', () => {
    show({ startsAt: '2027-01-10T18:00:00.000Z', endsAt: '2027-01-10T22:00:00.000Z' });
    expect(screen.getByTestId('maintenance-banner')).toHaveTextContent('Planned maintenance from Jan 10, 2027, 9:00 PM to Jan 11, 2027, 1:00 AM.');
  });

  it("the day is the company zone's, not the device's: 18:00 to 20:00 UTC on the 10th is the 11th in Auckland", () => {
    show(WINDOW, 'Pacific/Auckland');
    expect(screen.getByTestId('maintenance-banner')).toHaveTextContent('Planned maintenance on Jan 11, 2027, 7:00 AM to 9:00 AM.');
  });

  it('the banner is a status region, not an alert', () => {
    show(WINDOW);
    const banner = screen.getByTestId('maintenance-banner');
    expect(banner).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('at the start instant it says under way', () => {
    now(WINDOW.startsAt);
    show(WINDOW);
    expect(screen.getByTestId('maintenance-banner')).toHaveTextContent('Maintenance is under way until 11:00 PM.');
  });

  it('in Arabic the date and times use Western digits', async () => {
    await setLocale('ar');
    show(WINDOW);
    const text = screen.getByTestId('maintenance-banner').textContent ?? '';
    expect(text).toMatch(/2027/);
    expect(text).toMatch(/10/);
    expect(text).not.toMatch(/[٠-٩۰-۹]/);
  });

  it('a throwing localStorage on read still shows the banner', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    show(WINDOW);
    expect(screen.getByTestId('maintenance-banner')).toBeInTheDocument();
  });

  it('a throwing localStorage on write: Dismiss still hides it for this render', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show(WINDOW);
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('maintenance-banner')).not.toBeInTheDocument();
  });

  it('during the window it says maintenance is under way until the end time', () => {
    now('2027-01-10T19:00:00.000Z');
    show(WINDOW);
    expect(screen.getByTestId('maintenance-banner')).toHaveTextContent('Maintenance is under way until 11:00 PM. Entries saved offline will sync afterwards.');
  });

  it('Dismiss hides it and it stays hidden for the same startsAt after a remount', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const view = show(WINDOW);
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('maintenance-banner')).not.toBeInTheDocument();
    expect(localStorage.getItem(`raseed.maintenanceDismissed.${WINDOW.startsAt}`)).not.toBeNull();
    view.unmount();
    show(WINDOW);
    expect(screen.queryByTestId('maintenance-banner')).not.toBeInTheDocument();
  });

  it('a different startsAt shows it again', async () => {
    localStorage.setItem(`raseed.maintenanceDismissed.${WINDOW.startsAt}`, '1');
    show({ startsAt: '2027-01-11T18:00:00.000Z', endsAt: '2027-01-11T20:00:00.000Z' });
    expect(screen.getByTestId('maintenance-banner')).toBeInTheDocument();
  });

  it('a malformed value from /me renders nothing', () => {
    show({ startsAt: 'soon', endsAt: 'later' });
    expect(screen.queryByTestId('maintenance-banner')).not.toBeInTheDocument();
  });

  it('after the end instant it renders nothing', () => {
    now('2027-01-10T20:00:00.000Z');
    show(WINDOW);
    expect(screen.queryByTestId('maintenance-banner')).not.toBeInTheDocument();
  });
});
