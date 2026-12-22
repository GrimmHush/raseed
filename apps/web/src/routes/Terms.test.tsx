import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { Terms } from './Terms';

const V1 = { version: '2027-01-01', publishedAt: '2027-01-01T06:00:00.000Z', effectiveAt: '2027-01-01T06:00:00.000Z', isMaterial: false };
const V2 = { version: '2027-01-10', publishedAt: '2027-01-10T06:00:00.000Z', effectiveAt: '2027-02-10T06:00:00.000Z', isMaterial: true };
const full = (meta: typeof V1, n: string) => ({
  ...meta,
  summaryEn: `Summary ${n}`,
  summaryAr: `ملخص ${n}`,
  bodyEn: `# Terms ${n}\n\nEnglish body ${n} with **bold** and <script>x</script>.\n\n- item ${n}`,
  bodyAr: `# الشروط ${n}\n\nنص عربي ${n}.`,
});

/** An element whose whole text is `text` (a date sits in its own <bdi>, so the plain text matcher cannot see the sentence). */
const sentence = (text: string) => (_: string, el: Element | null) => el?.tagName === 'SPAN' && el.textContent === text;

function open(path: string, handlers: Parameters<typeof stubApi>[0] = {}) {
  const api = stubApi({
    '/legal/terms': reply(200, { versions: [V2, V1] }),
    '/legal/terms/2027-01-10': reply(200, full(V2, 'two')),
    '/legal/terms/2027-01-01': reply(200, full(V1, 'one')),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/terms" element={<Terms />} />
          <Route path="/terms/:version" element={<Terms />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  return api;
}

/** M17c Task 3 (T2): the public Terms page, `/terms/{version}` and `/terms` (the latest), signed out. */
describe('Terms page (M17c Task 3)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-20T09:00:00Z') });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('signed out, /terms/{version} shows that version: title, its dates, the summary, and the Markdown body as text', async () => {
    const api = open('/terms/2027-01-01');
    expect(await screen.findByRole('heading', { level: 1, name: 'Terms of Service' })).toBeInTheDocument();
    expect(await screen.findByText('English body one with', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Terms one' })).toBeInTheDocument();
    expect(screen.getByText('Version 2027-01-01')).toBeInTheDocument();
    expect(screen.getByText(sentence('In effect from 2027-01-01'))).toBeInTheDocument();
    expect(screen.getByText('Summary one')).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
    expect(screen.getByText(/<script>x<\/script>/)).toBeInTheDocument();
    // No session needed: the page never asks for one beyond the boot-time refresh.
    expect(callsTo(api, '/legal/terms/2027-01-01')).toHaveLength(1);
    expect(callsTo(api, '/legal/terms/2027-01-01')[0]![1]).not.toHaveProperty('headers.authorization');
  });

  it('D-199: an address with an anchor scrolls to that part of the body once it is shown, and focuses it', async () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this.id); };
    try {
      open('/terms/2027-01-01#privacy', {
        '/legal/terms/2027-01-01': reply(200, { ...full(V1, 'one'), bodyEn: '# Part A {#terms}\n\nA.\n\n# Part B {#privacy}\n\nB.' }),
      });
      const part = await screen.findByRole('heading', { level: 2, name: 'Part B' });
      await waitFor(() => expect(scrolled).toContain('privacy'));
      expect(scrolled).not.toContain('terms');
      expect(part).toHaveFocus();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('a pending version says when it takes effect', async () => {
    open('/terms/2027-01-10');
    expect(await screen.findByText(sentence('Takes effect on 2027-02-10'))).toBeInTheDocument();
  });

  it('lists every version, newest first, linking each and marking the one shown', async () => {
    open('/terms/2027-01-01');
    const nav = await screen.findByRole('navigation', { name: 'All versions' });
    const links = await within(nav).findAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/terms/2027-01-10', '/terms/2027-01-01']);
    expect(links[1]).toHaveAttribute('aria-current', 'page');
    expect(links[0]).not.toHaveAttribute('aria-current');
  });

  it('following a link in the list shows that version', async () => {
    open('/terms/2027-01-01');
    const nav = await screen.findByRole('navigation', { name: 'All versions' });
    await userEvent.click(await within(nav).findByRole('link', { name: /2027-01-10/ }));
    expect(await screen.findByText('Summary two')).toBeInTheDocument();
  });

  it('/terms shows the latest version', async () => {
    const api = open('/terms');
    expect(await screen.findByText('Summary two')).toBeInTheDocument();
    expect(callsTo(api, '/legal/terms/2027-01-01')).toHaveLength(0);
  });

  it('reads in Arabic: the Arabic summary and body', async () => {
    await setLocale('ar');
    open('/terms/2027-01-01');
    expect(await screen.findByRole('heading', { level: 1, name: 'شروط الخدمة' })).toBeInTheDocument();
    expect(await screen.findByText('نص عربي one.')).toBeInTheDocument();
    expect(screen.getByText('ملخص one')).toBeInTheDocument();
    expect(screen.queryByText('Summary one')).toBeNull();
    await setLocale('en');
  });

  it('an unknown version says so, and still lists the versions', async () => {
    open('/terms/2027-03-03', { '/legal/terms/2027-03-03': reply(404, { code: 'NOT_FOUND' }) });
    expect(await screen.findByText('There is no version 2027-03-03 of the terms.')).toBeInTheDocument();
    expect(await screen.findByRole('navigation', { name: 'All versions' })).toBeInTheDocument();
  });

  it('dormant: no terms published yet', async () => {
    open('/terms', { '/legal/terms': reply(200, { versions: [] }) });
    expect(await screen.findByText('No terms have been published yet.')).toBeInTheDocument();
  });

  it('a failed read offers a retry that reads again', async () => {
    let fail = true;
    const api = open('/terms/2027-01-01', {
      '/legal/terms/2027-01-01': () => (fail ? reply(500, { code: 'INTERNAL' }) : reply(200, full(V1, 'one'))),
    });
    expect(await screen.findByText('The terms could not be loaded.')).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Summary one')).toBeInTheDocument();
    await waitFor(() => expect(callsTo(api, '/legal/terms/2027-01-01')).toHaveLength(2));
  });
});
