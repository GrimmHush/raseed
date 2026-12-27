import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { LanguageToggle } from './LanguageToggle';
import { BrandMark } from './shell/BrandMark';

const PAGES = [
  { to: '/terms', label: 'legal:terms.title' },
  { to: '/privacy', label: 'legal:privacy.title' },
  { to: '/refunds', label: 'legal:refunds.title' },
] as const;

/** The frame of the public legal pages (Terms, Privacy, Refunds): the brand, the language toggle, and links between them. */
export function LegalShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation(['legal', 'common']);
  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-slate-200 bg-card">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold text-ink">
            <BrandMark />
            <span className="sr-only">{t('common:app.name')}</span>
          </Link>
          <div className="ms-auto">
            <LanguageToggle />
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-3xl px-4 py-8 text-ink sm:px-6">{children}</main>
      <footer className="border-t border-slate-200 bg-card">
        <nav aria-label={t('legal:pages')} className="mx-auto flex max-w-3xl flex-col px-4 sm:flex-row sm:flex-wrap sm:gap-x-6 py-3 sm:px-6">
          {PAGES.map((page) => (
            <Link key={page.to} to={page.to} className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand-700 underline">
              {t(page.label)}
            </Link>
          ))}
        </nav>
      </footer>
    </div>
  );
}
