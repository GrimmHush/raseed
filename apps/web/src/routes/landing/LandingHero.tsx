import { useTranslation } from 'react-i18next';
import { formatInt, type LocaleValue } from '@raseed/shared';
import { Link } from 'react-router-dom';
import { ContactCta } from './LandingContact';

const BARS = [
  { width: 'w-[92%]', color: 'bg-brand-700' },
  { width: 'w-[70%]', color: 'bg-brand-500' },
  { width: 'w-[48%]', color: 'bg-brand-300' },
  { width: 'w-[30%]', color: 'bg-brand-100' },
] as const;

/** A static look at the product, drawn in HTML and CSS: no screenshot to go stale, nothing for a screen reader to read. */
function Preview() {
  const { t, i18n } = useTranslation('landing');
  // Sample figures (Western digits). No currency amount: the landing page quotes prices in USD only.
  const tiles = [
    ['items', formatInt(1240, i18n.language as LocaleValue)],
    ['projects', '7'],
    ['alerts', '3'],
  ] as const;
  return (
    <div aria-hidden className="rounded-t-card bg-white p-3.5 text-ink shadow-raised">
      <div className="grid grid-cols-3 gap-2">
        {tiles.map(([label, figure]) => (
          <div key={label} className="rounded-control bg-surface p-2.5 text-xs text-ink-subtle">
            {t(`preview.${label}`)}
            <b className="mt-1 block whitespace-nowrap text-base text-ink">{figure}</b>
          </div>
        ))}
      </div>
      <div className="mb-1 mt-3 text-xs text-ink-subtle">{t('preview.byProject')}</div>
      {BARS.map((bar) => (
        <div key={bar.width} className={`my-1.5 h-2 rounded-full ${bar.width} ${bar.color}`} />
      ))}
    </div>
  );
}

export function LandingHero() {
  const { t } = useTranslation('landing');
  return (
    <section className="bg-brand-gradient text-white">
      <div className="mx-auto grid max-w-6xl items-end gap-9 px-4 pt-12 sm:px-6 md:grid-cols-[1.05fr_1fr] md:pt-16">
        <div className="pb-2 md:pb-12">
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
        <Preview />
      </div>
    </section>
  );
}
