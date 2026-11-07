import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageToggle } from './LanguageToggle';

interface AuthScreenProps {
  title: string;
  subtitle?: string;
  /** Alerts rendered between the heading and the form. */
  alerts?: ReactNode;
  footer: ReactNode;
  children: ReactNode;
}

/** The page frame signup and login share: brand, language toggle, heading, footer link. */
export function AuthScreen({ title, subtitle, alerts, footer, children }: AuthScreenProps) {
  const { t } = useTranslation('common');
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <span className="text-lg font-bold text-brand-700">{t('app.name')}</span>
        <LanguageToggle />
      </div>

      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
        {subtitle && <p className="text-sm text-slate-600">{subtitle}</p>}
      </div>

      {alerts}
      {children}

      <p className="text-center text-sm text-slate-600">{footer}</p>
    </main>
  );
}
