import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { Role } from '@raseed/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import ar from '../locales/ar/common.json';
import en from '../locales/en/common.json';
import { NAV_ENTRIES } from '../components/AppNav';
import { stepsFor } from './steps';
import { placeCard } from './Tour';
import { TourHost } from './TourHost';
import { askForTour, endTour, isTourSeen, setScreenReady, tour } from './tourStore';

const signIn = (role: string, offline = false) =>
  vi.spyOn(auth, 'useAuth').mockReturnValue({ offline, session: { user: { id: 'u', role }, company: { id: 'c' } } } as unknown as ReturnType<typeof auth.useAuth>);
/** Every screen of the app, as far as the walkthrough can tell. */
function Screen() {
  const { pathname } = useLocation();
  return <main><header><h1>Screen {pathname}</h1></header></main>;
}
const open = (path = '/', ready = true) => {
  setScreenReady(ready);
  return render(<MemoryRouter initialEntries={[path]}><Routes><Route path="*" element={<Screen />} /></Routes><TourHost /></MemoryRouter>);
};

describe('the walkthrough (D-225)', () => {
  beforeEach(async () => {
    localStorage.clear();
    // jsdom lays nothing out: what is in the page counts as on screen.
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList);
    tour.startsByItself = true;
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { cleanup(); endTour('nobody'); setScreenReady(false); tour.startsByItself = false; vi.restoreAllMocks(); });

  it('greets a new user on their home screen, opens each screen in turn, and does not come back', async () => {
    signIn(Role.MANAGEMENT);
    const { unmount } = open();
    const box = within(await screen.findByRole('dialog', { name: 'Welcome to Raseed Stock' }));
    expect(box.getByText('1 of 13')).toBeInTheDocument();
    await userEvent.click(box.getByRole('button', { name: 'Show me' }));
    expect(await screen.findByRole('heading', { name: en.tour.figures.title }, { timeout: 3000 })).toHaveFocus();
    const seen: string[] = [];
    for (const { key, path } of stepsFor(Role.MANAGEMENT).slice(2, -1)) {
      await userEvent.click(box.getByRole('button', { name: 'Next' }));
      expect(await screen.findByRole('heading', { name: (en.tour as unknown as Record<string, { title: string }>)[key]!.title }, { timeout: 3000 })).toHaveFocus();
      if (path) {
        expect(document.querySelector('main h1')).toHaveTextContent(`Screen ${path}`);
        seen.push(path);
      }
    }
    expect(seen).toEqual(['/settings/projects', '/settings/users', '/items', '/transfers', '/plan', '/assets', '/alerts', '/reports', '/settings/billing']);
    await userEvent.click(box.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: en.tour.billing.title })).toHaveFocus();
    await userEvent.click(box.getByRole('button', { name: 'Skip' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('main h1')).toHaveTextContent('Screen /');
    expect(document.querySelector('main h1')!.textContent).toBe('Screen /');
    unmount();
    expect(isTourSeen('u')).toBe(true);
  }, 30_000);

  it('without a connection it opens no screen, and still says what each is for', async () => {
    signIn(Role.STOREKEEPER, true);
    open('/movements/new');
    act(() => askForTour());
    const box = within(await screen.findByRole('dialog'));
    for (let i = 1; i < stepsFor(Role.STOREKEEPER).length; i += 1) await userEvent.click(box.getByRole('button', { name: i === 1 ? 'Show me' : 'Next' }));
    expect(box.queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(document.querySelector('main h1')).toHaveTextContent('Screen /movements/new');
    await userEvent.click(box.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('skipped, it is over; asked for in Help & support, it starts again', async () => {
    signIn(Role.STOREKEEPER);
    open('/movements/new');
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => askForTour());
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it.each([
    ['another screen', Role.MANAGEMENT, '/items', false, true],
    ['a screen still loading', Role.MANAGEMENT, '/', false, false],
    ['offline', Role.MANAGEMENT, '/', true, true],
  ])('does not start by itself on %s', async (_name, role, path, offline, ready) => {
    signIn(role, offline);
    open(path, ready);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('every step of every role has its words, in both languages', () => {
    for (const role of Object.values(Role)) {
      for (const { key } of stepsFor(role)) {
        for (const words of [en.tour, ar.tour] as Record<string, unknown>[]) expect(words[key], `${role} ${key}`).toMatchObject({ title: expect.any(String), body: expect.any(String) });
      }
    }
  });

  it('takes each role only to screens it may open', () => {
    for (const role of Object.values(Role)) {
      for (const { path } of stepsFor(role)) {
        if (!path) continue;
        const entry = NAV_ENTRIES.find((e) => e.to === path);
        expect(entry, path).toBeDefined();
        expect(!entry!.roles || entry!.roles.includes(role), `${role} ${path}`).toBe(true);
      }
    }
  });

  it('puts the card below its target, above it at the foot of the window, and never outside', () => {
    const view = { width: 390, height: 800 };
    const card = { width: 350, height: 200 };
    expect(placeCard(new DOMRect(340, 10, 44, 44), card, view).card).toEqual({ x: 24, y: 72 });
    expect(placeCard(new DOMRect(0, 740, 90, 60), card, view).card).toEqual({ x: 16, y: 522 });
    expect(placeCard(new DOMRect(0, 0, 390, 800), card, view).card.y).toBe(584);
    expect(placeCard(null, card, view).card).toEqual({ x: 20, y: 300 });
  });
});
