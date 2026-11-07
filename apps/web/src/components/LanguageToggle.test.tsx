import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n } from '../i18n';
import { LanguageToggle } from './LanguageToggle';

describe('LanguageToggle', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });

  it('offers English while the UI is Arabic', async () => {
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    expect(await screen.findByRole('button', { name: /English/ })).toBeInTheDocument();
  });

  it('flips the document direction when clicked', async () => {
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    expect(document.documentElement.dir).toBe('rtl');
    await userEvent.click(screen.getByRole('button'));
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('en');
  });

  it('labels the button with the target language for screen readers', async () => {
    render(<AuthProvider><LanguageToggle /></AuthProvider>);
    expect(screen.getByRole('button')).toHaveAttribute('aria-label', expect.stringContaining('English') as never);
  });
});
