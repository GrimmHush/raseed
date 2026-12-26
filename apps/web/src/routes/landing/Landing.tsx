import { useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { usePublicPlans } from '../../api/publicPlans';
import { useAuth } from '../../auth/AuthProvider';
import { useErrorText } from '../../auth/formErrors';
import { Alert } from '../../components/ui/Alert';
import { useHead } from '../../seo/head';
import { isArabicLandingPath } from '../../seo/site';
import { holdLight } from '../../theme/themeStore';
import { softwareApplicationJsonLd } from '../../seo/jsonLd';
import { LandingContact } from './LandingContact';
import { LandingFeatures } from './LandingFeatures';
import { LandingFooter } from './LandingFooter';
import { LandingHero } from './LandingHero';
import { LandingPricing } from './LandingPricing';
import { LandingProblems } from './LandingProblems';
import { LandingTopBar, TRIAL_LINK } from './LandingTopBar';

/** The public page at `/` for everyone not logged in (D-065). */
export function Landing() {
  const { t } = useTranslation(['landing', 'common']);
  const { notice } = useAuth();
  const { forCode } = useErrorText();
  const [dismissed, setDismissed] = useState(false);

  useLayoutEffect(holdLight, []);
  const { plans, failed } = usePublicPlans();
  const { pathname } = useLocation();
  const arabicPath = isArabicLandingPath(pathname);
  // Canonical follows the path, not the language: a stored Arabic choice at / still canonicalises to / (M19-c).
  useHead({
    title: t('landing:meta.title'),
    description: t('landing:meta.description'),
    canonicalPath: arabicPath ? '/ar' : '/',
    jsonLd: plans ? softwareApplicationJsonLd(plans, arabicPath ? 'ar' : 'en') : null,
  });

  return (
    <div className="anchors-glide min-h-dvh bg-surface">
      <LandingTopBar />
      {notice && !dismissed && (
        <div className="mx-auto max-w-6xl px-4 pt-3 sm:px-6">
          <Alert tone="warning">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{forCode(notice)}</span>
              <Link to="/login" className="font-semibold underline">{t('landing:nav.login')}</Link>
              <button
                type="button"
                onClick={() => setDismissed(true)}
                aria-label={t('landing:notice.dismiss')}
                className="ms-auto rounded-control px-2 text-lg leading-none hover:bg-warning-600/10"
              >
                <span aria-hidden>×</span>
              </button>
            </div>
          </Alert>
        </div>
      )}
      <main>
        <LandingHero />
        <LandingProblems />
        <LandingFeatures />
        <LandingPricing plans={plans} failed={failed} />
        <LandingContact />
        <section className="bg-brand-950 text-white">
          <div className="mx-auto flex max-w-6xl flex-col items-center gap-8 px-4 py-24 text-center sm:px-6">
            <h2 className="max-w-3xl text-balance text-3xl font-semibold tracking-tight sm:text-5xl rtl:leading-snug rtl:tracking-normal">{t('landing:final.title')}</h2>
            <Link to="/signup" className={`${TRIAL_LINK} !min-h-14 !bg-card !px-7 !text-lg !text-brand-700 hover:!bg-brand-50`}>{t('landing:final.cta')}</Link>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
