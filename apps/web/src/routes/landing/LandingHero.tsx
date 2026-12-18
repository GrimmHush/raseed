import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ContactCta } from './LandingContact';
import { LandingPreview } from './LandingPreview';

export function LandingHero() {
  const { t } = useTranslation('landing');
  return (
    <section className="bg-brand-gradient text-white">
      <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] items-end gap-9 px-4 pt-12 sm:px-6 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] md:pt-16">
        <div className="min-w-0 pb-2 md:pb-12">
          <h1 className="mb-4 text-3xl font-bold leading-tight sm:text-4xl">{t('hero.title')}</h1>
          <p className="mb-3 text-base leading-relaxed text-white/90 sm:text-lg">{t('hero.body')}</p>
          <p className="mb-6 text-sm text-white/90">{t('hero.devices')}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/signup"
              className="inline-block rounded-control bg-white px-5 py-3 text-base font-semibold text-brand-700 transition hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-700"
            >
              {t('hero.cta')}
            </Link>
            <ContactCta tone="onBrand" />
          </div>
          <p className="mt-2.5 text-sm text-white/90">{t('hero.small')}</p>
        </div>
        <LandingPreview />
      </div>
    </section>
  );
}
