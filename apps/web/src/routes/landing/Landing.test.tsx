import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { BillingPlan } from '@raseed/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../../auth/AuthProvider';
import * as i18nModule from '../../i18n';
import { initI18n, setLocale } from '../../i18n';
import { reply, stubApi } from '../../test/stubApi';
import enLanding from '../../locales/en/landing.json';
import { Landing } from './Landing';
import { LandingGate } from './LandingGate';

function mockAuth(notice: string | null = null, session: unknown = null) {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session, loading: false, restoring: false, offline: false, notice,
    signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
  } as unknown as ReturnType<typeof auth.useAuth>);
}

const renderLanding = () => render(<MemoryRouter><Landing /></MemoryRouter>);

describe('Landing', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    mockAuth();
  });
  afterEach(() => vi.restoreAllMocks());

  it('puts the language toggle at the end of the top bar', () => {
    renderLanding();
    const bar = screen.getByRole('banner');
    const pricing = within(bar).getByRole('link', { name: 'Pricing' });
    const toggle = within(bar).getByRole('button', { name: /Switch to/ });
    const login = within(bar).getByRole('link', { name: 'Log in' });
    expect(pricing.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle.compareDocumentPosition(login) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each(['en', 'ar'] as const)('shows no KES amount anywhere on the page, hero preview included (%s)', async (lng) => {
    await setLocale(lng);
    const { container } = renderLanding();
    expect(container.textContent).not.toMatch(/KES|شلن/);
    expect(container.textContent).toContain('1,240');
  });

  it.each([['en', 'Works on computer and phone, from any browser.'], ['ar', 'يعمل على الكمبيوتر والهاتف من أي متصفح']] as const)('says it works on any browser under the hero body (%s)', async (lng, line) => {
    await setLocale(lng);
    renderLanding();
    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it('lays the eight feature cards out two across from sm and four across from lg', () => {
    const { container } = renderLanding();
    const grid = container.querySelector('#features > div')!;
    expect(grid.className).toContain('sm:grid-cols-2');
    expect(grid.className).toContain('lg:grid-cols-4');
    expect(grid.className).not.toContain('lg:grid-cols-3');
    expect(grid.children).toHaveLength(8);
  });

  it.each([['en', 'Portland cement'], ['ar', 'أسمنت بورتلاندي']] as const)('previews the item card, hidden from assistive tech, with three ledger rows (%s)', async (lng, name) => {
    await setLocale(lng);
    const { container } = renderLanding();
    const hero = container.querySelector('section')!;
    const preview = hero.querySelector('[aria-hidden="true"]:has(table)')!;
    expect(preview).not.toBeNull();
    expect(preview.textContent).toContain(name);
    expect(preview.textContent).toContain('1,240');
    expect(preview.querySelectorAll('tbody tr')).toHaveLength(3);
    // Decorative: not reachable by role, and no chart bars left behind.
    expect(screen.queryByRole('table')).toBeNull();
    expect(hero.querySelector('[class*="bg-brand-700"][class*="rounded-full"]')).toBeNull();
  });

  it('lets the hero columns and preview shrink so a 320 px phone does not scroll sideways (classes only: jsdom has no layout; e2e a11y measures it)', () => {
    const { container } = renderLanding();
    const hero = container.querySelector('section > div')!;
    expect(hero.className).toContain('grid-cols-[minmax(0,1fr)]');
    expect(hero.className).toContain('md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]');
    expect(hero.firstElementChild!.className).toContain('min-w-0');
    const preview = hero.querySelector('[aria-hidden="true"]:has(table)')!.parentElement!;
    expect(preview.className).toContain('min-w-0');
    expect(preview.className).toContain('overflow-hidden');
    expect(preview.querySelector('td.hidden.sm\\:table-cell')).not.toBeNull();
  });

  it.each([['en', 'Start your free trial', '7 days with a verified email'], ['ar', 'ابدأ تجربتك المجانية', '7 أيام مع بريد إلكتروني مؤكد']] as const)('keeps the hero button short and puts the trial terms in the small line (%s)', async (lng, cta, terms) => {
    await setLocale(lng);
    const { container } = renderLanding();
    const hero = container.querySelector('section')!;
    expect(within(hero).getByRole('link', { name: cta })).toHaveAttribute('href', '/signup');
    expect(within(hero).getByText(new RegExp(terms))).toBeInTheDocument();
    expect(within(hero).getByRole('link', { name: cta }).textContent).not.toContain('(');
  });

  it('links the trial buttons to signup and log in to login', () => {
    renderLanding();
    for (const link of screen.getAllByRole('link', { name: /free trial/i })) {
      expect(link).toHaveAttribute('href', '/signup');
    }
    expect(screen.getAllByRole('link', { name: /free trial/i }).length).toBeGreaterThanOrEqual(3);
    for (const link of screen.getAllByRole('link', { name: 'Log in' })) {
      expect(link).toHaveAttribute('href', '/login');
    }
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Features' })).toHaveAttribute('href', '#features');
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Pricing' })).toHaveAttribute('href', '#pricing');
  });

  it('gives the general-enquiries address in the footer, as a mailto link kept LTR', () => {
    renderLanding();
    const link = within(screen.getByRole('contentinfo')).getByRole('link', { name: 'info@raseedstock.com' });
    expect(link).toHaveAttribute('href', 'mailto:info@raseedstock.com');
    expect(link).toHaveAttribute('dir', 'ltr');
  });

  // M17c Task 3 fix round 1 (c7): the published Terms are one click from the public page.
  it.each([['en', 'Terms'], ['ar', 'الشروط']] as const)('links the Terms from the footer (%s)', async (lng, name) => {
    await setLocale(lng);
    renderLanding();
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name })).toHaveAttribute('href', '/terms');
    await setLocale('en');
  });

  it.each([['en', 'Privacy', 'Refunds', 'Pricing'], ['ar', 'الخصوصية', 'الاسترداد', 'الأسعار']] as const)(
    'M31: links privacy, refunds and pricing from the footer (%s)',
    async (lng, privacy, refunds, pricing) => {
      await setLocale(lng);
      renderLanding();
      const footer = within(screen.getByRole('contentinfo'));
      expect(footer.getByRole('link', { name: privacy })).toHaveAttribute('href', '/privacy');
      expect(footer.getByRole('link', { name: refunds })).toHaveAttribute('href', '/refunds');
      expect(footer.getByRole('link', { name: pricing })).toHaveAttribute('href', '#pricing');
      await setLocale('en');
    },
  );

  it('shows eight feature cards and the pricing anchor', () => {
    const { container } = renderLanding();
    const features = container.querySelector('#features')!;
    expect(within(features as HTMLElement).getAllByRole('heading', { level: 2 })).toHaveLength(8);
    expect(container.querySelector('#pricing')).not.toBeNull();
    expect(document.title).toBe('Raseed Stock: construction stores and inventory, online and offline');
  });

  // M19 T3 (D-179). RED without LandingProblems: no section, so no four items.
  it('renders the problems section with its four items, before the features', () => {
    const { container } = renderLanding();
    const problems = screen.getByRole('region', { name: enLanding.problems.title });
    expect(within(problems).getAllByRole('listitem')).toHaveLength(4);
    expect(problems.compareDocumentPosition(container.querySelector('#features')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('names the buyers and lists the valuation and plan-against-actual features', () => {
    const { container } = renderLanding();
    expect(screen.getByText(/construction companies and factories/)).toBeInTheDocument();
    const features = within(container.querySelector('#features') as HTMLElement);
    expect(features.getByRole('heading', { name: enLanding.features.valuation.title })).toBeInTheDocument();
    expect(features.getByRole('heading', { name: enLanding.features.planVsActual.title })).toBeInTheDocument();
  });

  describe('the secondary call to action and the setup offer', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('is WhatsApp (wa.me, digits only) in the hero and the contact section when a number is set', () => {
      vi.stubEnv('VITE_SUPPORT_WHATSAPP', '254700000001');
      renderLanding();
      const links = screen.getAllByRole('link', { name: enLanding.contact.whatsapp });
      expect(links).toHaveLength(2);
      for (const link of links) expect(link).toHaveAttribute('href', 'https://wa.me/254700000001');
    });

    it('is the owner\'s WhatsApp number when none is set (M27, D-198)', () => {
      vi.stubEnv('VITE_SUPPORT_WHATSAPP', '');
      renderLanding();
      const links = screen.getAllByRole('link', { name: enLanding.contact.whatsapp });
      expect(links).toHaveLength(2);
      for (const link of links) expect(link).toHaveAttribute('href', 'https://wa.me/254795029950');
    });

    it('offers setup on request, with no price in the block', () => {
      renderLanding();
      const block = screen.getByRole('region', { name: enLanding.contact.title });
      expect(within(block).getByText(enLanding.contact.setupBody)).toBeInTheDocument();
      expect(enLanding.contact.setupBody).toMatch(/on request/);
      expect(block.textContent).not.toMatch(/\d|\$|KES/);
    });
  });

  describe('the footer status link (R15)', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('is hidden until VITE_STATUS_URL is set', () => {
      vi.stubEnv('VITE_STATUS_URL', '');
      renderLanding();
      expect(within(screen.getByRole('contentinfo')).queryByRole('link', { name: enLanding.footer.status })).toBeNull();
    });

    it('shows the link once it is set', () => {
      vi.stubEnv('VITE_STATUS_URL', 'https://raseed.betteruptime.com');
      renderLanding();
      expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: enLanding.footer.status })).toHaveAttribute('href', 'https://raseed.betteruptime.com');
    });
  });

  it('lets the visitor dismiss the signed-out notice', async () => {
    mockAuth('UNAUTHENTICATED');
    renderLanding();
    expect(screen.getByRole('alert')).toHaveTextContent('Please log in to continue.');
    screen.getByRole('button', { name: 'Dismiss this message' }).click();
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders in Arabic with dir rtl', async () => {
    await setLocale('ar');
    renderLanding();
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('heading', { name: 'اعرف ما في كل مخزن موقع، لحظة بلحظة.', level: 1 })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'تسجيل الدخول' })).toHaveAttribute('href', '/login');
  });

  it('puts the previous tab title back on unmount', () => {
    document.title = 'Before';
    const { unmount } = renderLanding();
    expect(document.title).not.toBe('Before');
    unmount();
    expect(document.title).toBe('Before');
  });
});

