import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Role } from '@raseed/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import ar from '../locales/ar/common.json';
import en from '../locales/en/common.json';
import { stepsFor } from './steps';
import { placeCard } from './Tour';
import { TourHost } from './TourHost';
import { askForTour, endTour, isTourSeen, tour } from './tourStore';

const signIn = (role: string, offline = false) =>
  vi.spyOn(auth, 'useAuth').mockReturnValue({ offline, session: { user: { id: 'u', role }, company: { id: 'c' } } } as unknown as ReturnType<typeof auth.useAuth>);
const open = (path = '/', ready = true) => render(<MemoryRouter initialEntries={[path]}><main><h1>Screen</h1></main><TourHost ready={ready} /></MemoryRouter>);

describe('the walkthrough (D-225)', () => {
  beforeEach(async () => {
    localStorage.clear();
    tour.startsByItself = true;
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { cleanup(); endTour('nobody'); tour.startsByItself = false; vi.restoreAllMocks(); });

  it('greets a new user on their home screen, walks step by step, and does not come back', async () => {
    signIn(Role.MANAGEMENT);
    const { unmount } = open();
    const box = within(await screen.findByRole('dialog', { name: 'Welcome to Raseed Stock' }));
    expect(box.getByText('1 of 5')).toBeInTheDocument();
    await userEvent.click(box.getByRole('button', { name: 'Show me' }));
    expect(screen.getByRole('heading', { name: 'Your stock at a glance' })).toHaveFocus();
    await userEvent.click(box.getByRole('button', { name: 'Back' }));
    await userEvent.click(box.getByRole('button', { name: 'Show me' }));
    for (let i = 0; i < 3; i += 1) await userEvent.click(box.getByRole('button', { name: 'Next' }));
    expect(box.queryByRole('button', { name: 'Skip' })).toBeNull();
    await userEvent.click(box.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Screen' })).toHaveFocus();
    unmount();
    expect(isTourSeen('u')).toBe(true);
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

  it('puts the card below its target, above it at the foot of the window, and never outside', () => {
    const view = { width: 390, height: 800 };
    const card = { width: 350, height: 200 };
    expect(placeCard(new DOMRect(340, 10, 44, 44), card, view).card).toEqual({ x: 24, y: 72 });
    expect(placeCard(new DOMRect(0, 740, 90, 60), card, view).card).toEqual({ x: 16, y: 522 });
    expect(placeCard(new DOMRect(0, 0, 390, 800), card, view).card.y).toBe(16);
    expect(placeCard(null, card, view).card).toEqual({ x: 20, y: 300 });
  });
});
