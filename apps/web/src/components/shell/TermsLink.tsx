import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { LifeBuoy } from 'lucide-react';

/**
 * The foot of the sidebar and the drawer, for every role, kept out of the role-filtered navigation: neither entry is a
 * screen of the app, and no role is denied either.
 * - M18 Task 10 (D-167): "Help & support", which opens the support dialog (`onSupport`; AppShell owns it).
 * - M17c Task 3 fix round 1 (c7): the published Terms (`/terms`, public).
 */
export function TermsLink({ onNavigate, onSupport }: { onNavigate?: () => void; onSupport: () => void }) {
  const { t } = useTranslation('common');
  return (
    <div className="mt-auto space-y-0.5 border-t border-white/10 pt-3">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={onSupport}
        className="flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-start text-md text-brand-100/80 transition duration-150 hover:bg-white/5 hover:text-white"
      >
        <LifeBuoy aria-hidden className="h-5 w-5 shrink-0" />
        {t('support.open')}
      </button>
      <Link to="/terms" onClick={onNavigate} className="flex min-h-11 items-center rounded-control px-3 text-sm text-brand-100/80 underline hover:text-white">
        {t('nav.terms')}
      </Link>
    </div>
  );
}
