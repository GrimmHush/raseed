import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ContactCta } from './LandingContact';
import { LandingPreview } from './LandingPreview';
import { TRIAL_LINK } from './LandingTopBar';

export function LandingHero() {
  const { t } = useTranslation('landing');
  return (
    <section className="overflow-hidden bg-white">
      <div className="mx-auto flex max-w-6xl flex-col items-center px-4 pt-14 text-center sm:px-6 md:pt-24">
        <h1 className="max-w-4xl text-balance text-4xl font-semibold leading-tight tracking-tight text-ink sm:text-6xl sm:leading-tight md:text-7xl md:leading-none rtl:leading-snug rtl:tracking-normal">{t('hero.title')}</h1>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-ink-muted sm:text-xl sm:leading-relaxed">{t('hero.body')}</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link to="/signup" className={`${TRIAL_LINK} !min-h-14 !px-7 !text-lg`}>{t('hero.cta')}</Link>
          <ContactCta />
        </div>
        <p className="mt-5 text-md text-ink-muted">{t('hero.small')}</p>
        <p className="mt-1 text-md text-ink-muted">{t('hero.devices')}</p>
        <LandingPreview />
      </div>
    </section>
  );
}
