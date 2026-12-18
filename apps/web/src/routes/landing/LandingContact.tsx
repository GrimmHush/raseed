import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui/Card';
import { mailtoLink, supportConfig, whatsappLink } from '../../support/supportConfig';

const BASE = 'inline-block whitespace-nowrap rounded-control px-5 py-3 text-base font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2';
const ON_BRAND = 'border border-white/70 text-white hover:bg-white/10 focus-visible:ring-white focus-visible:ring-offset-brand-700';
const ON_LIGHT = 'border border-brand-700 text-brand-700 hover:bg-brand-50 focus-visible:ring-brand-600';

/**
 * The secondary call to action (R3, D-179): WhatsApp when the build has a number, otherwise an email asking for a demo.
 * The trial stays the primary action; this one is for a buyer who wants to talk first.
 */
export function ContactCta({ tone }: { tone: 'onBrand' | 'onLight' }) {
  const { t } = useTranslation('landing');
  const { email, whatsapp } = supportConfig();
  const href = whatsapp ? whatsappLink(whatsapp) : mailtoLink(email, t('contact.demoSubject'));
  return (
    <a
      href={href}
      {...(whatsapp ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className={`${BASE} ${tone === 'onBrand' ? ON_BRAND : ON_LIGHT}`}
    >
      {t(whatsapp ? 'contact.whatsapp' : 'contact.demo')}
    </a>
  );
}

/** Talk to us, and the setup offer. Setup is "on request" with no price (R3). */
export function LandingContact() {
  const { t } = useTranslation('landing');
  return (
    <section id="contact" aria-labelledby="contact-title" className="bg-white">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <h2 id="contact-title" className="text-center text-2xl font-bold text-ink">{t('contact.title')}</h2>
        <Card className="mx-auto mt-6 flex max-w-2xl flex-col items-center gap-3 !bg-surface !shadow-none text-center">
          <h3 className="text-lg font-semibold text-ink">{t('contact.setupTitle')}</h3>
          <p className="text-sm leading-relaxed text-ink-muted">{t('contact.setupBody')}</p>
          <ContactCta tone="onLight" />
        </Card>
      </div>
    </section>
  );
}
