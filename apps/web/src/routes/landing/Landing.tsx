import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { useErrorText } from '../../auth/formErrors';
import { Alert } from '../../components/ui/Alert';
import { LandingFeatures } from './LandingFeatures';
import { LandingFooter } from './LandingFooter';
import { LandingHero } from './LandingHero';
import { LandingPricing } from './LandingPricing';
import { LandingTopBar, TRIAL_LINK } from './LandingTopBar';

/** The public page at `/` for everyone not logged in (D-065). */
export function Landing() {
  const { t } = useTranslation(['landing', 'common']);
  const { notice } = useAuth();
  const { forCode } = useErrorText();
  const [dismissed, setDismissed] = useState(false);

  const title = t('landing:meta.title');
  // Restores the previous title on unmount so app screens do not inherit the marketing title.
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);

  return (
    <div className="min-h-screen bg-surface">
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
        <LandingFeatures />
        <LandingPricing />
        <section className="bg-brand-gradient text-white">
          <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-4 py-12 text-center sm:px-6">
            <h2 className="text-2xl font-bold">{t('landing:final.title')}</h2>
            <Link to="/signup" className={`${TRIAL_LINK} !bg-white !text-brand-700 hover:!bg-brand-50`}>{t('landing:final.cta')}</Link>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
