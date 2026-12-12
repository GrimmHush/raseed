import { useTranslation } from 'react-i18next';

/**
 * The Suspense fallback while a route chunk loads. React Router wraps navigations in startTransition, so
 * this shows on a first load only; a later navigation keeps the previous screen until the chunk arrives.
 * The blocks pulse only when the user allows motion.
 */
export function PageSkeleton() {
  const { t } = useTranslation('common');
  return (
    <div role="status" aria-busy="true" className="min-h-screen bg-surface">
      <span className="sr-only">{t('app.loading')}</span>
      <div aria-hidden className="h-14 border-b border-slate-200 bg-white" />
      <div aria-hidden className="mx-auto w-full max-w-5xl space-y-4 p-4 motion-safe:animate-pulse sm:p-6">
        <div className="h-8 w-48 rounded-control bg-slate-200" />
        <div className="h-32 rounded-card bg-slate-200" />
        <div className="h-32 rounded-card bg-slate-200" />
      </div>
    </div>
  );
}
