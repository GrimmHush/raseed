import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Locale, type LocaleValue } from '@raseed/shared';
import { RouteFocus } from '../components/RouteFocus';
import { LiveAnnouncer } from '../components/ui/LiveAnnouncer';
import { Button } from '../components/ui/Button';
import { setLocale } from '../i18n';
import { CompanyDetail } from './CompanyDetail';
import { Companies } from './Companies';
import { Metrics } from './Metrics';
import { PlatformAudit } from './PlatformAudit';
import { PlatformLogin } from './PlatformLogin';
import { signOutPlatform, usePlatformAdmin } from './platformClient';
import { BrandMark } from '../components/shell/BrandMark';

/** The language toggle without the tenant one's /me/locale call: the platform realm has no tenant session. */
export function PlatformLanguageToggle() {
  const { t, i18n } = useTranslation('common');
  const next: LocaleValue = i18n.language === Locale.AR ? Locale.EN : Locale.AR;
  const [busy, setBusy] = useState(false);
  const toggle = () => {
    if (busy) return;
    setBusy(true);
    // A failed language chunk leaves the current language in place (setLocale changes nothing before it loads).
    void setLocale(next).catch(() => undefined).finally(() => setBusy(false));
  };
  return (
    <button
      type="button"
      onClick={toggle}
      aria-busy={busy || undefined}
      lang={next}
      aria-label={t('language.switchTo', { language: t(`language.${next}`) })}
      className="inline-flex min-h-11 items-center rounded-full px-4 py-1.5 text-sm font-semibold text-ink hover:bg-slate-100 aria-busy:opacity-60"
    >
      {t(`language.${next}`)}
    </button>
  );
}

const TABS = [
  { to: '/platform', key: 'companies' },
  { to: '/platform/metrics', key: 'metrics' },
  { to: '/platform/audit', key: 'audit' },
] as const;

function Shell({ children }: { children: ReactNode }) {
  const { t } = useTranslation(['platform', 'common']);
  const admin = usePlatformAdmin();
  const { pathname } = useLocation();
  // A company's own page belongs to the companies.
  const here = TABS.find((tab) => tab.to === pathname)?.to ?? '/platform';
  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-slate-200 bg-card">
        <div className="mx-auto grid w-full max-w-6xl grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2 px-4 py-2.5 sm:px-6 lg:grid-cols-[auto_1fr_auto]">
          <div className="flex min-w-0 items-center gap-3">
            <span><BrandMark /><span className="sr-only">{t('common:app.name')}</span></span>
            <span className="border-s border-slate-200 ps-3 text-sm text-ink-muted">{t('platform:nav.title')}</span>
          </div>
          <div className="-me-3 flex items-center lg:order-last">
            {admin && <span className="me-2 hidden truncate text-sm text-ink-muted sm:block"><bdi>{admin.name}</bdi></span>}
            <PlatformLanguageToggle />
            <Button variant="ghost" size="sm" onClick={signOutPlatform}>{t('platform:nav.signOut')}</Button>
          </div>
          <nav aria-label={t('platform:nav.title')} className="col-span-full -mx-1 flex gap-1 lg:col-auto lg:mx-0">
            {TABS.map((tab) => (
              <Link
                key={tab.to}
                to={tab.to}
                aria-current={here === tab.to ? 'page' : undefined}
                className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full px-4 text-sm font-semibold text-ink-muted transition duration-150 hover:bg-slate-100 aria-[current=page]:bg-brand-50 aria-[current=page]:text-brand-800 lg:flex-none"
              >
                {t(`platform:nav.${tab.key}`)}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">{children}</main>
    </div>
  );
}

/** Sends a signed-out visitor, or one whose token the API refused (401), to the login page. */
function RequirePlatform({ children }: { children: ReactNode }) {
  const admin = usePlatformAdmin();
  if (!admin) return <Navigate to="/platform/login" replace />;
  return <Shell>{children}</Shell>;
}

/**
 * D-054: the platform console, mounted at /platform/* OUTSIDE the tenant providers (App.tsx). It starts
 * no tenant refresh, no /me call and no offline store; it has its own login and an in-memory token.
 */
export function PlatformApp() {
  return (
    <LiveAnnouncer>
      <RouteFocus />
      <Routes>
        <Route path="login" element={<PlatformLogin />} />
        <Route path="" element={<RequirePlatform><Companies /></RequirePlatform>} />
        <Route path="companies/:id" element={<RequirePlatform><CompanyDetail /></RequirePlatform>} />
        <Route path="audit" element={<RequirePlatform><PlatformAudit /></RequirePlatform>} />
        <Route path="metrics" element={<RequirePlatform><Metrics /></RequirePlatform>} />
        <Route path="*" element={<Navigate to="/platform" replace />} />
      </Routes>
    </LiveAnnouncer>
  );
}
