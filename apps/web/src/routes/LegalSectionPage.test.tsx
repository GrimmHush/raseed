import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { reply, stubApi } from '../test/stubApi';
import { Privacy, Refunds } from './LegalSectionPage';

const META = { version: '2027-01-10', publishedAt: '2027-01-10T06:00:00.000Z', effectiveAt: '2027-02-10T06:00:00.000Z', isMaterial: true };
const TERMS = {
  ...META,
  summaryEn: 'Summary',
  summaryAr: 'ملخص',
  bodyEn: '# Part A {#terms}\n\n## 11. Refunds\n\nRefund text.\n\n# Part B {#privacy}\n\nPrivacy text, see [Part A](#terms).',
  bodyAr: '# الجزء أ {#terms}\n\n## 11. الاسترداد\n\nنص الاسترداد.\n\n# الجزء ب {#privacy}\n\nنص الخصوصية.',
};

function open(path: '/privacy' | '/refunds', handlers: Parameters<typeof stubApi>[0] = {}) {
  stubApi({
    '/legal/terms/current/meta': reply(200, { current: META }),
    '/legal/terms/2027-01-10': reply(200, TERMS),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/refunds" element={<Refunds />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('the Privacy and Refunds pages (M31 Task 1)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-20T09:00:00Z') });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('/privacy shows only the privacy part, its version and date, and links the full version', async () => {
    open('/privacy');
    expect(await screen.findByText(/Privacy text/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument();
    expect(screen.queryByText('Refund text.')).not.toBeInTheDocument();
    expect(screen.getByText('Version 2027-01-10')).toBeInTheDocument();
    expect(screen.getByText(/Takes effect on/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Part A' })).toHaveAttribute('href', '/terms/2027-01-10#terms');
    expect(screen.getByRole('link', { name: 'Read the full terms' })).toHaveAttribute('href', '/terms/2027-01-10');
  });

  it('moves from Privacy to Refunds through the links at the foot', async () => {
    open('/privacy');
    await screen.findByText(/Privacy text/);
    await userEvent.click(screen.getByRole('link', { name: 'Cancellation and Refund Policy' }));
    expect(await screen.findByText('Refund text.')).toBeInTheDocument();
    expect(screen.queryByText(/Privacy text/)).not.toBeInTheDocument();
  });

  it('/refunds in Arabic reads the Arabic text', async () => {
    await setLocale('ar');
    open('/refunds');
    expect(await screen.findByText('نص الاسترداد.')).toBeInTheDocument();
    await setLocale('en');
  });

  it('a version without the part sends the reader to the full terms', async () => {
    open('/refunds', { '/legal/terms/2027-01-10': reply(200, { ...TERMS, bodyEn: '# Terms\n\nAll.' }) });
    expect(await screen.findByText(/not on its own page/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Read the full terms' })).toBeInTheDocument();
  });

  it('says so when nothing is published', async () => {
    open('/refunds', { '/legal/terms/current/meta': reply(200, { current: null }) });
    expect(await screen.findByText('No terms have been published yet.')).toBeInTheDocument();
  });

  it('a failed load is an alert with a retry', async () => {
    open('/refunds', { '/legal/terms/current/meta': reply(500, { code: 'INTERNAL' }) });
    expect(await screen.findByRole('alert')).toHaveTextContent('This page could not be loaded.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
