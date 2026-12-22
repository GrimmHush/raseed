import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { landingPath } from '../../seo/head';
import { LanguageToggle } from '../../components/LanguageToggle';
import { CONTACT_EMAIL, supportConfig } from '../../support/supportConfig';
import { LOGIN_LINK } from './LandingTopBar';

// CONTACT_EMAIL: general enquiries (an ImprovMX alias, forwarded to the owner), also the support dialog's fallback
// (M18 Task 10). security@ is in /.well-known/security.txt.

export function LandingFooter() {
  const { t } = useTranslation(['landing', 'common']);
  const navigate = useNavigate();
  // The toggle keeps the section the visitor is on: /#pricing goes to /ar#pricing.
  const { hash } = useLocation();
  const { statusUrl } = supportConfig();
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-sm text-ink-muted sm:px-6">
        <span>{t('landing:footer.rights', { year: new Date().getFullYear(), name: t('common:app.name') })}</span>
        <span>
          {t('landing:footer.contact')}{' '}
          <a href={`mailto:${CONTACT_EMAIL}`} dir="ltr" /* logical-css-ignore: an email address is direction-fixed content */ className="font-medium text-brand-700 underline-offset-2 hover:underline">
            {CONTACT_EMAIL}
          </a>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {/* M17c Task 3 fix round 1 (c7): the published Terms, every version. */}
          {statusUrl && (
            <a href={statusUrl} target="_blank" rel="noopener noreferrer" className={LOGIN_LINK}>{t('landing:footer.status')}</a>
          )}
          <Link to="/terms" className={LOGIN_LINK}>{t('landing:footer.terms')}</Link>
          {/* M31 Task 1: Paddle's website review looks for these three beside the Terms. */}
          <Link to="/privacy" className={LOGIN_LINK}>{t('landing:footer.privacy')}</Link>
          <Link to="/refunds" className={LOGIN_LINK}>{t('landing:footer.refunds')}</Link>
          <a href="#pricing" className={LOGIN_LINK}>{t('landing:nav.pricing')}</a>
          <Link to="/login" className={LOGIN_LINK}>{t('landing:nav.login')}</Link>
          <LanguageToggle onSwitched={(next) => { void navigate({ pathname: landingPath(next), hash }); }} />
        </div>
      </div>
    </footer>
  );
}
