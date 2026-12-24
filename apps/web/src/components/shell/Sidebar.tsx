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
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-7 overflow-y-auto bg-brand-950 px-3 py-6 text-white lg:flex">
      <div className="px-3">
        <BrandMark on="dark" className="h-14" />
        <span className="sr-only">{t('app.name')}</span>
        <p className="mt-3 truncate text-sm text-brand-100/80"><bdi>{session?.company.name}</bdi></p>
      </div>
      <AppNavLinks />
      <TermsLink onSupport={onSupport} />
    </aside>
  );
}
