import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { AlertBanner } from './AlertBanner';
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
      <AlertBanner />
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 p-4">
        <div className="flex items-baseline gap-2">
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
