import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { AnnounceContext } from '../components/ui/LiveAnnouncer';
import * as articles from '../help/articles';
import { initI18n, setLocale } from '../i18n';
import { Help } from './Help';

const ARTICLES: articles.HelpArticle[] = [
  { slug: 'getting-started', title: 'Getting started', body: '# First step\n\nOpen the [items](/items) list, or read the [FAQ](/help/faq).' },
  { slug: 'faq', title: 'Questions', body: '# Prices\n\nA receipt can wait for a price.' },
];

function signIn(signedIn: boolean) {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session: signedIn ? {
      accessToken: 't',
      user: { id: 'u', name: 'N', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'C', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    } : null,
    loading: false, restoring: false, offline: false, notice: null,
    signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(),
    authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
  });
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function open(path: string, announce: (message: string) => void = vi.fn()) {
  render(
    <AnnounceContext.Provider value={announce}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/help" element={<Help />} />
          <Route path="/help/:slug" element={<Help />} />
          <Route path="*" element={null} />
        </Routes>
        <Where />
      </MemoryRouter>
    </AnnounceContext.Provider>,
  );
}

describe('Help centre (M26 Task 2)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    signIn(false);
    vi.spyOn(articles, 'loadArticles').mockResolvedValue(ARTICLES);
  });
  afterEach(() => vi.restoreAllMocks());

  it('the index lists the loaded articles by title, each a link to /help/<slug>', async () => {
    open('/help');
    expect(await screen.findByRole('heading', { level: 1, name: 'Help centre' })).toBeInTheDocument();
    const links = within(screen.getByRole('list', { name: 'Help articles' })).getAllByRole('link');
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Getting started', '/help/getting-started'],
      ['Questions', '/help/faq'],
    ]);
  });

  it('typing a query narrows the list; no match shows the empty state and announces it', async () => {
    const announce = vi.fn();
    open('/help', announce);
    const search = await screen.findByLabelText('Search help');
    await userEvent.type(search, 'price');
    expect(screen.getByRole('link', { name: 'Questions' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Getting started' })).toBeNull();
    await waitFor(() => expect(announce).toHaveBeenLastCalledWith('1 article found'));
    await userEvent.clear(search);
    await userEvent.type(search, 'zebra');
    expect(screen.getByText('No article matches "zebra". Try fewer or different words.')).toBeInTheDocument();
    await waitFor(() => expect(announce).toHaveBeenLastCalledWith('No articles found'));
  });

  it('an article page renders its title as the h1 and its body', async () => {
    open('/help/faq');
    expect(await screen.findByRole('heading', { level: 1, name: 'Questions' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Prices' })).toBeInTheDocument();
    expect(screen.getByText('A receipt can wait for a price.')).toBeInTheDocument();
  });

  it('an unknown slug says the article was not found and links back to /help', async () => {
    open('/help/nope');
    expect(await screen.findByText('This help article was not found.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All help articles' })).toHaveAttribute('href', '/help');
  });

  it('signed out, the back link goes to /login', async () => {
    open('/help');
    expect(await screen.findByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
  });

  it('signed in, the back link goes to /', async () => {
    signIn(true);
    open('/help');
    expect(await screen.findByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  });

  it('a failed load shows the error state, not the no-match text, on the index', async () => {
    vi.spyOn(articles, 'loadArticles').mockRejectedValue(new Error('chunk'));
    open('/help');
    expect(await screen.findByRole('alert')).toHaveTextContent('The help articles could not be loaded. Check your connection and try again.');
    expect(screen.queryByText(/No article matches/)).toBeNull();
  });

  it("a failed load on an article page shows the error state, not 'not found'", async () => {
    vi.spyOn(articles, 'loadArticles').mockRejectedValue(new Error('chunk'));
    open('/help/faq');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('This help article was not found.')).toBeNull();
  });

  it('Try again loads the articles after a failure', async () => {
    vi.spyOn(articles, 'loadArticles').mockRejectedValueOnce(new Error('chunk')).mockResolvedValue(ARTICLES);
    open('/help');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Questions' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['a ctrl-click', '<a href="/items">x</a>', { ctrlKey: true }],
    ['a target=_blank link', '<a href="/items" target="_blank">x</a>', {}],
    ['a download link', '<a href="/items" download>x</a>', {}],
    ['a //host link', '<a href="//evil.example/x">x</a>', {}],
    ['a mailto: link', '<a href="mailto:a@b.c">x</a>', {}],
  ])('%s is left to the browser: the router does not navigate', async (_name, html, init) => {
    vi.spyOn(articles, 'loadArticles').mockResolvedValue([{ slug: 'faq', title: 'Questions', body: 'Plain.' }]);
    open('/help/faq');
    await screen.findByText('Plain.');
    const wrapper = screen.getByText('Plain.').closest('div')!.parentElement!;
    wrapper.insertAdjacentHTML('beforeend', html);
    const link = wrapper.querySelector('a')!;
    // After React's handler (it listens on the root, below document): keeps jsdom from trying to navigate.
    document.addEventListener('click', (e) => e.preventDefault(), { once: true });
    fireEvent.click(link, init);
    expect(screen.getByTestId('where')).toHaveTextContent('/help/faq');
  });

  it('a click on an in-app link inside an article navigates in the router and does not reload the page', async () => {
    open('/help/getting-started');
    const link = await screen.findByRole('link', { name: 'items' });
    // fireEvent returns false when a handler called preventDefault(): the browser's own navigation (a reload) is cancelled.
    expect(fireEvent.click(link)).toBe(false);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/items'));
  });
});
