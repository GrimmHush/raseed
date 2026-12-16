import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

/**
 * M17c Task 3 fix round 1 (c7): the published Terms (`/terms`, public), at the foot of the sidebar and the drawer, for
 * every role. Kept out of the role-filtered navigation: it is not a screen of the app, and no role is denied it.
 */
export function TermsLink({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation('common');
  return (
    <div className="mt-auto border-t border-white/20 pt-3">
      <Link to="/terms" onClick={onNavigate} className="flex min-h-11 items-center rounded-control px-3 text-sm text-white underline hover:bg-black/10">
        {t('nav.terms')}
      </Link>
    </div>
  );
}
