import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { landingPath } from '../../seo/head';
import { LanguageToggle } from '../../components/LanguageToggle';
import { BrandMark } from '../../components/shell/BrandMark';

export const TRIAL_LINK = 'inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-full bg-brand-700 px-5 text-md font-semibold text-white transition duration-150 hover:bg-brand-800 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2';
export const LOGIN_LINK = 'inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 text-md font-semibold text-ink transition duration-150 hover:bg-slate-200';

export function LandingTopBar() {
  const { t } = useTranslation(['landing', 'common']);
  const navigate = useNavigate();
  // The toggle keeps the section the visitor is on: /#pricing goes to /ar#pricing.
  const { hash } = useLocation();
  return (
    <header className="bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-6">
        <Link to="/" className="flex items-center gap-2 text-lg font-bold text-ink">
          <BrandMark />
          <span className="sr-only">{t('common:app.name')}</span>
        </Link>
        <nav aria-label={t('landing:nav.label')} className="ms-6 hidden gap-7 text-md text-ink-muted md:flex">
          <a href="#features" className="hover:text-ink">{t('landing:nav.features')}</a>
          <a href="#pricing" className="hover:text-ink">{t('landing:nav.pricing')}</a>
        </nav>
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:gap-2">
          <LanguageToggle onSwitched={(next) => { void navigate({ pathname: landingPath(next), hash }); }} />
          <Link to="/login" className={LOGIN_LINK}>{t('landing:nav.login')}</Link>
          {/* Not on a phone: the bar would take two rows in Arabic, and the same button is the first thing under it. */}
          <Link to="/signup" className={`${TRIAL_LINK} max-sm:hidden`}>{t('landing:nav.trial')}</Link>
        </div>
      </div>
    </header>
  );
}
