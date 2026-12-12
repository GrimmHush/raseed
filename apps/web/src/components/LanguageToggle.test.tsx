import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n } from '../i18n';
import { stubApi } from '../test/stubApi';
import { LanguageToggle } from './LanguageToggle';

describe('LanguageToggle', () => {
  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('raseed.locale', 'ar'); // written Arabic-first; the product default is English
    await initI18n();
    stubApi();
  });

  afterEach(() => vi.unstubAllGlobals());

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

  it('labels the button with the target language for screen readers', async () => {
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    expect(screen.getByRole('button')).toHaveAttribute('aria-label', expect.stringContaining('English') as never);
  });
});
