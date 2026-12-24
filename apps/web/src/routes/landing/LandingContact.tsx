import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui/Card';
import { supportConfig, whatsappLink } from '../../support/supportConfig';

const CTA = 'inline-flex min-h-14 items-center justify-center whitespace-nowrap rounded-full bg-slate-200 px-7 text-lg font-semibold text-ink transition duration-150 hover:bg-slate-300 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2';

/**
 * The secondary call to action (R3, D-179): WhatsApp. M27 (D-198): the build always has a number now (the owner's,
 * `SUPPORT_WHATSAPP`, unless VITE_SUPPORT_WHATSAPP names another), so the demo-email fallback is gone. The trial stays
 * the primary action; this one is for a buyer who wants to talk first.
 */
export function ContactCta() {
  const { t } = useTranslation('landing');
  const { whatsapp } = supportConfig();
  return (
    <a
      href={whatsappLink(whatsapp)}
      target="_blank"
      rel="noopener noreferrer"
      className={CTA}
    >
      {t('contact.whatsapp')}
    </a>
  );
}

/** Talk to us, and the setup offer. Setup is "on request" with no price (R3). */
export function LandingContact() {
  const { t } = useTranslation('landing');
  return (
    <section id="contact" aria-labelledby="contact-title" className="bg-white">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <h2 id="contact-title" className="text-center text-3xl font-semibold tracking-tight text-ink sm:text-5xl rtl:tracking-normal">{t('contact.title')}</h2>
        <Card className="mx-auto mt-10 flex max-w-3xl flex-col items-center gap-4 !bg-surface text-center !shadow-none sm:!p-12">
          <h3 className="text-2xl font-semibold tracking-tight text-ink rtl:tracking-normal">{t('contact.setupTitle')}</h3>
          <p className="max-w-xl text-lg leading-relaxed text-ink-muted">{t('contact.setupBody')}</p>
          <ContactCta />
        </Card>
      </div>
    </section>
  );
}
