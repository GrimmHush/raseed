import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import * as auth from '../auth/AuthProvider';
import * as offlineStore from '../offline/OfflineProvider';
import { apiFetch, clearRecentRequestIds } from '../api/client';
import { SupportDialog } from './SupportDialog';

vi.mock('../observability/sentry', () => ({ reportError: vi.fn() }));

const TOKEN = 'decoy-access-token';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const REQ = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function signIn(signedIn: boolean) {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session: signedIn ? {
      accessToken: TOKEN,
      user: { id: USER_ID, name: 'Decoy Person', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
      company: { id: COMPANY_ID, name: 'Decoy Builders Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    } : null,
    loading: false, restoring: false, offline: false, notice: null,
    signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(),
    authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
  });
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { value, configurable: true });
}

/** Rendered with no OfflineProvider and no network, as on the sign-in screens. */
function renderDialog(onClose = vi.fn()) {
  render(<MemoryRouter><SupportDialog open onClose={onClose} /></MemoryRouter>);
  return within(screen.getByRole('dialog', { name: 'Help & support' }));
}

describe('SupportDialog (M18 Task 10, O3, Q4, D-167)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    clearRecentRequestIds();
    setOnline(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    setOnline(true);
  });

  it('until set: info@raseedstock.com, the owner\'s WhatsApp number grouped, and the support hours (M27, D-198)', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', '');
    vi.stubEnv('VITE_SUPPORT_WHATSAPP', '');
    signIn(false);
    const dialog = renderDialog();
    expect(dialog.getByRole('link', { name: 'info@raseedstock.com' })).toHaveAttribute('href', 'mailto:info@raseedstock.com');
    expect(dialog.getByRole('link', { name: '+254 795 029 950' })).toHaveAttribute('href', 'https://wa.me/254795029950');
    expect(dialog.getByText('Support hours')).toBeInTheDocument();
    expect(dialog.getByText('Monday to Friday, 08:00 to 17:00, Nairobi time')).toBeInTheDocument();
    expect(dialog.getByText('We reply within one business day, not counting Kenyan public holidays.')).toBeInTheDocument();
  });

  it('Arabic: the hours in Western digits, and the number left to right', async () => {
    vi.stubEnv('VITE_SUPPORT_WHATSAPP', '');
    await setLocale('ar');
    signIn(false);
    render(<MemoryRouter><SupportDialog open onClose={vi.fn()} /></MemoryRouter>);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('من الاثنين إلى الجمعة، من 08:00 إلى 17:00 بتوقيت نيروبي')).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: '+254 795 029 950' })).toHaveAttribute('dir', 'ltr');
  });

  it('once set: the support address, and WhatsApp as the bare wa.me link (no prefilled text, D-147)', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', 'support@raseedstock.com');
    vi.stubEnv('VITE_SUPPORT_WHATSAPP', '254700000001');
    signIn(true);
    const dialog = renderDialog();
    expect(dialog.getByRole('link', { name: 'support@raseedstock.com' })).toHaveAttribute('href', 'mailto:support@raseedstock.com');
    const whatsapp = dialog.getByRole('link', { name: '+254 700 000 001' });
    expect(whatsapp.getAttribute('href')).toBe('https://wa.me/254700000001');
    expect(whatsapp).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('the status link: shown with the configured address and opening a new tab; absent when unset (R15)', () => {
    signIn(false);
    vi.stubEnv('VITE_STATUS_URL', 'https://status.raseedstock.com');
    const { unmount } = render(<MemoryRouter><SupportDialog open onClose={vi.fn()} /></MemoryRouter>);
    const link = within(screen.getByRole('dialog', { name: 'Help & support' })).getByRole('link', { name: 'Check for outages' });
    expect(link).toHaveAttribute('href', 'https://status.raseedstock.com');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    unmount();
    vi.stubEnv('VITE_STATUS_URL', '');
    const dialog = renderDialog();
    expect(dialog.queryByText('Service status')).toBeNull();
    expect(dialog.queryByRole('link', { name: 'Check for outages' })).toBeNull();
  });

  it('Report a problem, signed out and offline: the block, Copy, and Send by email carry it', async () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', '');
    vi.stubEnv('VITE_RELEASE', 'abc1234');
    signIn(false);
    // The 401 that ended the session: its id is the one support needs.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 401, json: async () => ({ code: 'UNAUTHENTICATED', requestId: REQ }), headers: new Headers({ 'x-request-id': REQ }),
    }));
    await apiFetch('/me', {}, TOKEN).catch(() => undefined);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    setOnline(false);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    const dialog = renderDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Report a problem' }));
    const report = within(screen.getByRole('dialog', { name: 'Report a problem' }));
    const block = report.getByTestId('support-diagnostic').textContent ?? '';
    expect(block).toContain('app: abc1234');
    expect(block).toContain('user: signed out');
    expect(block).toContain('online: no');
    expect(block).toContain('pending: -');
    expect(block).toContain(`request ids: ${REQ}`);
    expect(block).not.toContain(TOKEN);

    await act(async () => { fireEvent.click(report.getByRole('button', { name: 'Copy details' })); });
    expect(writeText).toHaveBeenCalledWith(block);
    expect(report.getByRole('status')).toHaveTextContent('Copied.');

    const href = report.getByRole('link', { name: 'Send by email' }).getAttribute('href') ?? '';
    expect(href.startsWith('mailto:info@raseedstock.com?subject=Problem%20report&body=')).toBe(true);
    expect(decodeURIComponent(href.split('&body=')[1] ?? '')).toContain(block);
    // Nothing went to the network from the dialog.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signed in: the block holds the user and company ids and the role, never the name, company name or token', () => {
    signIn(true);
    const dialog = renderDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Report a problem' }));
    const block = screen.getByTestId('support-diagnostic').textContent ?? '';
    expect(block).toContain(`user: ${USER_ID}`);
    expect(block).toContain(`company: ${COMPANY_ID}`);
    expect(block).toContain('role: STORES_MANAGER');
    for (const value of [TOKEN, 'Decoy Person', 'Decoy Builders']) expect(block).not.toContain(value);
  });

  it('signed in with the offline store running: its online state, queued count and last sync failure reach the block', () => {
    signIn(true);
    setOnline(true);
    vi.spyOn(offlineStore, 'useOffline').mockReturnValue({
      online: false, pending: 4, lastError: { code: 'SYNC_TIMEOUT', status: 0 },
    } as unknown as offlineStore.OfflineValue);
    const dialog = renderDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Report a problem' }));
    const block = screen.getByTestId('support-diagnostic').textContent ?? '';
    expect(block).toContain('online: no');
    expect(block).toContain('pending: 4');
    expect(block).toContain('last sync error: SYNC_TIMEOUT');
  });

  it('what the user writes goes into the email and the copy, above the details (M34)', async () => {
    signIn(false);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const dialog = renderDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Report a problem' }));
    fireEvent.change(screen.getByLabelText('What happened, and what did you expect?'), { target: { value: 'The count is wrong & late' } });
    const block = screen.getByTestId('support-diagnostic').textContent ?? '';
    const href = screen.getByRole('link', { name: 'Send by email' }).getAttribute('href') ?? '';
    expect(decodeURIComponent(href.split('&body=')[1] ?? '').replace(/\r/g, '')).toBe(`The count is wrong & late\n\n${block}`);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy details' })); });
    expect(writeText).toHaveBeenCalledWith(`The count is wrong & late\n\n${block}`);
    // Back forgets it, so a suggestion does not start with it.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Suggest an improvement' }));
    expect(screen.getByLabelText('What would make Raseed Stock work better for you?')).toHaveValue('');
  });

  it('without a clipboard the block stays on screen to copy by hand', async () => {
    signIn(false);
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const dialog = renderDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Report a problem' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy details' })); });
    expect(screen.getByRole('status')).toHaveTextContent('This browser did not allow copying');
    expect(screen.getByTestId('support-diagnostic')).toBeInTheDocument();
  });

  it('Suggest an improvement mails the support address, and Back returns to the channels', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', 'support@raseedstock.com');
    signIn(true);
    const dialog = renderDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'Suggest an improvement' }));
    const suggest = within(screen.getByRole('dialog', { name: 'Suggest an improvement' }));
    expect(suggest.getByRole('link', { name: 'Send by email' })).toHaveAttribute('href', 'mailto:support@raseedstock.com?subject=Suggestion');
    fireEvent.click(suggest.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('dialog', { name: 'Help & support' })).toBeInTheDocument();
  });

  // T10 review I1 (WCAG 2.4.3): the button that had focus is gone after a switch; focus goes to the new mode's title.
  it('each mode switch moves focus to the new mode\'s title, never to the body', () => {
    signIn(false);
    renderDialog();
    const title = () => screen.getByTestId('support-dialog-title');
    const report = screen.getByRole('button', { name: 'Report a problem' });
    report.focus();
    fireEvent.click(report);
    expect(document.activeElement).toBe(title());
    expect(title()).toHaveTextContent('Report a problem');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(document.activeElement).toBe(title());
    expect(title()).toHaveTextContent('Help & support');
    fireEvent.click(screen.getByRole('button', { name: 'Suggest an improvement' }));
    expect(document.activeElement).toBe(title());
    expect(title()).toHaveTextContent('Suggest an improvement');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(document.activeElement).toBe(title());
    expect(title()).toHaveTextContent('Help & support');
  });

  it('the block is captioned by visible text, and the <pre> carries no name of its own (T10 review I2)', () => {
    signIn(false);
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
    const block = screen.getByTestId('support-diagnostic');
    expect(block).not.toHaveAttribute('aria-label');
    expect(block).not.toHaveAttribute('aria-labelledby');
    // The browser names the figure from its figcaption (HTML-AAM); jsdom's name computation does not, so check the markup.
    const caption = screen.getByText('Details for support');
    expect(caption.tagName).toBe('FIGCAPTION');
    expect(caption.closest('figure')).toContainElement(block);
  });

  it.each([['signed out', false], ['signed in', true]])('%s: links to the help centre and What\'s new, and following one closes the dialog', (_name, signedIn) => {
    signIn(signedIn);
    const onClose = vi.fn();
    const dialog = renderDialog(onClose);
    expect(dialog.getByRole('link', { name: 'Help centre' })).toHaveAttribute('href', '/help');
    expect(dialog.getByRole('link', { name: "What's new" })).toHaveAttribute('href', '/help/whats-new');
    fireEvent.click(dialog.getByRole('link', { name: 'Help centre' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Close asks the parent to close it', () => {
    signIn(false);
    const onClose = vi.fn();
    const dialog = renderDialog(onClose);
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('has Arabic text for every label', async () => {
    await setLocale('ar');
    signIn(false);
    render(<MemoryRouter><SupportDialog open onClose={vi.fn()} /></MemoryRouter>);
    const dialog = within(screen.getByRole('dialog', { name: 'المساعدة والدعم' }));
    expect(dialog.getByRole('button', { name: 'الإبلاغ عن مشكلة' })).toBeInTheDocument();
  });
});