const PLAN: BillingPlan = { id: 'BASIC', monthlyPriceKes: 10000, annualPriceKes: 100000, maxProjects: 1, seatsPerProject: 3, extraSeatPriceKes: 2000, extraProjectPriceKes: 5000, monthlyPriceUsd: 75, annualPriceUsd: 750, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 };
const AR_H1 = 'اعرف ما في كل مخزن موقع، لحظة بلحظة.';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/ar" element={<LandingGate locale="ar" />} />
        <Route path="/" element={<Landing />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Landing at /ar (M19 T2)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    mockAuth();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

  // A real boot at /ar: initI18n reads the path through detectLocale, and never writes storage.
  async function bootAtAr() {
    localStorage.setItem('raseed.locale', 'en');
    window.history.replaceState(null, '', '/ar');
    await initI18n();
    expect(i18nModule.detectLocale()).toBe('ar');
    expect(localStorage.getItem('raseed.locale')).toBe('en');
  }

  it('persists ar after a real boot at /ar with en stored', async () => {
    await bootAtAr();
    renderAt('/ar');
    await waitFor(() => expect(localStorage.getItem('raseed.locale')).toBe('ar'));
  });

  it('puts the path, not the language, in the JSON-LD: Arabic stored at / gives url /', async () => {
    await setLocale('ar');
    stubApi({ '/public/plans': reply(200, { plans: [PLAN] }) });
    renderAt('/');
    await waitFor(() => expect(document.head.querySelector('script[type="application/ld+json"]')).not.toBeNull());
    const ld = JSON.parse(document.head.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld).toMatchObject({ url: 'https://raseedstock.com/', inLanguage: 'en' });
  });

  it('is Arabic with en stored, and the toggle goes to / in English with one setLocale(en) and none after', async () => {
    await bootAtAr();
    const spy = vi.spyOn(i18nModule, 'setLocale');
    renderAt('/ar');
    expect(await screen.findByRole('heading', { name: AR_H1, level: 1 })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.head.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe('https://raseedstock.com/ar');
    await waitFor(() => expect(localStorage.getItem('raseed.locale')).toBe('ar'));
    await userEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: /English/ }));
    await waitFor(() => expect(document.head.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe('https://raseedstock.com/'));
    expect(await screen.findByRole('heading', { level: 1, name: "Know what's in every site store, right now." })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('ltr');
    expect(spy.mock.calls.map((c) => c[0])).toEqual(['ar', 'en']);
    expect(localStorage.getItem('raseed.locale')).toBe('en');
  });

  it('sends a signed-in English user from /ar to / in English', async () => {
    await setLocale('ar'); // detectLocale booted Arabic from the path
    mockAuth(null, { user: { locale: 'en', role: 'MANAGEMENT' } });
    render(
      <MemoryRouter initialEntries={['/ar']}>
        <Routes>
          <Route path="/ar" element={<LandingGate locale="ar" />} />
          <Route path="/" element={<p>home</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('home')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('adds the JSON-LD once the plans load and removes it on unmount', async () => {
    stubApi({ '/public/plans': reply(200, { plans: [PLAN] }) });
    const { unmount } = renderAt('/');
    await waitFor(() => expect(document.head.querySelector('script[type="application/ld+json"]')).not.toBeNull());
    const ld = JSON.parse(document.head.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld.offers).toEqual([{ '@type': 'Offer', name: 'BASIC', price: '75', priceCurrency: 'USD' }]);
    expect(document.head.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe('https://raseedstock.com/');
    unmount();
    expect(document.head.querySelector('script[type="application/ld+json"]')).toBeNull();
    expect(document.head.querySelector('link[rel=canonical]')).toBeNull();
  });
});

function Where() {
  const { pathname, hash } = useLocation();
  return <output data-testid="where">{pathname + hash}</output>;
}
function renderWithLocation(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <Routes>
        <Route path="/ar" element={<LandingGate locale="ar" />} />
        <Route path="/" element={<Landing />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Landing language toggle and the /ar spellings (M20 T2)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    mockAuth();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

  it('keeps the hash when the top bar toggle goes from /#pricing to /ar#pricing', async () => {
    renderWithLocation('/#pricing');
    await userEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: /Switch to/ }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/ar#pricing'));
  });

  it('keeps the hash when the footer toggle goes from /#pricing to /ar#pricing', async () => {
    renderWithLocation('/#pricing');
    await userEvent.click(within(screen.getByRole('contentinfo')).getByRole('button', { name: /Switch to/ }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/ar#pricing'));
  });

  it('lands on exactly /ar, with no stray #, when the toggle is pressed at / with no hash', async () => {
    renderWithLocation('/');
    await userEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: /Switch to/ }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/ar'));
  });

  it('goes back to /#pricing from /ar#pricing', async () => {
    await setLocale('ar');
    renderWithLocation('/ar#pricing');
    await userEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: /English/ }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/#pricing'));
  });

  it.each(['/AR', '/ar/'])('canonicalises %s to /ar', async (path) => {
    renderWithLocation(path);
    await waitFor(() => expect(document.head.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe('https://raseedstock.com/ar'));
  });
});
