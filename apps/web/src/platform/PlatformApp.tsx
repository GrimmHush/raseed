import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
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

function Shell({ children }: { children: ReactNode }) {
  const { t } = useTranslation(['platform', 'common']);
  const admin = usePlatformAdmin();
  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4">
          <div className="flex min-w-0 items-baseline gap-2">
            <span><BrandMark /><span className="sr-only">{t('common:app.name')}</span></span>
            <span className="text-sm text-ink-subtle">{t('platform:nav.title')}</span>
          </div>
          <nav className="flex flex-wrap items-center gap-x-3 text-sm font-semibold">
            <Link to="/platform" className="inline-flex min-h-11 items-center text-brand-700 hover:underline">{t('platform:nav.companies')}</Link>
            <Link to="/platform/audit" className="inline-flex min-h-11 items-center text-brand-700 hover:underline">{t('platform:nav.audit')}</Link>
            <Link to="/platform/metrics" className="inline-flex min-h-11 items-center text-brand-700 hover:underline">{t('platform:nav.metrics')}</Link>
          </nav>
          <div className="flex items-center gap-2">
            {admin && <span className="truncate text-sm text-ink-subtle"><bdi>{admin.name}</bdi></span>}
            <PlatformLanguageToggle />
            <Button variant="ghost" onClick={signOutPlatform}>{t('platform:nav.signOut')}</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl space-y-6 p-4">{children}</main>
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
