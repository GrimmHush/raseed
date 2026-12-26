import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { landingPath } from '../../seo/head';
import { LanguageToggle } from '../../components/LanguageToggle';
import { BrandMark } from '../../components/shell/BrandMark';
import { CONTACT_EMAIL, supportConfig } from '../../support/supportConfig';

const LINK = 'inline-flex min-h-11 items-center text-md text-ink underline-offset-4 hover:underline';

// CONTACT_EMAIL: general enquiries (an ImprovMX alias, forwarded to the owner), also the support dialog's fallback
// (M18 Task 10). security@ is in /.well-known/security.txt.

export function LandingFooter() {
  const { t } = useTranslation(['landing', 'common']);
  const navigate = useNavigate();
  // The toggle keeps the section the visitor is on: /#pricing goes to /ar#pricing.
  const { hash } = useLocation();
  const { statusUrl } = supportConfig();
  return (
    <footer className="bg-card">
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="flex flex-col gap-8 sm:flex-row sm:justify-between">
          <div>
            <BrandMark on="light" className="h-10" />
            <p className="mt-3 text-md text-ink-muted">
              {t('landing:footer.contact')}{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} dir="ltr" /* logical-css-ignore: an email address is direction-fixed content */ className="inline-flex min-h-11 items-center font-medium text-brand-700 underline-offset-2 hover:underline">
                {CONTACT_EMAIL}
              </a>
            </p>
          </div>
          <div className="grid grid-cols-2 gap-x-6 sm:gap-x-20">
            <Links title={t('landing:footer.product')}>
              <a href="#pricing" className={LINK}>{t('landing:nav.pricing')}</a>
              <Link to="/login" className={LINK}>{t('landing:nav.login')}</Link>
              {statusUrl && <a href={statusUrl} target="_blank" rel="noopener noreferrer" className={LINK}>{t('landing:footer.status')}</a>}
            </Links>
            {/* M31 Task 1: Paddle's website review looks for these three. */}
            <Links title={t('landing:footer.policies')}>
              {/* M17c Task 3 fix round 1 (c7): the published Terms, every version. */}
              <Link to="/terms" className={LINK}>{t('landing:footer.terms')}</Link>
              <Link to="/privacy" className={LINK}>{t('landing:footer.privacy')}</Link>
              <Link to="/refunds" className={LINK}>{t('landing:footer.refunds')}</Link>
            </Links>
          </div>
        </div>
        <div className="mt-8 flex items-center justify-between gap-4 border-t border-slate-200 pt-4 text-sm text-ink-muted">
          <span>{t('landing:footer.rights', { year: new Date().getFullYear(), name: t('common:app.name') })}</span>
          <LanguageToggle className="-me-4" onSwitched={(next) => { void navigate({ pathname: landingPath(next), hash }); }} />
        </div>
      </div>
    </footer>
  );
}

function Links({ title, children }: { title: string; children: ReactNode[] }) {
  const id = useId();
  return (
    <div>
      <p id={id} className="mb-1 text-sm font-semibold text-ink-muted">{title}</p>
      <ul aria-labelledby={id}>
        {children.map((link, i) => link && <li key={i}>{link}</li>)}
      </ul>
    </div>
  );
}
