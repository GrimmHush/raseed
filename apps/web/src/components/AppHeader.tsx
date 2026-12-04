import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { AlertBanner } from './AlertBanner';
import { SubscriptionBanner } from './SubscriptionBanner';
import { AppNav } from './AppNav';
import { LanguageToggle } from './LanguageToggle';
import { SignOutButton } from './SignOutButton';
import { SyncIndicator } from './SyncIndicator';
import { UpdateBanner } from './UpdateBanner';

export function AppHeader() {
  const { t } = useTranslation('common');
  const { session } = useAuth();

  return (
    <header className="border-b border-slate-200 bg-white">
      <UpdateBanner />
      <SubscriptionBanner />
      <AlertBanner />
      {/* Wraps on a phone: with the sync indicator (D-046) the row is wider than 360px, and a header that
          cannot wrap makes every screen scroll sideways (section 8.4; m1-flow.spec.ts checks it). */}
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="text-lg font-bold text-brand-700">{t('app.name')}</span>
          <span className="truncate text-sm text-slate-500"><bdi>{session?.company.name}</bdi></span>
        </div>
        <div className="flex items-center gap-2">
          <SyncIndicator />
          <LanguageToggle />
          <SignOutButton />
        </div>
      </div>
      <AppNav />
    </header>
  );
}
