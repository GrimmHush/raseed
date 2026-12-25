import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import i18next from 'i18next';
import { initI18n, localeChunks } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { LanguageToggle } from './LanguageToggle';

describe('LanguageToggle', () => {
  let api: ReturnType<typeof stubApi>;
  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('raseed.locale', 'ar'); // written Arabic-first; the product default is English
    await initI18n();
    api = stubApi();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('offers English while the UI is Arabic', async () => {
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    expect(await screen.findByRole('button', { name: /English/ })).toBeInTheDocument();
  });

  it('flips the document direction when clicked', async () => {
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    expect(document.documentElement.dir).toBe('rtl');
    await userEvent.click(screen.getByRole('button'));
    // English is not loaded yet when the UI booted in Arabic: the switch waits for its chunk (M12).
    await waitFor(() => expect(document.documentElement.dir).toBe('ltr'));
    expect(document.documentElement.lang).toBe('en');
  });

  it('stays in the current language when the new one cannot load, and records no change', async () => {
    // English may be loaded by an earlier test in this file; the switch must have to fetch it.
    for (const ns of Object.keys(i18next.store.data.en ?? {})) i18next.removeResourceBundle('en', ns);
    const load = vi.spyOn(localeChunks, 'load').mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'));
    // Signed in, so a switch that went through would PATCH /me/locale.
    api = stubApi({
      '/auth/refresh': reply(200, {
        accessToken: 't', user: { id: 'u', name: 'S', role: 'MANAGEMENT', locale: 'ar', homeProjectId: null }, company: { id: 'c', name: 'X', defaultLocale: 'ar' },
      }),
      '/me/locale': reply(204, null),
    });
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    await waitFor(() => expect(callsTo(api, '/auth/refresh')).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await userEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(load).toHaveBeenCalledWith('en'));
    // Unhandled rejections fail the run, so reaching here with these values means the failure was caught.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.documentElement.dir).toBe('rtl');
    expect(i18next.language).toBe('ar');
    expect(localStorage.getItem('raseed.locale')).toBe('ar');
    expect(callsTo(api, '/me/locale')).toHaveLength(0);

    // Positive control on the same path: once the chunk loads, the switch happens and is recorded.
    load.mockRestore();
    await userEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(document.documentElement.dir).toBe('ltr'));
    await waitFor(() => expect(callsTo(api, '/me/locale')).toHaveLength(1));
  });

  it.each(['stayed', 'left', 'about to leave'])('tells the page of the switch only if the person stayed on it: %s', async (what) => {
    for (const ns of Object.keys(i18next.store.data.en ?? {})) i18next.removeResourceBundle('en', ns);
    const real = localeChunks.load;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(localeChunks, 'load').mockImplementation(async (lng) => { await held; return real(lng); });
    const onSwitched = vi.fn();
    const { unmount } = render(<AuthProvider><LanguageToggle onSwitched={onSwitched} /></AuthProvider>);
    await userEvent.click(screen.getByRole('button'));
    if (what === 'left') unmount();
    if (what === 'about to leave') document.documentElement.dataset.navigating = '';
    release();
    await waitFor(() => expect(document.documentElement.dir).toBe('ltr'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    delete document.documentElement.dataset.navigating;
    expect(onSwitched).toHaveBeenCalledTimes(what === 'stayed' ? 1 : 0);
  });

  it('is busy while the language loads, and a second press starts nothing', async () => {
    for (const ns of Object.keys(i18next.store.data.en ?? {})) i18next.removeResourceBundle('en', ns);
    const real = localeChunks.load;
    let go = () => {};
    const gate = new Promise<void>((resolve) => { go = resolve; });
    const load = vi.spyOn(localeChunks, 'load').mockImplementation(async (locale) => { await gate; return real(locale); });
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    const button = screen.getByRole('button');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveFocus();
    await userEvent.click(button);
    expect(load).toHaveBeenCalledTimes(1);
    go();
    await waitFor(() => expect(button).not.toHaveAttribute('aria-busy'));
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('labels the button with the target language for screen readers', async () => {
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    expect(screen.getByRole('button')).toHaveAttribute('aria-label', expect.stringContaining('English') as never);
  });
});
