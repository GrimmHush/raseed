import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import en from '../help/content/en/whats-new.md?raw';
import { initI18n, setLocale } from '../i18n';
import { LATEST_NEWS, NEWS_SEEN_PREFIX, isNewsSeen } from '../news/latestNews';
import { TOUR_SEEN_PREFIX, endTour } from '../tour/tourStore';
import { NewsNotice } from './NewsNotice';

const show = () => render(<MemoryRouter><NewsNotice /></MemoryRouter>);

describe('NewsNotice (D-230)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({ session: { user: { id: 'u' }, company: { id: 'c' } } } as unknown as ReturnType<typeof auth.useAuth>);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([['Dismiss', 'button'], ["See what's new", 'link']] as const)('tells a user who knows the app, until %s', async (name, role) => {
    localStorage.setItem(`${TOUR_SEEN_PREFIX}u`, '1');
    const { unmount } = show();
    expect(screen.getByTestId('news-notice')).toHaveTextContent('New in Raseed Stock');
    await userEvent.click(screen.getByRole(role, { name }));
    expect(screen.queryByTestId('news-notice')).toBeNull();
    unmount();
    show();
    expect(screen.queryByTestId('news-notice')).toBeNull();
  });

  it('comes back for something newer', () => {
    localStorage.setItem(`${TOUR_SEEN_PREFIX}u`, '1');
    localStorage.setItem(`${NEWS_SEEN_PREFIX}u`, '2026-01-01');
    show();
    expect(screen.getByTestId('news-notice')).toBeInTheDocument();
  });

  it('says nothing to a new user, before the walkthrough or after it', () => {
    const { unmount } = show();
    expect(screen.queryByTestId('news-notice')).toBeNull();
    unmount();
    endTour('u');
    expect(isNewsSeen('u')).toBe(true);
  });

  it('the page it opens has a section for that month', () => {
    const month = new Date(`${LATEST_NEWS}T00:00:00Z`).toLocaleDateString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    expect(en).toContain(`# ${month}`);
  });
});
