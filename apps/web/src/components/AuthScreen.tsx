import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Check, LifeBuoy } from 'lucide-react';
import { LanguageToggle } from './LanguageToggle';
import { SupportDialog } from './SupportDialog';
import { usePageTitle } from './usePageTitle';
import { BrandMark } from './shell/BrandMark';

interface AuthScreenProps {
  title: string;
  subtitle?: string;
  /** Alerts rendered between the heading and the form. */
  alerts?: ReactNode;
  footer: ReactNode;
  children: ReactNode;
}

const FEATURE_KEYS = ['offline', 'transfers', 'reports'] as const;

/**
 * The page frame signup and login share. From `lg` a brand panel sits beside the form card;
 * below it only the logo bar and the card show. The logo is one link, restyled per breakpoint.
 */
export function AuthScreen({ title, subtitle, alerts, footer, children }: AuthScreenProps) {
  const { t } = useTranslation(['common', 'landing']);
  usePageTitle(title);
  const [supportOpen, setSupportOpen] = useState(false);
  return (
    <div className="relative grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-2 lg:grid-rows-1">
      <div className="absolute end-4 top-4 z-10">
        <LanguageToggle />
      </div>
      <aside className="flex flex-col gap-10 px-6 pb-2 pt-5 lg:justify-center lg:m-2 lg:rounded-card lg:bg-brand-950 lg:p-14 lg:text-white">
        <Link
          to="/"
          className="flex items-center gap-2 self-start text-lg font-bold text-brand-700 lg:text-2xl lg:text-white"
        >
          <BrandMark className="h-12 lg:hidden" />
          <BrandMark on="dark" className="hidden h-20 lg:block" />
          <span className="sr-only">{t('common:app.name')}</span>
        </Link>
        <div className="hidden space-y-6 lg:block">
          <p className="max-w-md text-5xl font-semibold leading-tight tracking-tight rtl:leading-snug rtl:tracking-normal">{t('common:app.tagline')}</p>
          <ul className="space-y-3">
            {FEATURE_KEYS.map((key) => (
              <li key={key} className="flex items-center gap-3 text-base text-brand-100/80">
                <Check aria-hidden className="h-5 w-5 shrink-0 text-brand-300" />
                {t(`landing:features.${key}.title`)}
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <main className="flex flex-col px-4 py-6 lg:justify-center lg:px-12">
        <div className="mx-auto w-full max-w-md space-y-7 rounded-card bg-white p-6 shadow-card lg:bg-transparent lg:p-0 lg:shadow-none">
          <div className="space-y-1">
            <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl rtl:tracking-normal">{title}</h1>
            {subtitle && <p className="text-base text-ink-muted">{subtitle}</p>}
          </div>

          {alerts}
          {children}

          {/* A div, not a p: the change-password screen's footer is the sign-out button and its dialog. */}
          <div className="text-center text-sm text-ink-muted">{footer}</div>
        </div>
        {/* M18 Task 10 (D-167): help before signing in too, for a user who cannot sign in. */}
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setSupportOpen(true)}
          className="mx-auto mt-4 flex min-h-11 items-center gap-2 rounded-control px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50"
        >
          <LifeBuoy aria-hidden className="h-5 w-5 shrink-0" />
          {t('common:support.open')}
        </button>
        {supportOpen && <SupportDialog open onClose={() => setSupportOpen(false)} />}
      </main>
    </div>
  );
}
