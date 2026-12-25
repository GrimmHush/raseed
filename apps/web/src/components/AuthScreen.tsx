import { lazy, Suspense, useState, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { LifeBuoy } from 'lucide-react';
import { LanguageToggle } from './LanguageToggle';
import { SupportDialog } from './LazySupportDialog';
import { usePageTitle } from './usePageTitle';
import { BrandMark } from './shell/BrandMark';

// Only a picture: if its chunk does not come, the panel stays plain and the form is not disturbed.
const AuthPanel = lazy<ComponentType>(() => import('./AuthPanel').then((module) => ({ default: module.AuthPanel }), () => ({ default: () => null })));

interface AuthScreenProps {
  title: string;
  subtitle?: string;
  /** Alerts rendered between the heading and the form. */
  alerts?: ReactNode;
  footer: ReactNode;
  children: ReactNode;
}

/** A link in the running text of a signed-out page. */
export const AUTH_LINK = 'font-semibold text-brand-700 underline-offset-4 transition duration-150 hover:text-brand-800 hover:underline';

/**
 * The page the signed-out forms share (M33): one narrow column with the logo above it and help below it, and from `lg` a
 * dark panel beside it that shows the product. Nothing on the panel can be pressed.
 */
export function AuthScreen({ title, subtitle, alerts, footer, children }: AuthScreenProps) {
  const { t } = useTranslation('common');
  usePageTitle(title);
  const [supportOpen, setSupportOpen] = useState(false);
  return (
    <div className="grid min-h-dvh bg-white lg:grid-cols-2">
      <div className="flex min-w-0 flex-col px-5 sm:px-8">
        <header className="flex items-center justify-between gap-4 py-4 pt-[calc(1rem+env(safe-area-inset-top))]">
          <Link to="/" className="rounded-control">
            <BrandMark className="h-10" />
            <span className="sr-only">{t('app.name')}</span>
          </Link>
          <LanguageToggle />
        </header>

        <main className="page-view mx-auto flex w-full max-w-[26rem] flex-1 flex-col justify-center gap-7 py-8">
          <div className="space-y-2">
            <h1 className="text-balance text-3xl font-semibold tracking-tight text-ink rtl:tracking-normal">{title}</h1>
            {subtitle && <p className="text-base text-ink-muted">{subtitle}</p>}
          </div>
          {alerts}
          {children}
          {/* A div, not a p: the change-password screen's footer is the sign-out button and its dialog. */}
          <div className="text-center text-md text-ink-muted">{footer}</div>
        </main>

        {/* M18 Task 10 (D-167): help before signing in too, for a user who cannot sign in. */}
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setSupportOpen(true)}
          className="mx-auto mb-4 flex min-h-11 items-center gap-2 rounded-full px-4 text-sm text-ink-muted transition duration-150 hover:bg-slate-100 hover:text-ink active:scale-[0.97]"
        >
          <LifeBuoy aria-hidden className="h-4 w-4 shrink-0" />
          {t('support.open')}
        </button>
      </div>
      {/* Sticky, so a long form (signing up on a short screen) scrolls beside it. */}
      <aside className="sticky top-0 hidden h-dvh min-w-0 p-3 lg:block">
        <div className="h-full overflow-hidden rounded-card bg-brand-950">
          <Suspense fallback={null}><AuthPanel /></Suspense>
        </div>
      </aside>
      {/* Last, so that nothing on the page comes after the window that lies over it. */}
      {supportOpen && <SupportDialog open onClose={() => setSupportOpen(false)} />}
    </div>
  );
}
