import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { landingPath } from '../../seo/head';
import { LanguageToggle } from '../../components/LanguageToggle';
import { BrandMark } from '../../components/shell/BrandMark';

export const TRIAL_LINK = 'whitespace-nowrap rounded-control bg-brand-700 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2';
export const LOGIN_LINK = 'whitespace-nowrap rounded-control px-3 py-2 text-sm font-semibold text-ink hover:bg-surface';

export function LandingTopBar() {
  const { t } = useTranslation(['landing', 'common']);
  const navigate = useNavigate();
  // The toggle keeps the section the visitor is on: /#pricing goes to /ar#pricing.
  const { hash } = useLocation();
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-6">
        <Link to="/" className="flex items-center gap-2 text-lg font-bold text-ink">
          <BrandMark />
          <span className="max-sm:sr-only">{t('common:app.name')}</span>
        </Link>
        <nav aria-label={t('landing:nav.label')} className="ms-6 hidden gap-6 text-sm text-ink-muted md:flex">
          <a href="#features" className="hover:text-ink">{t('landing:nav.features')}</a>
          <a href="#pricing" className="hover:text-ink">{t('landing:nav.pricing')}</a>
        </nav>
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:gap-2">
          <LanguageToggle onSwitched={(next) => { void navigate({ pathname: landingPath(next), hash }); }} />
          <Link to="/login" className={LOGIN_LINK}>{t('landing:nav.login')}</Link>
          <Link to="/signup" className={TRIAL_LINK}>{t('landing:nav.trial')}</Link>
        </div>
      </div>
    </header>
  );
}
