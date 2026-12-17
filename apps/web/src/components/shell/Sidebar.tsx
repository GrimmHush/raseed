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
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-6 overflow-y-auto bg-brand-gradient p-4 text-white lg:flex">
      <div className="flex items-center gap-3 px-1">
        <BrandMark />
        <div className="min-w-0">
          <p className="text-lg font-bold leading-tight">{t('app.name')}</p>
          <p className="truncate text-sm text-white/90"><bdi>{session?.company.name}</bdi></p>
        </div>
      </div>
      <AppNavLinks />
      <TermsLink onSupport={onSupport} />
    </aside>
  );
}
