import { useTranslation } from 'react-i18next';
import { useAuth } from '../../auth/AuthProvider';
import { AppNavLinks } from '../AppNav';
import { BrandMark } from './BrandMark';
import { TermsLink } from './TermsLink';

/** The desktop navigation (lg and up): sticky on the inline-start side, so it is on the right in Arabic. */
export function Sidebar({ onSupport }: { onSupport: () => void }) {
  const { t } = useTranslation('common');
  const { session } = useAuth();
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-6 overflow-y-auto border-e border-slate-200 bg-white px-3 pb-3 pt-5 lg:flex">
      <div className="px-3">
        <BrandMark className="h-11" />
        <span className="sr-only">{t('app.name')}</span>
        <p title={session?.company.name} className="mt-3 truncate text-sm font-semibold text-ink"><bdi>{session?.company.name}</bdi></p>
      </div>
      <AppNavLinks />
      <TermsLink onSupport={onSupport} />
    </aside>
  );
}
